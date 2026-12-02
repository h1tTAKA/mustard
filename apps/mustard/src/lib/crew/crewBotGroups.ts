// 봇 홈 그룹 방(#1432 H13) — botsDir/.groups.json. 서버 전용, 저장·멘션만(답 실행은 라우트가 H10 요청으로).
// 그룹 = 이름 · 멤버 봇 · 답하는 방식(mention: @부른 봇만 / all: 멤버 전부) · 글(주인·봇, 방마다 최근 200).
// 봇끼리 그룹 안에서 서로 답하지 않음(폭주 방지) — 주인 글에만 답.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { botsDir, listBots } from "./crewBots.ts";

export type GroupMsg = { id: string; from: string; text: string; at: number; tone?: "warn" }; // from = "owner" 또는 봇 id
export type Group = { id: string; name: string; bots: string[]; reply: "mention" | "all"; msgs: GroupMsg[]; createdAt: number; updatedAt: number };
type Store = { groups: Group[] };
export const GROUPS_MAX = 30, MSGS_KEEP = 200, MEMBERS_MAX = 12, TEXT_MAX = 4000, CONTEXT = 10;
const NAME_MAX = 60;

const file = () => join(botsDir(), ".groups.json");
function read(): Store {
  if (!existsSync(file())) return { groups: [] };
  try {
    const j = JSON.parse(readFileSync(file(), "utf8")) as Partial<Store>;
    return { groups: (Array.isArray(j.groups) ? j.groups : []).filter((g) => g && typeof g.id === "string" && Array.isArray(g.bots)).map((g) => ({ ...g, msgs: Array.isArray(g.msgs) ? g.msgs : [], reply: g.reply === "all" ? "all" : "mention" })) };
  } catch { throw new Error(".groups.json unreadable"); } // 깨진 파일 위에 빈 목록을 덮어쓰지 않음
}
function write(s: Store) { mkdirSync(botsDir(), { recursive: true }); const f = file(); writeFileSync(`${f}.tmp`, JSON.stringify(s, null, 1)); renameSync(`${f}.tmp`, f); }
const live = (g: Group) => { const ids = new Set(listBots().map((b) => b.id)); return { ...g, bots: g.bots.filter((b) => ids.has(b)) }; }; // 지운 봇은 빠짐

export function listGroups(): Group[] { return read().groups.map(live); }
export function getGroup(id: string): Group | null { const g = read().groups.find((x) => x.id === id); return g ? live(g) : null; }

function cleanBots(v: unknown): string[] {
  const ids = new Set(listBots().map((b) => b.id));
  const bots = [...new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && ids.has(x)) : [])];
  if (bots.length < 2) throw new Error("a group needs at least 2 bots");
  if (bots.length > MEMBERS_MAX) throw new Error(`a group can have at most ${MEMBERS_MAX} bots`);
  return bots;
}
const cleanName = (v: unknown) => { const n = typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) : ""; if (!n) throw new Error("name is required"); return n; };

export type GroupOp =
  | { op: "create"; name: unknown; bots: unknown; reply?: unknown }
  | { op: "update"; id: string; name?: unknown; bots?: unknown; reply?: unknown }
  | { op: "delete"; id: string };
export function applyGroupOp(o: GroupOp, now = Date.now()): Group | null {
  const s = read();
  if (o.op === "create") {
    if (s.groups.length >= GROUPS_MAX) throw new Error(`at most ${GROUPS_MAX} groups`);
    const g: Group = { id: `g-${randomUUID().slice(0, 8)}`, name: cleanName(o.name), bots: cleanBots(o.bots), reply: o.reply === "all" ? "all" : "mention", msgs: [], createdAt: now, updatedAt: now };
    s.groups.push(g); write(s); return g;
  }
  const g = s.groups.find((x) => x.id === o.id);
  if (!g) throw new Error("no group");
  if (o.op === "delete") { s.groups = s.groups.filter((x) => x !== g); write(s); return null; }
  if (o.name !== undefined) g.name = cleanName(o.name);
  if (o.bots !== undefined) g.bots = cleanBots(o.bots);
  if (o.reply !== undefined) g.reply = o.reply === "all" ? "all" : "mention";
  g.updatedAt = now; write(s); return live(g);
}

// 멘션 — 코드블록·인라인 코드·인용 줄은 멘션 아님. 이름 뒤 한글은 조사로 봄(@리뷰 봇한테, 리뷰). 긴 이름부터(“Release Bot”이 “Release”보다 먼저), id로도. 결과는 멤버 중 부른 봇 id.
export function mentioned(text: string, members: { id: string; name: string }[]): string[] {
  let t = text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ").split("\n").filter((l) => !/^\s*>/.test(l)).join("\n");
  const out: string[] = [];
  const keys = members.flatMap((m) => [{ id: m.id, key: m.name }, { id: m.id, key: m.id }]).filter((k) => k.key).sort((a, b) => b.key.length - a.key.length);
  for (const k of keys) {
    const re = new RegExp(`@${k.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s.,!?:;)'"、。，！？]|[가-힣])`, "gi");
    if (re.test(t)) { if (!out.includes(k.id)) out.push(k.id); t = t.replace(re, " "); } // 찾은 건 지움 — 짧은 이름이 같은 자리를 또 잡지 않게
  }
  return out;
}

// 주인 글 → 저장하고 답할 봇(멘션, all이면 멤버 전부). 앞선 글 10개는 요청에 같이 넣을 맥락으로.
export function postOwner(id: string, text: unknown, now = Date.now()): { msg: GroupMsg; targets: string[]; context: GroupMsg[]; group: Group } {
  const s = read();
  const g0 = s.groups.find((x) => x.id === id);
  if (!g0) throw new Error("no group");
  const t = typeof text === "string" ? text.trim() : "";
  if (!t) throw new Error("text is empty");
  if (t.length > TEXT_MAX) throw new Error(`text can be at most ${TEXT_MAX} characters`);
  const g = live(g0);
  const members = listBots().filter((b) => g.bots.includes(b.id)).map((b) => ({ id: b.id, name: b.name || b.id }));
  const called = mentioned(t, members);
  const targets = called.length ? called : g.reply === "all" ? g.bots : [];
  const context = g0.msgs.slice(-CONTEXT);
  const msg: GroupMsg = { id: randomUUID().slice(0, 8), from: "owner", text: t, at: now };
  g0.msgs = [...g0.msgs, msg].slice(-MSGS_KEEP); g0.updatedAt = now;
  write(s);
  return { msg, targets, context, group: g };
}

// 봇 답 붙이기(요청이 끝났을 때) — 그룹이 사라졌으면 조용히 버림
export function appendReply(id: string, bot: string, text: string, now = Date.now(), tone?: "warn") {
  try {
    const s = read();
    const g = s.groups.find((x) => x.id === id);
    if (!g) return;
    g.msgs = [...g.msgs, { id: randomUUID().slice(0, 8), from: bot, text: text.slice(0, 8000), at: now, ...(tone ? { tone } : {}) }].slice(-MSGS_KEEP);
    g.updatedAt = now;
    write(s);
  } catch { /* 파일이 깨졌으면 답을 못 붙임 — 요청 기록엔 남음 */ }
}
