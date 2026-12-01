// 봇 기억 정리(#1412 H6c) — MEMORY.md의 겹친 줄 합치기·낡은 줄 빼기. 서버 전용.
// AI에겐 줄마다 ref(L<줄번호>#<지문 4자>)를 붙여 보여 주고, 답은 ref 연산 JSON만 받음(파일 전체를 다시 쓰게 하지 않음 — 몰래 바꾸거나 잃지 않게).
// 앱이 검증: ref·지문 맞음, 보호 줄(주인 규칙·선호·결정)·비밀 줄 아님, 빼는 줄 ≤ 25%. 뺀 줄은 memory/archive.md로. 되돌리기는 정리 직후 그대로일 때만.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { botHome, listBots } from "./crewBots.ts";

export type TidyMode = "night" | "week" | "off";
export type TidyEntry = { at: number; merged: number; retired: number; before: string; after: string; undone?: boolean };
export type TidyState = { mode: TidyMode; lastAt: number; lastDay: string; failStreak: number; error?: string; ownerCounts?: Record<string, number>; history: TidyEntry[] }; // ownerCounts = 마지막 정리 때 대화별 주인 메시지 수
export type TidyOps = { merge: { refs: string[]; text: string }[]; retire: { ref: string; why: string }[] };

export const MIN_FACTS = 5, MAX_REMOVE = 0.25, HISTORY_KEEP = 14, FAIL_STOP = 5;
const TEXT_MAX = 400;

// 사실 줄 = 제목·표·코드 울타리·주석·구분선·빈 줄이 아닌 줄
const isFact = (l: string) => !!l.trim() && !/^\s*(#|\||```|<!--|---|\*\*\*|===)/.test(l);
// 보호 줄 — 주인의 규칙·선호·결정, "항상/절대/앞으로" 같은 지시. 정리가 못 건드림.
const PROTECT = /^\s*(?:[-*]\s+)?(?:\d{4}-\d{2}-\d{2}\s+)?(?:\(?(?:rule|preference|decision)\)?\s*[:)]|always\b|never\b|from now on\b|항상|절대|앞으로|常に|絶対|今後)|\bprefer|선호|좋아함|싫어함|好み/i; // 선호는 문장 안 어디든(리뷰)
// 비밀처럼 보이는 줄 — AI에게도 안 보여 줌
const SECRET = /(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY|\b[A-Za-z0-9+/_-]{40,}\b)/;
export const isProtected = (l: string) => PROTECT.test(l);
export const isSecret = (l: string) => SECRET.test(l);
const sig = (l: string) => createHash("sha256").update(l).digest("hex").slice(0, 4);

// AI에게 보일 글 + 고를 수 있는 ref → 줄 번호(0부터). 보호·비밀 줄은 보이되(비밀은 가림) ref 없음.
export function tidyInput(memory: string): { text: string; refs: Map<string, number>; facts: number } {
  const lines = memory.split("\n"), refs = new Map<string, number>(), out: string[] = [];
  let facts = 0, fence = false;
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) { fence = !fence; return; }
    if (fence) return; // 코드 울타리 안은 사실 줄 아님(통째로 둠, 리뷰)
    if (!isFact(l)) return;
    facts++;
    if (/^\s+\S/.test(l) && !/^\s*[-*]\s/.test(l)) { out.push(`[locked] ${l.trim()}`); return; } // 윗줄에 딸린 이어진 줄 — 따로 빼면 윗줄이 깨짐
    if (isSecret(l)) { out.push(`[locked] [secret hidden]`); return; }
    if (isProtected(l)) { out.push(`[locked] ${l.trim()}`); return; }
    const ref = `L${i + 1}#${sig(l)}`;
    refs.set(ref, i);
    out.push(`${ref} ${l.trim()}`);
  });
  return { text: out.join("\n"), refs, facts };
}

// 답에서 JSON 꺼내 모양 맞추기(틀리면 throw)
export function parseOps(answer: string): TidyOps {
  const a = answer.indexOf("{"), b = answer.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("noJson");
  let j: Record<string, unknown>;
  try { j = JSON.parse(answer.slice(a, b + 1)); } catch { throw new Error("badJson"); }
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  return {
    merge: arr(j.merge).map((m) => ({ refs: arr((m as Record<string, unknown>)?.refs).map(String), text: String((m as Record<string, unknown>)?.text ?? "") })),
    retire: arr(j.retire).map((r) => ({ ref: String((r as Record<string, unknown>)?.ref ?? ""), why: String((r as Record<string, unknown>)?.why ?? "").slice(0, 200) })),
  };
}

// 합친 글이 원래 줄들에서 나왔나 — 글자 두 개씩 묶음(언어 무관)의 70% 이상이 원래 줄들에 있어야 함
const grams = (t: string) => { const x = t.toLowerCase().replace(/^(?:[-*]\s+)?(?:\d{4}-\d{2}-\d{2}\s+)?/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim(); const g = new Set<string>(); for (let i = 0; i < x.length - 1; i++) g.add(x.slice(i, i + 2)); return g; };
// + 낱말 검사: 원래 줄에 없는 낱말은 이음말(and·both·also…)만 허용 — 숫자·이름·버전이 바뀌면 거절(pnpm → npm 같은, 리뷰).
// 빈칸으로 안 나뉘는 말(한·중·일)은 원래 줄 글 안에 들어 있으면 통과.
const GLUE = new Set(["and", "or", "the", "a", "an", "of", "in", "on", "for", "to", "with", "both", "also", "but", "is", "are", "was", "were", "be", "it", "its", "as", "by", "at", "from", "that", "this", "which", "not", "no", "all", "each", "only", "now"]);
const wordsOf = (t: string) => t.toLowerCase().replace(/^(?:[-*]\s+)?(?:\d{4}-\d{2}-\d{2}\s+)?/, "").match(/[\p{L}\p{N}][\p{L}\p{N}._/-]*/gu) ?? [];
export function derived(text: string, sources: string[]): boolean {
  const t = grams(text), src = new Set(sources.flatMap((l) => [...grams(l)]));
  if (!t.size || [...t].filter((x) => src.has(x)).length / t.size < 0.7) return false;
  const srcWords = new Set(sources.flatMap(wordsOf)), srcText = sources.join(" ").toLowerCase();
  return wordsOf(text).every((w) => srcWords.has(w) || GLUE.has(w) || (/[^\x00-\x7f]/.test(w) && srcText.includes(w)));
}

// 연산 적용(순수). 결과 null = 할 것 없음. 틀리면 throw(코드 = 실패 이유).
export function applyOps(memory: string, ops: TidyOps, today: string): { after: string; archive: string[]; merged: number; retired: number } | null {
  if (!ops.merge.length && !ops.retire.length) return null;
  const { refs, facts } = tidyInput(memory);
  const lines = memory.split("\n");
  const used = new Set<string>();
  const take = (ref: string) => {
    const i = refs.get(ref);
    if (i === undefined) throw new Error(`unknownRef ${ref}`); // 없는 줄·지문 안 맞음(그사이 바뀜)·보호/비밀 줄
    if (used.has(ref)) throw new Error(`refTwice ${ref}`);
    used.add(ref);
    return i;
  };
  const drop = new Set<number>(), put = new Map<number, string>(), archive: string[] = [];
  for (const m of ops.merge) {
    const text = m.text.replace(/\s+/g, " ").trim().replace(/^(?:[-*]\s+)?(?:\d{4}-\d{2}-\d{2}\s+)?/, ""); // 날짜·글머리는 앱이 붙임
    if (m.refs.length < 2) throw new Error("mergeNeedsTwo");
    if (!text || text.length > TEXT_MAX) throw new Error("mergeText");
    if (isSecret(text)) throw new Error("secret");
    if (isProtected(text)) throw new Error("mergeProtected"); // 정리가 새 규칙·선호 줄을 만들지 못하게(리뷰)
    const idx = m.refs.map(take).sort((x, y) => x - y);
    if (!derived(text, idx.map((i) => lines[i]))) throw new Error("mergeNotDerived"); // 합친 글은 원래 줄들에서 나와야 함 — 새 사실 끼워 넣기 방지(리뷰)
    const date = idx.map((i) => /\d{4}-\d{2}-\d{2}/.exec(lines[i])?.[0] ?? "").sort().at(-1) || today; // 합친 줄 중 가장 최근 날짜(정리한 날 아님, 리뷰)
    put.set(idx[0], `- ${date} ${text}`);
    for (const i of idx.slice(1)) drop.add(i);
    for (const i of idx) archive.push(`- ${today} merged into ${JSON.stringify(text)}: ${lines[i].trim()}`);
  }
  for (const r of ops.retire) {
    const i = take(r.ref);
    drop.add(i);
    archive.push(`- ${today} retired${r.why ? ` (${r.why.replace(/\s+/g, " ").trim()})` : ""}: ${lines[i].trim()}`);
  }
  if (drop.size > Math.floor(facts * MAX_REMOVE)) throw new Error("tooManyRemoved");
  const after = lines.flatMap((l, i) => (drop.has(i) ? [] : [put.get(i) ?? l])).join("\n");
  return { after, archive, merged: ops.merge.length, retired: ops.retire.length };
}

// ── 파일 ──
const stateFile = (bot: string) => join(botHome(bot), "tidy.json");
const memFile = (bot: string) => join(botHome(bot), "MEMORY.md");
function ensureBot(bot: string) { if (!listBots().some((b) => b.id === bot)) throw new Error("not a bot"); }
const atomic = (f: string, s: string) => { writeFileSync(`${f}.tmp`, s); renameSync(`${f}.tmp`, f); };

export function readTidy(bot: string): TidyState {
  ensureBot(bot);
  let j: Partial<TidyState> = {};
  try { if (existsSync(stateFile(bot))) j = JSON.parse(readFileSync(stateFile(bot), "utf8")); } catch { /* 깨졌으면 기본값(기록만 잃음) */ }
  return {
    mode: j.mode === "week" || j.mode === "off" ? j.mode : "night",
    lastAt: Number(j.lastAt) || 0, lastDay: typeof j.lastDay === "string" ? j.lastDay : "", failStreak: Number(j.failStreak) || 0,
    ...(typeof j.error === "string" ? { error: j.error } : {}),
    ...(j.ownerCounts && typeof j.ownerCounts === "object" ? { ownerCounts: j.ownerCounts } : {}),
    history: Array.isArray(j.history) ? j.history.filter((h) => h && typeof h.before === "string" && typeof h.after === "string").slice(-HISTORY_KEEP) : [],
  };
}
export function writeTidy(bot: string, s: TidyState) { atomic(stateFile(bot), JSON.stringify({ ...s, history: s.history.slice(-HISTORY_KEEP) }, null, 1)); }
export const readMemory = (bot: string) => { try { return readFileSync(memFile(bot), "utf8"); } catch { return ""; } };

// 적용 결과를 파일로 — 그사이 MEMORY.md가 바뀌었으면(봇이 대화 중 씀) 중단
// 한계: 읽어 비교하고 쓰는 사이(밀리초)에 봇이 쓰면 그 줄을 덮을 수 있음 — 봇이 한가할 때만 돌려 창을 좁힘(파일 잠금 없음)
export function commitTidy(bot: string, before: string, r: { after: string; archive: string[]; merged: number; retired: number }, now: number): TidyEntry {
  if (readMemory(bot) !== before) throw new Error("changedDuring");
  atomic(memFile(bot), r.after);
  const dir = join(botHome(bot), "memory");
  mkdirSync(dir, { recursive: true });
  const arch = join(dir, "archive.md");
  if (!existsSync(arch)) writeFileSync(arch, "# Archive\n\nLines taken out of MEMORY.md by memory tidy (newest last).\n\n");
  appendFileSync(arch, r.archive.join("\n") + "\n");
  return { at: now, merged: r.merged, retired: r.retired, before, after: r.after };
}

// 되돌리기 — 그 정리 직후 그대로일 때만(그 뒤 쓴 줄을 잃지 않게). archive 줄은 남김(기록).
export function undoTidy(bot: string, at: number): TidyState {
  const s = readTidy(bot);
  const e = s.history.find((h) => h.at === at);
  if (!e || e.undone) throw new Error("no such tidy");
  if (readMemory(bot) !== e.after) throw new Error("memory changed since this tidy; edit it by hand");
  atomic(memFile(bot), e.before);
  e.undone = true;
  writeTidy(bot, s);
  return s;
}

export function setTidyMode(bot: string, mode: unknown): TidyState {
  if (mode !== "night" && mode !== "week" && mode !== "off") throw new Error("mode must be night, week or off");
  const s = readTidy(bot);
  if (mode !== "off" && s.mode === "off") { s.failStreak = 0; delete s.error; } // 다시 켜면 실패 수 처음부터
  s.mode = mode;
  writeTidy(bot, s);
  return s;
}
