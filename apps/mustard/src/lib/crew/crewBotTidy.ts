// 봇 기억 정리(#1412 H6c) — MEMORY.md의 겹친 줄 정리(한 줄만 남김)·낡은 줄 빼기. 서버 전용. 정리는 줄을 빼기만 함 — 새 글은 안 씀.
// AI에겐 줄마다 ref(L<줄번호>#<지문 4자>)를 붙여 보여 주고, 답은 ref 연산 JSON만 받음(파일 전체를 다시 쓰게 하지 않음 — 몰래 바꾸거나 잃지 않게).
// 앱이 검증: ref·지문 맞음, 보호 줄(주인 규칙·선호·결정)·비밀 줄 아님, 빼는 줄 ≤ 25%. 뺀 줄은 memory/archive.md로. 되돌리기는 정리 직후 그대로일 때만.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { botHome, listBots } from "./crewBots.ts";

export type TidyMode = "night" | "week" | "off";
export type TidyEntry = { at: number; merged: number; retired: number; before: string; after: string; undone?: boolean };
export type TidyState = { mode: TidyMode; lastAt: number; lastDay: string; failStreak: number; error?: string; ownerCounts?: Record<string, number>; history: TidyEntry[] }; // ownerCounts = 마지막 정리 때 대화별 주인 메시지 수
// merge = 겹친 줄 중 가장 잘 쓴 한 줄(keep)을 그대로 두고 나머지(drop)를 뺌 — AI가 새 글을 쓰지 못함(리뷰: 새로 쓴 글은 사실이 몰래 바뀌는지 가려낼 수 없음)
export type TidyOps = { merge: { keep: string; drop: string[] }[]; retire: { ref: string; why: string }[] };

export const MIN_FACTS = 5, MAX_REMOVE = 0.25, HISTORY_KEEP = 14, FAIL_STOP = 5;

const BULLET = /^\s*(?:[-*+]|\d+[.)])\s/; // 글머리(번호 목록 포함)
// 사실 줄 = 제목·표·코드 울타리·주석·구분선·빈 줄이 아닌 줄
const isFact = (l: string) => !!l.trim() && !/^\s*(#|\||```|<!--|---|\*\*\*|===)/.test(l);
// 보호 줄 — 주인의 규칙·선호·결정, "항상/절대/앞으로" 같은 지시. 정리가 못 건드림.
const PROTECT = /^\s*(?:[-*]\s+)?(?:\d{4}-\d{2}-\d{2}\s+)?(?:\(?(?:rule|preference|decision)\)?\s*[:)]|always\b|never\b|from now on\b|항상|절대|앞으로|常に|絶対|今後)|\bprefer|선호|좋아함|싫어함|好み/i; // 선호는 문장 안 어디든(리뷰)
// 비밀처럼 보이는 줄 — AI에게도 안 보여 줌
const SECRET = /(sk-[A-Za-z0-9_-]{16,}|sk_(live|test)_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY|\b[A-Za-z0-9+/_-]{40,}\b)/;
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
    if (isSecret(l)) { out.push(`[locked] [secret hidden]`); return; }
    if (/^\s+\S/.test(l) && !/^\s*[-*]\s/.test(l)) { out.push(`[locked] ${l.trim()}`); return; } // 윗줄에 딸린 이어진 줄 — 따로 빼면 윗줄이 깨짐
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
    merge: arr(j.merge).map((m) => ({ keep: String((m as Record<string, unknown>)?.keep ?? ""), drop: arr((m as Record<string, unknown>)?.drop).map(String) })),
    retire: arr(j.retire).map((r) => ({ ref: String((r as Record<string, unknown>)?.ref ?? ""), why: String((r as Record<string, unknown>)?.why ?? "").slice(0, 200) })),
  };
}

// 연산 적용(순수). 결과 null = 할 것 없음. 틀리면 throw(코드 = 실패 이유).
export function applyOps(memory: string, ops: TidyOps, today: string): { after: string; archive: string[]; merged: number; retired: number } | null {
  if (!ops.merge.length && !ops.retire.length) return null;
  const { refs, facts } = tidyInput(memory);
  const lines = memory.split("\n");
  const used = new Set<string>();
  // 없는 줄·지문 안 맞음·보호/비밀 줄·두 번 쓴 ref는 그 연산만 건너뜀(AI 실수 하나로 그날 정리 전체를 버리지 않게, 리뷰)
  const take = (ref: string): number | undefined => {
    const i = refs.get(ref);
    if (i === undefined || used.has(ref)) return undefined;
    used.add(ref);
    return i;
  };
  const drop = new Set<number>(), archive: string[] = [];
  // 아래에 들여쓴 줄(이어진 글·하위 글머리)이 딸린 줄은 빼지 않음 — 이어진 줄이 남아 엉뚱한 줄에 붙거나, 비밀·코드 울타리가 섞일 수 있음(리뷰)
  // 빈 줄 건너 다음 줄이 들여쓴 줄(이어진 글·하위 글머리)이거나, 바로 아래 줄이 글머리 없는 글(들여쓰지 않은 이어진 글)이면 딸린 줄이 있음
  const hasCont = (i: number) => {
    if (BULLET.test(lines[i]) && lines[i + 1] !== undefined && isFact(lines[i + 1]) && !BULLET.test(lines[i + 1])) return true; // 글머리 줄 바로 아래 글머리 없는 글 = 그 줄의 이어진 글(표·제목·울타리 아님). 글머리 없이 쓴 기억은 줄마다 따로
    let j = i + 1; while (j < lines.length && !lines[j].trim()) j++;
    return j < lines.length && /^\s+\S/.test(lines[j]);
  };
  let mergedN = 0, retiredN = 0; // 실제 적용한 연산 수(건너뛴 건 안 셈)
  const cap = Math.floor(facts * MAX_REMOVE); // 25% 상한 — 넘는 연산은 순서대로 건너뜀(그날 정리 전체를 버리지 않게, 리뷰)
  const removable = (i: number) => !hasCont(i) && drop.size < cap; // 못 빼는 줄은 그 연산만 건너뜀(한 줄 때문에 그날 정리 전체를 버리지 않게, 리뷰)
  for (const m of ops.merge) {
    const k = take(m.keep);
    if (k === undefined) continue;
    let applied = false;
    for (const i of m.drop.map(take)) { if (i === undefined || !removable(i)) continue; applied = true; drop.add(i); archive.push(`- ${today} merged into ${JSON.stringify(lines[k].trim())}: ${lines[i].trim()}`); }
    if (applied) mergedN++;
  }
  for (const r of ops.retire) {
    const i = take(r.ref);
    if (i === undefined || !removable(i)) continue;
    drop.add(i); retiredN++;
    archive.push(`- ${today} retired${r.why ? ` (${r.why.replace(/\s+/g, " ").trim()})` : ""}: ${lines[i].trim()}`);
  }
  const after = lines.filter((_, i) => !drop.has(i)).join("\n");
  if (!drop.size) return null; // 다 건너뜀 — 할 것 없음
  return { after, archive, merged: mergedN, retired: retiredN };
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
