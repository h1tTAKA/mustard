// 봇 둘러보기(#1414 H6d) — 읽기 전용 실행 판정 + 제안 저장. 서버 전용.
// 둘러보기 대화(origin "look")는 앱 권한 단계(chatSessions ask)에서 readOnlyAllowed로만 통과 — 문구가 뚫려도 못 씀.
// Claude 대화는 모든 도구가 PreToolUse 훅 → ask를 거치므로 Claude 봇만 둘러보기 가능(다른 AI는 화면에 안내).

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nextAfter } from "./crewBotAutomations.ts";
import { botHome, listBots } from "./crewBots.ts";
// ── 읽기 전용 판정(순수) ──
const READ_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "NotebookRead", "WebFetch", "WebSearch", "TodoWrite", "mcp__mustard__bot_item_list", "mcp__mustard__bot_automation_list"]);
const SHELL_META = /[;&|<>`\n\r]|\$\(/; // 이어 붙이기·파이프·리다이렉트·치환 — 하나라도 있으면 거절(판정을 단순하고 확실하게)
const PLAIN = new Set(["ls", "cat", "head", "tail", "wc", "pwd", "stat", "file", "tree", "date", "which", "grep", "rg", "echo"]);
const GIT_READ = new Set(["log", "show", "diff", "status", "rev-parse", "ls-files", "blame", "shortlog", "describe"]);
const GH_READ = new Set(["view", "list", "checks", "diff", "status"]);
const GH_AREAS = new Set(["pr", "issue", "run", "repo", "release", "workflow"]);

// 따옴표만 벗기는 단순 쪼개기(메타 문자는 위에서 이미 거절)
const words = (cmd: string) => (cmd.match(/'[^']*'|"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^(['"])(.*)\1$/, "$2"));

export function readOnlyCommand(cmd: string): boolean {
  if (typeof cmd !== "string" || !cmd.trim() || SHELL_META.test(cmd)) return false;
  const [head, ...rest] = words(cmd.trim());
  if (PLAIN.has(head)) return true;
  if (head === "find") return !rest.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/.test(a));
  if (head === "git") {
    if (rest.some((a) => /^(-c|--output|--exec|--config-env)/.test(a) || a === "-o")) return false; // 설정 바꿔 끼우기·파일로 쓰기
    const sub = rest.find((a) => !a.startsWith("-"));
    if (sub && GIT_READ.has(sub)) return true;
    if (sub === "branch") return rest.filter((a) => a !== "branch").every((a) => /^(-a|-r|-v|-vv|--all|--remotes|--list|--show-current|--merged|--no-merged|--contains)$/.test(a));
    if (sub === "remote") return rest.filter((a) => a !== "remote").every((a) => a === "-v");
    return false;
  }
  if (head === "gh") {
    const [area, verb] = rest;
    if (area === "api") return !rest.some((a) => /^(-X|--method|-f|-F|--field|--raw-field|--input)/.test(a)); // GET만
    return GH_AREAS.has(area) && GH_READ.has(verb);
  }
  return false;
}

export function readOnlyAllowed(tool: string, input: Record<string, unknown>): boolean {
  if (READ_TOOLS.has(tool)) return true;
  if (tool === "Bash") return readOnlyCommand(String(input?.command ?? ""));
  return false;
}

// ── 둘러보기 설정·기록·제안(파일) ──

export const PRESETS = { twice: ["09:00", "14:00"], morning: ["09:00"], every4: ["09:00", "13:00", "17:00"] } as const;
export type Preset = keyof typeof PRESETS;
export type LookRun = { at: number; status: "running" | "done" | "failed"; chatId?: string; n?: number; reason?: string; endedAt?: number; manual?: boolean };
export type LookState = { on: boolean; preset: Preset; focus: string; since: number; last: number; failStreak: number; error?: string; runs: LookRun[] };
export type SuggestionState = "open" | "started" | "dismissed";
export type Suggestion = { id: string; key: string; title: string; why: string; ask: string; link?: string; at: number; state: SuggestionState; stateAt: number };

export const LOOK_FAIL_STOP = 5, LOOK_RUNS_KEEP = 50, SUGGEST_PER_RUN = 5, SUGGEST_KEEP = 100, FOCUS_MAX = 500;
const DAY = 86_400_000, OPEN_DAYS = 3, DECIDED_DAYS = 30;
const lookFile = (bot: string) => join(botHome(bot), "look.json");
const sugFile = (bot: string) => join(botHome(bot), "suggestions.json");
const atomic = (f: string, s: string) => { writeFileSync(`${f}.tmp`, s); renameSync(`${f}.tmp`, f); };
function ensureBot(bot: string) { if (!listBots().some((b) => b.id === bot)) throw new Error("not a bot"); }
const readJson = <T,>(f: string, d: T): T => { try { return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : d; } catch { return d; } };

export function readLook(bot: string): LookState {
  ensureBot(bot);
  const j = readJson<Partial<LookState>>(lookFile(bot), {});
  return {
    on: j.on === true, preset: j.preset && j.preset in PRESETS ? j.preset : "twice", focus: typeof j.focus === "string" ? j.focus.slice(0, FOCUS_MAX) : "",
    since: Number(j.since) || 0, last: Number(j.last) || 0, failStreak: Number(j.failStreak) || 0,
    ...(typeof j.error === "string" ? { error: j.error } : {}),
    runs: Array.isArray(j.runs) ? j.runs.filter((r) => r && typeof r.at === "number").slice(-LOOK_RUNS_KEEP) : [],
  };
}
export function writeLook(bot: string, s: LookState) { atomic(lookFile(bot), JSON.stringify({ ...s, runs: s.runs.slice(-LOOK_RUNS_KEEP) }, null, 1)); }

// 켜기·주기·초점 — 켤 때는 지금부터(켜기 전 슬롯은 안 따라잡음)
export function setLook(bot: string, p: { on?: unknown; preset?: unknown; focus?: unknown }, now = Date.now()): LookState {
  const s = readLook(bot);
  if (p.preset !== undefined) { if (typeof p.preset !== "string" || !(p.preset in PRESETS)) throw new Error("preset must be twice, morning or every4"); s.preset = p.preset as Preset; s.since = now; }
  if (p.focus !== undefined) s.focus = String(p.focus).replace(/\s+/g, " ").trim().slice(0, FOCUS_MAX);
  if (p.on !== undefined) { const on = p.on === true; if (on && !s.on) { s.since = now; s.failStreak = 0; delete s.error; } s.on = on; }
  writeLook(bot, s);
  return s;
}

const when = (s: LookState) => ({ kind: "daily" as const, times: [...PRESETS[s.preset]], days: [1, 2, 3, 4, 5] }); // 평일만
export const lookDue = (s: LookState, now: number): number | null => { if (!s.on) return null; const t = nextAfter(when(s), Math.max(s.since, s.last)); return t !== null && t <= now ? t : null; };
export const lookNext = (s: LookState, now: number): number | null => (s.on ? nextAfter(when(s), Math.max(s.since, s.last, now - 1)) : null);

// ── 제안 ──
const CRED = /\/\/[^/\s]*:[^/\s]*@|[?&](token|access_token|key|api_key|apikey|secret|password|sig|signature)=/i;
const normKey = (link: string | undefined, title: string) => (link ? link.replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase() : `t:${title.toLowerCase().replace(/\W+/g, " ").trim()}`);

export function readSuggestions(bot: string): Suggestion[] {
  ensureBot(bot);
  const j = readJson<{ items?: Suggestion[] }>(sugFile(bot), {});
  return Array.isArray(j.items) ? j.items.filter((x) => x && typeof x.id === "string" && typeof x.title === "string") : [];
}
const writeSuggestions = (bot: string, items: Suggestion[]) => atomic(sugFile(bot), JSON.stringify({ items }, null, 1));

// 답에서 제안 꺼내기(틀린 건 버림) — 회당 5, 제목 80·이유 400·부탁 2000, 링크는 https만·자격증명 실린 건 버림
export function parseSuggestions(answer: string): Omit<Suggestion, "id" | "at" | "state" | "stateAt">[] {
  const a = answer.indexOf("{"), b = answer.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("noJson");
  let j: { suggestions?: unknown };
  try { j = JSON.parse(answer.slice(a, b + 1)); } catch { throw new Error("badJson"); }
  if (!Array.isArray(j.suggestions)) throw new Error("noSuggestions");
  const out: Omit<Suggestion, "id" | "at" | "state" | "stateAt">[] = [];
  for (const raw of j.suggestions) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const one = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
    const title = one(r.title, 80), why = one(r.why, 400), ask = typeof r.ask === "string" ? r.ask.trim().slice(0, 2000) : "";
    let link = typeof r.link === "string" ? r.link.trim() : "";
    if (link && (!/^https:\/\/[^\s]+$/.test(link) || CRED.test(link) || link.length > 500)) link = "";
    if (!title || !ask) continue;
    out.push({ key: normKey(link || undefined, title), title, why, ask, ...(link ? { link } : {}) });
    if (out.length >= SUGGEST_PER_RUN) break;
  }
  return out;
}

// 저장 — 오래 열린 건(3일) 자동 무시, 결정된 건 30일 뒤 지움, 같은 키는 다시 안 넣음, 최대 100(오래된 결정부터 뺌). 결과: 새로 넣은 수
export function addSuggestions(bot: string, list: ReturnType<typeof parseSuggestions>, now = Date.now()): number {
  let items = readSuggestions(bot);
  for (const x of items) if (x.state === "open" && now - x.at > OPEN_DAYS * DAY) { x.state = "dismissed"; x.stateAt = now; }
  items = items.filter((x) => x.state === "open" || now - x.stateAt < DECIDED_DAYS * DAY);
  const keys = new Set(items.map((x) => x.key));
  let n = 0;
  for (const s of list) { if (keys.has(s.key)) continue; keys.add(s.key); items.push({ ...s, id: `s_${randomUUID().slice(0, 8)}`, at: now, state: "open", stateAt: now }); n++; }
  while (items.length > SUGGEST_KEEP) { const i = items.findIndex((x) => x.state !== "open"); items.splice(i >= 0 ? i : 0, 1); }
  writeSuggestions(bot, items);
  return n;
}
export function setSuggestion(bot: string, id: string, state: "started" | "dismissed", now = Date.now()): Suggestion {
  const items = readSuggestions(bot);
  const x = items.find((s) => s.id === id);
  if (!x) throw new Error("no such suggestion");
  x.state = state; x.stateAt = now;
  writeSuggestions(bot, items);
  return x;
}
// 다음 둘러보기에 줄 되먹임 — 아직 열린 것(3일)·시작한 것(14일)·무시한 것(30일) 제목
export function feedback(bot: string, now = Date.now()) {
  const items = readSuggestions(bot), age = (x: Suggestion, d: number) => now - x.stateAt < d * DAY;
  return { open: items.filter((x) => x.state === "open" && age(x, 3)).map((x) => x.title), started: items.filter((x) => x.state === "started" && age(x, 14)).map((x) => x.title), dismissed: items.filter((x) => x.state === "dismissed" && age(x, 30)).map((x) => x.title) };
}
