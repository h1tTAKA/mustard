// Slack 연결(#1434 H14) — Next 쪽: 받은 글 → 봇 고르기, 봇 답 "보낼 함"(main이 가져가 Slack 스레드에 답글). 서버 전용.
// 토큰은 여기 없음(main 키체인). 설정 = 기본 봇(botsDir/.slack.json), 보낼 함 = botsDir/.slack-outbox.json(최근 200, 3번 실패하면 버림).
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { botsDir, listBots, type Bot } from "./crewBots.ts";
import { isSecret } from "./crewBotTidy.ts";

export type OutItem = { id: string; channel: string; thread: string; text: string; at: number; tries: number };
const OUT_KEEP = 200, TRIES_MAX = 3, PART_MAX = 3900, PARTS_MAX = 10; // #1453 긴 답은 여러 메시지로(한 메시지 4000자에서 말없이 잘리던 것)
const cfgFile = () => join(botsDir(), ".slack.json"), outFile = () => join(botsDir(), ".slack-outbox.json");
const readJson = <T,>(f: string, empty: T): T => { try { return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : empty; } catch { return empty; } };
const writeJson = (f: string, v: unknown) => { mkdirSync(botsDir(), { recursive: true }); writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 1)); renameSync(`${f}.tmp`, f); };

const USER_ID = /^[UW][A-Z0-9]{2,29}$/, ALLOW_MAX = 50; // Slack 사용자 id(U…, 엔터프라이즈 W…)
const asAllow = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && USER_ID.test(x)))].slice(0, ALLOW_MAX) : []);
// allow = 물을 수 있는 사람(#1477) — 비면 누구나(앱이 들어간 채널의 사람)
export function slackConfig(): { defaultBot: string | null; allow: string[] } {
  const c = readJson<{ defaultBot?: unknown; allow?: unknown }>(cfgFile(), {});
  const id = typeof c.defaultBot === "string" && listBots().some((b) => b.id === c.defaultBot) ? c.defaultBot : null; // 지운 봇이면 없음
  return { defaultBot: id, allow: asAllow(c.allow) };
}
export function setDefaultBot(id: unknown) {
  if (id !== null && !(typeof id === "string" && listBots().some((b) => b.id === id))) throw new Error("not a bot");
  writeJson(cfgFile(), { ...slackConfig(), defaultBot: id });
}
export function setAllow(v: unknown) {
  if (!Array.isArray(v) || v.length > ALLOW_MAX || v.some((x) => typeof x !== "string" || !USER_ID.test(x))) throw new Error(`allow = up to ${ALLOW_MAX} Slack member ids (U… or W…)`);
  writeJson(cfgFile(), { ...slackConfig(), allow: asAllow(v) });
}
export const slackAllowed = (user: string, allow = slackConfig().allow) => !allow.length || allow.includes(user);

// 글 → 봇. 맨 앞이 봇 이름(또는 @이름·id)이고 뒤가 띄어쓰기·문장부호·끝이면 그 봇(긴 이름부터), 아니면 기본 봇. 이름 뒤 한글은 이름 아님("빌드로그" ≠ 빌드, 리뷰).
export function pickBot(text: string, bots: Pick<Bot, "id" | "name">[], def: string | null): { bot: string; text: string } | null {
  const t = text.trim();
  const keys = bots.flatMap((b) => [{ id: b.id, key: b.name }, { id: b.id, key: b.id }]).filter((k) => k.key).sort((a, b) => b.key.length - a.key.length);
  for (const k of keys) {
    const m = new RegExp(`^@?${k.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s.,!?:;、。，])[\\s.,!?:;、。，]*`, "i").exec(t);
    if (m) { const rest = t.slice(m[0].length).trim(); return { bot: k.id, text: rest || t }; }
  }
  return def ? { bot: def, text: t } : null;
}

// 긴 글 → PART_MAX 이하 조각(줄바꿈에서, 없으면 그 자리), PARTS_MAX개 넘으면 끝에 잘렸다고 적음
export function splitParts(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > PART_MAX && out.length < PARTS_MAX) {
    const nl = rest.lastIndexOf("\n", PART_MAX);
    let at = nl > PART_MAX / 2 ? nl : PART_MAX;
    if (at === PART_MAX && /[\uD800-\uDBFF]/.test(rest[at - 1])) at--; // 이모지 반쪽(서로게이트)으로 자르지 않게(리뷰)
    out.push(rest.slice(0, at)); rest = rest.slice(at).replace(/^\n/, "");
  }
  if (out.length < PARTS_MAX) out.push(rest);
  else if (rest) out[out.length - 1] += `\n…(+${rest.length} chars cut)`;
  return out.filter((p, i) => p || i === 0);
}
// 보낼 함
export function queueOut(channel: string, thread: string, text: string, now = Date.now()) {
  const box = readJson<{ items: OutItem[] }>(outFile(), { items: [] });
  // 공개 채널일 수 있음 — 비밀처럼 보이는 줄은 빼고 길이 상한(리뷰)
  const clean = text.split("\n").map((l) => (isSecret(l) ? "[removed: looked like a secret]" : l)).join("\n");
  const parts = splitParts(clean);
  box.items = [...box.items, ...parts.map((p) => ({ id: randomUUID().slice(0, 8), channel, thread, text: p, at: now, tries: 0 }))].slice(-OUT_KEEP);
  writeJson(outFile(), box);
}
export function pendingOut(): OutItem[] { return readJson<{ items: OutItem[] }>(outFile(), { items: [] }).items.slice(0, 20); }
export function markOut(sent: string[], failed: string[]) {
  const box = readJson<{ items: OutItem[] }>(outFile(), { items: [] });
  const s = new Set(sent), f = new Set(failed);
  box.items = box.items.filter((x) => !s.has(x.id)).map((x) => (f.has(x.id) ? { ...x, tries: x.tries + 1 } : x)).filter((x) => x.tries < TRIES_MAX);
  writeJson(outFile(), box);
}

