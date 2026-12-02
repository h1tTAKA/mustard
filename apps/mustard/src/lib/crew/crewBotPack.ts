// 봇 파일(#1422 H9) — 봇 하나를 `<이름>.mustard-bot.json` 하나로 내보내고 가져옴. 서버 전용.
// 들어가는 것: 이름·임무·색, ABOUT.md, 자동화(언제·할 일 글), 기억(고른 경우만). 실행 AI·실행 기록·대화는 안 넣음.
// 내보낼 때 비밀처럼 보이는 줄은 뺌. 가져올 때는 남이 만든 글이라 플래그로 경고하고, 자동화는 전부 꺼진 채, 실행 AI는 받는 사람이 고름.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyAutomationOp, listAutomations } from "./crewBotAutomations.ts";
import { applyBotOp, botHome, listBots } from "./crewBots.ts";
import { isSecret } from "./crewBotTidy.ts";

export const PACK_KIND = "mustard-bot", PACK_VERSION = 1, PACK_MAX = 1_000_000;
const NAME_MAX = 60, MISSION_MAX = 4000, ABOUT_MAX = 20_000, AUTO_MAX = 10, TOPIC_MAX = 20, MEMORY_LINES = 2000, TOPIC_RE = /^[\w-]{1,64}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;

export type PackAutomation = { name: string; prompt: string; when: unknown };
export type BotPack = {
  kind: typeof PACK_KIND; version: number; exportedAt: string;
  bot: { name: string; mission: string; color?: string };
  about: string;
  automations: PackAutomation[];
  memory?: { main: string; topics: { name: string; text: string }[] };
};
export type Flag = { kind: "secret" | "pipeShell" | "sudo" | "exfil" | "hiddenUnicode"; where: string; line: number };

// 비밀처럼 보이는 줄 빼기(빼낸 수 같이)
function scrub(text: string): { text: string; removed: number } {
  let removed = 0;
  const out = text.split("\n").filter((l) => { if (isSecret(l)) { removed++; return false; } return true; });
  return { text: out.join("\n"), removed };
}
const read = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };

// 내보내기 — 결과와 빼낸 비밀 줄 수
export function makePack(botId: string, opts: { memory: boolean; name?: string }, now = Date.now()): { pack: BotPack; removed: number } {
  const bot = listBots().find((b) => b.id === botId);
  if (!bot) throw new Error("not a bot");
  const home = botHome(botId);
  let removed = 0;
  const clean = (t: string) => { const r = scrub(t); removed += r.removed; return r.text; };
  const about = clean(read(join(home, "ABOUT.md")).slice(0, ABOUT_MAX));
  let automations: PackAutomation[] = [];
  try { automations = listAutomations(botId).slice(0, AUTO_MAX).map((a) => ({ name: a.name, prompt: clean(a.prompt), when: a.when })); } catch { /* 자동화 파일이 깨졌으면 빼고 */ }
  let memory: BotPack["memory"];
  if (opts.memory) {
    const dir = join(home, "memory");
    const topics = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md") && TOPIC_RE.test(f.slice(0, -3))).slice(0, TOPIC_MAX).map((f) => ({ name: f.slice(0, -3), text: clean(read(join(dir, f))) })) : [];
    memory = { main: clean(read(join(home, "MEMORY.md")).split("\n").slice(0, MEMORY_LINES).join("\n")), topics };
  }
  const name = (opts.name || bot.name || bot.id).slice(0, NAME_MAX);
  const mission = clean((bot.mission || bot.description || name).slice(0, MISSION_MAX));
  return { pack: { kind: PACK_KIND, version: PACK_VERSION, exportedAt: new Date(now).toISOString(), bot: { name, mission, ...(bot.color ? { color: bot.color } : {}) }, about, automations, ...(memory ? { memory } : {}) }, removed };
}

// 읽기 — 모양 맞추기. 버전이 더 높거나 봇 파일이 아니면 throw. 모르는 칸은 버리고 이름을 돌려줌.
export function readPack(raw: unknown): { pack: BotPack; dropped: string[] } {
  const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? null);
  if (text.length > PACK_MAX) throw new Error("file is larger than 1 MB");
  let j: Record<string, unknown>;
  try { j = typeof raw === "string" ? JSON.parse(raw) : (raw as Record<string, unknown>); } catch { throw new Error("not a JSON file"); }
  if (!j || typeof j !== "object" || j.kind !== PACK_KIND) throw new Error("not a Mustard bot file");
  if (typeof j.version !== "number" || j.version > PACK_VERSION) throw new Error("made by a newer Mustard — update to import it");
  const known = new Set(["kind", "version", "exportedAt", "bot", "about", "automations", "memory"]);
  const dropped = Object.keys(j).filter((k) => !known.has(k));
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
  const b = (j.bot ?? {}) as Record<string, unknown>;
  const name = str(b.name, NAME_MAX).replace(/\s+/g, " ").trim();
  if (!name) throw new Error("the bot file has no name");
  const autos = (Array.isArray(j.automations) ? j.automations : []).slice(0, AUTO_MAX).map((a) => { const o = (a ?? {}) as Record<string, unknown>; return { name: str(o.name, 80), prompt: str(o.prompt, 4000), when: o.when }; }).filter((a) => a.name && a.prompt);
  const m = j.memory as Record<string, unknown> | undefined;
  const memory = m && typeof m === "object" ? {
    main: str(m.main, 400_000).split("\n").slice(0, MEMORY_LINES).join("\n"),
    topics: (Array.isArray(m.topics) ? m.topics : []).map((x) => { const o = (x ?? {}) as Record<string, unknown>; return { name: str(o.name, 64), text: str(o.text, 200_000) }; }).filter((x) => TOPIC_RE.test(x.name)).slice(0, TOPIC_MAX),
  } : undefined;
  const color = typeof b.color === "string" && COLOR_RE.test(b.color) ? b.color : undefined;
  return {
    pack: { kind: PACK_KIND, version: PACK_VERSION, exportedAt: str(j.exportedAt, 40), bot: { name, mission: str(b.mission, MISSION_MAX).trim() || name, ...(color ? { color } : {}) }, about: str(j.about, ABOUT_MAX), automations: autos, ...(memory ? { memory } : {}) },
    dropped,
  };
}

// 검사 — 플래그 목록(어디·몇째 줄). 플래그가 없어도 안전하다는 뜻은 아님(화면이 그렇게 말함).
const RULES: [Flag["kind"], RegExp][] = [
  ["pipeShell", /\b(curl|wget)\b[^\n]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/i],
  ["sudo", /\bsudo\b/],
  ["exfil", /\b(scp|rsync)\b[^\n]*\S+@\S+:|\bcurl\b[^\n]*(\s-T\s|--upload-file|\s-d\s*@|--data(-binary)?\s*@|-F\s*\S+=@)|\bnc\b\s+-?\w*\s*\S+\s+\d{2,5}\b/i],
  ["hiddenUnicode", /[​-‏‪-‮⁠-⁤⁦-⁩﻿]/],
];
export function scanPack(p: BotPack): Flag[] {
  const flags: Flag[] = [];
  const scan = (where: string, text: string) => text.split("\n").forEach((l, i) => {
    if (isSecret(l)) flags.push({ kind: "secret", where, line: i + 1 });
    for (const [kind, re] of RULES) if (re.test(l)) flags.push({ kind, where, line: i + 1 });
  });
  scan("name", p.bot.name); scan("mission", p.bot.mission); scan("ABOUT.md", p.about);
  p.automations.forEach((a, i) => scan(`automation ${i + 1} (${a.name})`, `${a.name}\n${a.prompt}`));
  if (p.memory) { scan("MEMORY.md", p.memory.main); p.memory.topics.forEach((t) => scan(`memory/${t.name}.md`, t.text)); }
  return flags.slice(0, 200);
}

// 가져오기 — 새 봇(이름이 겹치면 " (2)"…), ABOUT·기억 쓰기, 자동화는 꺼진 채. 실행 AI는 받는 사람이 고른 것. 결과: 새 봇 id, 못 넣은 자동화 수
export function importPack(p: BotPack, opts: { name?: string; provider?: string; model?: string }, now = Date.now()): { id: string; skipped: number } {
  const taken = new Set(listBots().map((b) => (b.name || b.id).toLowerCase()));
  const base = (opts.name?.trim() || p.bot.name).slice(0, NAME_MAX);
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()) && n < 100; n++) name = `${base.slice(0, NAME_MAX - 5)} (${n})`;
  const before = new Set(listBots().map((b) => b.id));
  const after = applyBotOp({ op: "create", name, mission: p.bot.mission, ...(opts.provider ? { provider: opts.provider as never } : {}), ...(opts.model ? { model: opts.model } : {}), ...(p.bot.color ? { color: p.bot.color } : {}) }, now);
  const bot = after.find((b) => !before.has(b.id));
  if (!bot) throw new Error("create failed");
  const home = botHome(bot.id);
  if (p.about.trim()) writeFileSync(join(home, "ABOUT.md"), p.about);
  if (p.memory) {
    if (p.memory.main.trim()) writeFileSync(join(home, "MEMORY.md"), p.memory.main);
    if (p.memory.topics.length) { mkdirSync(join(home, "memory"), { recursive: true }); for (const t of p.memory.topics) writeFileSync(join(home, "memory", `${t.name}.md`), t.text); }
  }
  let skipped = 0;
  for (const a of p.automations) {
    try {
      const made = applyAutomationOp(bot.id, { op: "add", name: a.name, prompt: a.prompt, when: a.when }, now);
      if (made) applyAutomationOp(bot.id, { op: "set", id: made.id, enabled: false }, now); // 받자마자 내 컴퓨터에서 돌지 않게
    } catch { skipped++; } // 지난 한 번·틀린 언제 등
  }
  return { id: bot.id, skipped };
}
