// Crew 실행 엔진(#1100, 에픽 #1097) — 카드 하나를 담당 역할 에이전트로 실행. 서버 전용(Next 서버 프로세스 싱글톤).
// 흐름: 카드 → 실행 중 · worktree 준비 → SNA 세션(agent.start, cwd=worktree, 역할 지시문 + Crew 규약) → 이벤트로 실시간 상태
//       → complete = 리뷰 칸(세션 종료해 자리 반납) / error = 막힘 / 권한 요청 = 나 필요(사람 클릭으로만 승인).
// 상태는 SNA 세션 이벤트(기록)로 판정 — 화면 긁기 안 함(#979 교훈). 기록 = ~/.nunopi/crew/<sha>/runs.json.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { homedir } from "node:os";
import { getSnaClient } from "@mustard/core/sna";
import { applyOp, patchTask, readBoard } from "./crewStore";
import { childProgress, decideGate, isApproval, next, parseHandoff, pickListener, pipelineOf, waitingOn, type Handoff } from "./crewFlow";
import { getRole, listRoles } from "./crewRoleStore";
import { crewProtocol, type CrewRole } from "./crewRoleDefaults";
import { ensureWorktree, worktreeFor } from "./crewWorktree";
import { killSetup, markSetupDone, readConfig, runSetup, trustScript } from "./worktreeBootstrap";
import { decide, fromAgentRequest } from "./crewPolicy";
import { readPerms } from "./crewPermStore";
import { narrationLocale } from "@/lib/narrationConfig";
import { defaultSnaModel } from "@mustard/nunopi/server";
import { translate } from "@mustard/core/messages";
import { dmRole, pickModerator, roomMembers } from "./crewRooms";
import { addGuideline, appendMsg, findMsg, parseMentions, readGuidelines, readMsgs, type CrewMsg } from "./crewChat";
import { snaClaudeProvider, snaCodexProvider, snaOpenCodeProvider } from "@mustard/nunopi/server";
import { callsEveryone, courtSeats, juryVote, pickParticipants, planFromWrapUp, readAnswer, readJson, withIdleTimeout } from "./crewMeeting";
import { isFailedNote } from "@/lib/failText";
import { freshIds, hasTriggers, readTriggers, scheduleDue, writeTriggers, type CrewTrigger } from "./crewTriggers";
import { emitNarration } from "@/lib/mcpActivity";
import { openDraftPr } from "@/lib/repo/draftPr";
import { appendItems } from "@/lib/catchupStore";
import { readTrackerAssigned, requestTrackerSync } from "@/lib/trackerSync";
import { formatGithubHandoff } from "@/lib/githubHandoff";
import { checkAgent, recheck } from "./agentDetect";
import type { CrewStatus, CrewTask } from "./crewTypes";

export type RunState = "starting" | "running" | "needs-permission" | "done" | "failed" | "stopped";
export interface CrewRun {
  id: string; root: string; taskId: string; role: string; stage?: number; provider: string; model?: string;
  sessionId?: string; worktree: string; branch: string; base: string;
  state: RunState; startedAt: number; endedAt?: number;
  lastActivity?: string; toolCount: number; tokens?: { input: number; output: number }; costUsd?: number;
  summary?: string; error?: string; permission?: { request: Record<string, unknown>; at: number };
  prepAt?: number; // #1176 setup 끝난 때(준비 단계 감시를 여기서부터)
  runningAt?: number; // #1162 SNA에 시작을 맡긴 때(준비 시간은 '안 뜸' 10분에 안 셈)
  lastEventAt?: number; // #1162 에이전트에게서 마지막으로 신호(이벤트·권한 요청)가 온 때 — 멈춤 감시
}

export const MAX_CONCURRENT = 3; // 동시 실행 상한(에픽 결정 기본값). SNA 세션 상한은 Electron에서 8로.
const ACTIVE: RunState[] = ["starting", "running", "needs-permission"];
const LANG: Record<string, string> = { ko: "Korean", ja: "Japanese", en: "English" };
// 금지 — 규약에도 적지만 도구 차단으로 한 번 더(push·머지·브랜치 삭제·강제 리셋)
const DISALLOWED = ["Bash(git push:*)", "Bash(git merge:*)", "Bash(git branch -D:*)", "Bash(git branch -d:*)", "Bash(git reset --hard:*)", "Bash(git worktree remove:*)"];

const normPath = (p: string) => p.replace(/\/+$/, "");
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);
const baseDir = () => process.env.MUSTARD_CREW_DIR || join(homedir(), ".nunopi", "crew");
const runsFile = (root: string) => join(baseDir(), sha(normPath(root)), "runs.json");

// ── 저장(레포별 최근 200개) ─────────────────────────────────────────────
function readRuns(root: string): CrewRun[] {
  try { const j = JSON.parse(readFileSync(runsFile(root), "utf8")); return Array.isArray(j) ? j : []; } catch { return []; }
}
function writeRuns(root: string, runs: CrewRun[]) {
  const f = runsFile(root);
  mkdirSync(join(f, ".."), { recursive: true });
  writeFileSync(`${f}.tmp`, JSON.stringify(runs.slice(-200), null, 1));
  renameSync(`${f}.tmp`, f);
}

// ── 프로세스 싱글톤 상태 ──────────────────────────────────────────────
type Pending = { resolve: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> };
type G = { trigTick?: number; trigBusy?: boolean; roots: Set<string>; origin: string; ticker?: ReturnType<typeof setInterval>; starting: Set<string>; runs: Map<string, CrewRun>; bySession: Map<string, string>; wired: boolean; reconciled: Set<string>; flush: Map<string, ReturnType<typeof setTimeout>>; tokens: Map<string, string>; pending: Map<string, Pending>; answering: Set<string>; delegated?: Map<string, { until: number; kind: string; stage: number; text: string }>; answerNext?: Map<string, { human: CrewMsg; roleId: string; taskId?: string; everyone?: boolean; mentioned?: string[]; routed?: boolean }[]>; roomOf?: Map<string, string>; speakRoom?: Map<string, string> };
const g = ((globalThis as unknown as { __mustardCrew?: G }).__mustardCrew ??= { roots: new Set(), origin: "", starting: new Set(), runs: new Map(), bySession: new Map(), wired: false, reconciled: new Set(), flush: new Map(), tokens: new Map(), pending: new Map(), answering: new Set() } as G);

// ── Claude 권한 훅 ───────────────────────────────────────────────────
// SNA가 자동으로 넣는 PreToolUse 훅은 인증 없이 SNA에 물어 전부 거부됨(+ 읽기마다 사람에게 물음) → Claude 역할은
// bypassPermissions(SNA 훅 안 넣음) + Mustard 훅: 도구마다 Mustard 서버(/api/crew/permission)에 묻고 crewPolicy가 결정.
// 훅 파일은 실행 때 ~/.nunopi/crew/claude-hook.cjs에 씀(패키지 경로에 안 기댐). 실패하면 거부(안전 쪽).
export const HOOK_SRC = `// Mustard Crew PreToolUse 훅(#1100) — 자동 생성. 도구 실행 전에 Mustard에 물어 allow/deny.
const arg = (k) => (process.argv.find((a) => a.startsWith("--" + k + "=")) || "").slice(k.length + 3);
let raw = ""; process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", async () => {
  const out = (d, why, upd) => { console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: d, ...(why ? { permissionDecisionReason: why } : {}), ...(d === "allow" && upd && typeof upd === "object" ? { updatedInput: upd } : {}) } })); process.exit(0); };
  try {
    const input = raw.trim() ? JSON.parse(raw) : {};
    const r = await fetch(arg("url") + "/api/crew/permission", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ run: arg("run"), token: arg("token"), tool_name: input.tool_name, tool_input: input.tool_input }), signal: AbortSignal.timeout(900000) });
    const j = await r.json();
    out(j.decision === "allow" ? "allow" : "deny", j.decision === "allow" ? "" : (j.reason || "Denied by Mustard Crew policy or the user"), j.updatedInput); // updatedInput = 채팅 질문 답(#1469)
  } catch (e) { out("deny", "Mustard unreachable: " + (e && e.message)); }
});
`;
const hookPath = () => join(baseDir(), "claude-hook.cjs");
function writeHook() { mkdirSync(baseDir(), { recursive: true }); writeFileSync(hookPath(), HOOK_SRC); }

// 훅 요청 처리 — 정책이 allow/deny면 바로, ask면 카드 '나 필요'로 옮기고 사람 클릭(최대 10분, 넘으면 거부)을 기다림.
export async function hookDecision(runId: string, token: string, tool: string, input: Record<string, unknown>): Promise<{ decision: "allow" | "deny"; reason?: string }> {
  const run = g.runs.get(runId);
  if (!run || g.tokens.get(runId) !== token || !ACTIVE.includes(run.state)) return { decision: "deny", reason: "unknown or finished run" };
  run.lastEventAt = Date.now();
  const d = decide(tool, input ?? {}, run.worktree, readPerms()); // #1279 유저가 허용한 항목은 자동;
  if (d === "allow") return { decision: "allow" };
  if (d === "deny") { run.lastActivity = `⛔ ${tool} blocked by policy`; persist(run); return { decision: "deny", reason: "Blocked by Mustard Crew policy (push/merge/destructive git are human-only)" }; }
  if (g.pending.has(runId)) return { decision: "deny", reason: "another permission is pending" };
  run.state = "needs-permission"; run.permission = { request: { tool_name: tool, tool_input: input }, at: Date.now() };
  moveCard(run.root, run.taskId, "needs-you");
  persist(run, true);
  say(run.root, { from: run.role, provider: run.provider, kind: "permission", taskId: run.taskId, mentions: ["you"], ...tx("crewchat.permission", { tool: `${tool}${input.command ? `: ${String(input.command).slice(0, 200)}` : ""}` }) });
  const ok = await new Promise<boolean>((res) => {
    const timer = setTimeout(() => { // 10분 무응답 = 거절, 카드는 다시 실행 중으로(보안 리뷰)
      g.pending.delete(runId);
      if (run.state === "needs-permission") { run.state = "running"; run.permission = undefined; run.lastEventAt = Date.now(); run.lastActivity = "permission timed out (denied)"; moveCard(run.root, run.taskId, "running"); persist(run, true); }
      res(false);
    }, 10 * 60_000);
    g.pending.set(runId, { resolve: (v) => { clearTimeout(timer); g.pending.delete(runId); res(v); }, timer });
  });
  return ok ? { decision: "allow" } : { decision: "deny", reason: "The user denied this action" };
}

// 앱이 재시작되면 이전 실행은 이어 받지 않음 → 진행 중이던 기록은 실패로 정리(살아 있는 세션은 끔)하고 카드는 막힘으로(첫 접근 때 한 번).
function reconcile(root: string) {
  if (g.reconciled.has(root)) return;
  g.reconciled.add(root);
  const runs = readRuns(root);
  let changed = false;
  for (const r of runs) {
    if (ACTIVE.includes(r.state) && !g.runs.has(r.id)) {
      // #1358 채팅 AI 서버(SNA)는 이제 앱을 닫아도 살아 있음 → 이 실행의 에이전트가 아무도 안 보는 채 계속 고치지 않게 끔(Crew는 이어 받기 없음 — 예전처럼 실패로 정리)
      if (r.sessionId) { const sid = r.sessionId; const kill = () => getSnaClient().then((c) => c.agent.kill(sid)); void kill().catch(() => new Promise((ok) => setTimeout(ok, 5000)).then(kill)).catch((e) => console.warn(`[crew] 이전 실행 세션을 못 끔(${sid}) — 에이전트가 계속 돌 수 있음:`, e)); } // 실패하면 한 번 더, 그래도 안 되면 기록(리뷰)
      r.state = "failed"; r.error = tr("crew.reason.interrupted"); r.endedAt = Date.now(); changed = true;
      block(root, r.taskId, r.stage ?? 0, tr("crew.reason.interrupted"));
    }
  }
  if (changed) writeRuns(root, runs);
}

function persist(run: CrewRun, now = false) {
  const save = () => {
    g.flush.delete(run.id);
    const runs = readRuns(run.root).filter((r) => r.id !== run.id);
    writeRuns(run.root, [...runs, run]);
  };
  const t = g.flush.get(run.id);
  if (t) clearTimeout(t);
  if (now) save(); else g.flush.set(run.id, setTimeout(save, 800)); // 스트리밍 중 잦은 쓰기 묶기
}

function moveCard(root: string, taskId: string, status: CrewStatus) {
  try {
    const b = readBoard(root);
    const t = b.tasks.find((x) => x.id === taskId);
    if (!t || t.status === status) return;
    applyOp(root, { op: "move", id: taskId, status, index: b.tasks.filter((x) => x.status === status).length });
  } catch { /* 카드가 지워졌으면 무시 */ }
}

// 모델을 비우면 SNA가 설정 기본(Claude 모델)을 넣어 Codex·Grok·Cursor가 즉시 실패(라이브 테스트) → 실행 AI별 기본 모델을 항상 명시.
const modelFor = (role: CrewRole): string =>
  role.model?.trim() || (role.provider === "grok" ? "grok-build" : role.provider === "cursor" ? "auto" : defaultSnaModel(role.provider as "claude-code" | "codex" | "opencode"));

const oneLine = (s: string, n = 140) => s.replace(/\s+/g, " ").trim().slice(-n);

// 막힘 — 이유를 관문에 남겨 보드에서 보이게(승인 = 그 단계부터 다시)
function block(root: string, taskId: string, stage: number, why: string) {
  try { patchTask(root, taskId, { gate: { kind: "blocked", stage, text: why }, status: "blocked" }); } catch { /* 카드 지워짐 */ }
}

// #1104 팀 채팅·캐치업 — 서버 문구는 앱 언어. 실패해도 실행엔 영향 없게 삼킴.
const tr = (key: string, vars?: Record<string, string | number>) => translate(narrationLocale(), key, vars);
const PROVIDER: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", grok: "Grok Build", cursor: "Cursor", opencode: "OpenCode" };
// #1171 감지 결과 → 사람이 읽을 이유. since(다시 감지 부탁한 때) 뒤 기록으로 확실하면(sure, agentDetect.ts) block, 아니면 '안 뜸'에 덧붙일 hint(문제 이유 또는 띄운 경로·버전).
function agentNote(provider: string, since = 0): { block?: string; hint?: string } {
  const c = checkAgent(provider, undefined, Date.now(), since);
  if (!c) return {};
  if (c.kind === "missing") { const why = tr("crew.reason.agentMissing", { agent: c.agent }); return c.sure ? { block: why } : { hint: why }; }
  if (c.kind === "broken") { const why = tr("crew.reason.agentBroken", { agent: c.agent, path: c.path, err: c.err }); return c.sure ? { block: why } : { hint: why }; }
  if (c.kind === "login") { const why = tr("crew.reason.agentLogin", { agent: c.agent }); return c.sure ? { block: why } : { hint: why }; }
  return { hint: tr("crew.reason.agentPath", { agent: c.agent, path: c.path, version: c.version }) };
}
function roleLabel(id: string): string {
  const r = getRole(id);
  return r && !r.builtin ? r.name : tr(`crew.role.${id}`);
}
// #1125 번역 문구 = text(서버 언어) + i18n 키(화면이 앱 언어로 다시 번역)
const tx = (key: string, vars?: Record<string, string | number>) => ({ text: tr(key, vars), i18n: { key, ...(vars ? { vars } : {}) } });
// #1392 글이 갈 방 — 직접 준 room → 답하는 사람 글의 방(1:1 방에서 온 글) → 카드의 방. 다 없으면 팀방.
function roomFor(root: string, m: Omit<CrewMsg, "id" | "ts">): { room?: string } {
  if (m.room !== undefined) return m.room ? { room: m.room } : {};
  const r = (m.replyTo && g.roomOf?.get(m.replyTo)) || (m.taskId && readBoard(root).tasks.find((t) => t.id === m.taskId)?.room);
  return r ? { room: r } : {};
}
function say(root: string, m: Omit<CrewMsg, "id" | "ts">) { try { appendMsg(root, { ...m, ...roomFor(root, m) }); } catch { /* 채팅 기록 실패는 무시 */ } }
// 캐치업 보고 — 실시간 해설 통로(SSE + 날짜별 저장)로 "역할(AI) · 카드: 한 말"
function report(run: CrewRun, title: string, text: string) {
  try {
    const ts = Date.now(), head = `${roleLabel(run.role)}(${PROVIDER[run.provider] ?? run.provider}) · ${title}`.slice(0, 120);
    const tool = `crew|${run.taskId}`; // #1135 어느 Crew 카드인지(캐치업 Crew 필터·카드 열기)
    const sent = emitNarration(run.root, head, text, ts, tool);
    if (sent) appendItems(run.root, [{ key: `narration|${ts}|${sent.target}`, kind: "narration", target: sent.target, tool, ts, expl: sent.note }]);
  } catch { /* 보고 실패는 무시 */ }
}

// #1102 역할 하나가 끝남 → .crew/handoff.json(없으면 마지막 메시지)으로 흐름 상태 기계 적용 → 카드 이동(다음 Ready는 tick이 시작).
function finish(run: CrewRun, forced?: Handoff) {
  try {
    const file = join(run.worktree, ".crew", "handoff.json");
    const raw = !forced && run.worktree && existsSync(file) ? readFileSync(file, "utf8") : null;
    const h = forced ?? parseHandoff(raw, run.summary);
    const task = readBoard(run.root).tasks.find((t) => t.id === run.taskId);
    if (!task) return;
    const r = next({ ...task, stage: run.stage ?? task.stage }, h, new Set(listRoles().map((x) => x.id)));
    patchTask(run.root, run.taskId, { ...r.patch, status: r.status });
    run.lastActivity = `→ ${r.status}${r.patch.gate ? ` (${r.patch.gate.kind})` : ""}`;
    // #1104 팀 채팅 — 역할이 한 말(+ 다음 역할 @멘션), 관문·막힘은 보드가 사람을 부름
    const nextRole = r.status === "ready" && r.patch.pipeline ? r.patch.pipeline[r.patch.stage ?? 0] : r.status === "ready" ? (task.pipeline ?? [])[(r.patch.stage ?? task.stage ?? 0)] : undefined;
    const base = { taskId: task.id, taskTitle: task.title };
    const said = (h.message || h.summary || run.summary || "").trim();
    const toPeer = h.status === "needs_input" && r.status === "ready"; // #1108 사람 대신 동료에게 물음
    if (toPeer && nextRole) say(run.root, { ...base, from: run.role, provider: run.provider, kind: "handoff", text: `@${nextRole} ${h.ask?.question ?? h.question ?? said}`, mentions: [nextRole] });
    else if (h.status === "needs_input") say(run.root, { ...base, from: run.role, provider: run.provider, kind: "question", text: h.question || said, mentions: ["you"] });
    else if (said) say(run.root, { ...base, from: run.role, provider: run.provider, kind: h.status === "done" || h.status === "changes_requested" ? "handoff" : "blocked", text: nextRole && !said.includes(`@${nextRole}`) ? `${said}\n@${nextRole}` : said, ...(nextRole ? { mentions: [nextRole] } : {}) });
    const gate = r.patch.gate;
    if (gate && gate.kind !== "question") say(run.root, { ...base, from: "board", kind: gate.kind === "blocked" ? "blocked" : "gate", mentions: ["you"],
      ...(gate.kind === "merge" ? tx("crewchat.gate.merge", { branch: run.branch }) : gate.kind === "blocked" ? tx("crewchat.gate.blocked", { why: gate.text ?? "" }) : tx(`crewchat.gate.${gate.kind}`)) });
    if (said) report(run, task.title, h.status === "needs_input" ? (h.question || said) : said);
  } catch (e) { block(run.root, run.taskId, run.stage ?? 0, tr("crew.reason.flowError", { err: String((e as Error)?.message ?? e) })); }
}

// #1102 오케스트레이터 tick — 알려진 레포의 Ready 카드를 동시 상한 안에서 자동 시작(Ready 칸 = 에이전트 대기열).
function ensureTicker() {
  if (g.ticker) return;
  g.ticker = setInterval(() => {
    if (!g.origin) return;
    // #1112 자동 계기 — 1분마다(30틱) 켜진 계기 확인 → 카드 Ready(아래 루프가 시작)
    g.trigTick = ((g.trigTick ?? 0) + 1) % 30;
    if (g.trigTick === 1 && !g.trigBusy) {
      g.trigBusy = true;
      void (async () => { for (const root of g.roots) if (hasTriggers(root)) await checkTriggers(root).catch(() => {}); })().finally(() => { g.trigBusy = false; });
    }
    watchStalls();
    for (const root of g.roots) {
      let ready: { id: string }[] = [];
      try {
        const tasks = readBoard(root).tasks;
        closeParents(root, tasks);
        ready = tasks.filter((t) => t.status === "ready" && !t.children?.length && !waitingOn(t, tasks).length).sort((a, b) => a.order - b.order); // #1114 의존이 안 끝난 하위는 기다림
      } catch { continue; }
      for (const t of ready) {
        const active = [...g.runs.values()].filter((r) => ACTIVE.includes(r.state)).length + g.starting.size;
        if (active >= MAX_CONCURRENT) return;
        const key = `${root}\n${t.id}`;
        if (g.starting.has(key) || activeFor(root, t.id)) continue;
        g.starting.add(key);
        void startRun(root, t.id, g.origin).catch(() => {}).finally(() => g.starting.delete(key));
      }
    }
  }, 2000);
}
// #1162 멈춘 실행 감시 — SNA에 시작을 맡겼는데 에이전트가 아예 안 뜨거나(10-23 실제: 대화 기록 없이 2시간 'started') 도중에 소식이 끊김.
// 시작 후 10분 동안 신호가 한 번도 없거나, 신호가 오다가 20분 끊기면 실패로 → 기존 흐름이 다시 시도(3번이면 막힘). 사람 답 기다리는 중(needs-permission)은 제외.
// 준비(worktree·세션 만들기)가 20분 넘게 안 끝나도 같은 처리. 20분 = Claude 도구 하나의 상한(Bash 최대 10분)보다 넉넉히 — 조용한 긴 도구는 안 죽임.
// '안 뜸' 10분 = 첫 턴에 도구·글자 없이 오래 생각하는 경우도 넉넉히(오판 3번이면 카드가 막힘, 리뷰).
const NEVER_STARTED_MS = 10 * 60_000, STALLED_MS = 20 * 60_000;
function watchStalls(now = Date.now()) {
  for (const run of g.runs.values()) {
    if (run.state !== "running" && run.state !== "starting") continue;
    const never = !run.lastEventAt && (run.state === "starting" ? now - (run.prepAt ?? run.startedAt) > STALLED_MS : now - (run.runningAt ?? run.startedAt) > NEVER_STARTED_MS);
    const stalled = !!run.lastEventAt && now - run.lastEventAt > STALLED_MS;
    if (!never && !stalled) continue;
    const wasStarting = run.state === "starting";
    if (wasStarting && run.worktree) killSetup(run.root, run.worktree); // #1176 setup 중이었으면 같이 끔
    if (wasStarting) g.starting.delete(`${run.root}\n${run.taskId}`); // 멈춘 startRun이 줄 자리·동시 상한을 계속 쥐지 않게(늦게 풀려도 startRun이 상태 보고 그만둠)
    run.state = "failed"; run.endedAt = now; run.error = tr(never ? "crew.reason.neverStarted" : "crew.reason.stalled");
    if (never) { const n = agentNote(run.provider); const why = n.block ?? n.hint; if (why) run.error = tr("crew.reason.neverStartedWhy", { why }); } // #1171 왜 안 떴는지(감지 이유, 아니면 띄운 경로) — 한 키로 저장해 언어 바꿔도 다시 번역됨
    persist(run, true);
    // 옛 에이전트를 확실히 끈 뒤에만 재시도 — 10초 안에 못 끄면 사람에게(같은 worktree에서 둘이 돌지 않게, 리뷰)
    const sid = run.sessionId;
    void (async () => {
      const killed = !sid || await Promise.race([getSnaClient().then((c) => c.agent.kill(sid)).then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), 10_000))]);
      if (activeFor(run.root, run.taskId)) { persist(run, true); return; } // 그 사이 사람이 새로 실행 — 카드는 새 실행 몫(리뷰)
      // 준비 중 멈춤은 재시도 안 함 — 걸린 agent.start가 나중에 풀려 새 실행과 겹칠 수 있음(리뷰)
      if (killed && !wasStarting) finish(run, { status: "failed", summary: run.error }); // 재시도(3번이면 막힘), 이유는 finish가 대화방에
      else {
        block(run.root, run.taskId, run.stage ?? 0, run.error!);
      }
      persist(run, true);
    })();
  }
}
export function registerRoot(root: string, origin?: string) {
  g.roots.add(root);
  if (origin) g.origin = safeOrigin(origin);
  ensureTicker();
}

// ── SNA 이벤트 배선(한 번) ───────────────────────────────────────────
async function wire() {
  if (g.wired) return;
  g.wired = true;
  const sna = await getSnaClient();
  sna.agent.onEvent(({ session, event, isHistory }) => {
    if (isHistory) return;
    const id = g.bySession.get(session); const run = id ? g.runs.get(id) : undefined;
    if (!run || !ACTIVE.includes(run.state)) return;
    run.lastEventAt = Date.now();
    const type = String(event.type ?? ""), msg = typeof event.message === "string" ? event.message : "";
    const data = (event.data ?? {}) as Record<string, unknown>;
    if (type === "tool_use") {
      if (!data.update) { run.toolCount++; run.lastActivity = `⚙ ${String(data.toolName ?? msg)}`; }
    } else if (type === "assistant" && msg.trim()) {
      run.lastActivity = oneLine(msg); run.summary = msg.slice(0, 4000);
    } else if (type === "complete") {
      run.state = "done"; run.endedAt = Date.now();
      if (msg && msg !== "Done") run.summary = msg.slice(0, 4000);
      const inp = Number(data.inputTokens ?? 0), out = Number(data.outputTokens ?? 0);
      run.tokens = { input: (run.tokens?.input ?? 0) + inp, output: (run.tokens?.output ?? 0) + out };
      if (typeof data.costUsd === "number") run.costUsd = data.costUsd;
      finish(run); // #1102 봉투 → 다음 역할·관문·Review
      persist(run, true);
      void sna.agent.kill(session).catch(() => {}); // 세션 자리 반납(대화 기록은 SNA DB에 남음 — 넘겨받기·이어 하기는 에픽 4번)
      return;
    } else if (type === "error") {
      // SNA 오류 이벤트는 message가 비는 경우가 있음(Codex 인증 오류 등) → data 안의 실제 이유를 꺼냄(#1108 라이브 테스트)
      const errObj = (data.error ?? {}) as Record<string, unknown>;
      const why = msg || String(errObj.message ?? data.message ?? "") || (Object.keys(data).length ? JSON.stringify(data) : "") || "agent error";
      run.state = "failed"; run.endedAt = Date.now(); run.error = oneLine(why, 400);
      // 로그인·인증 문제는 다시 해도 똑같이 실패 → 재시도 없이 바로 막힘(이유를 보여 줌)
      if (/unauthori[sz]ed|sign in again|log ?in|refresh token|not logged|authenticat/i.test(why)) block(run.root, run.taskId, run.stage ?? 0, `${PROVIDER[run.provider] ?? run.provider} login needed: ${run.error}`);
      else finish(run, { status: "failed", summary: run.error }); // 재시도(3번이면 막힘)
      persist(run, true);
      return;
    } else if (type === "interrupted") {
      run.lastActivity = "interrupted";
    }
    persist(run);
  });
  // #1137 Codex·OpenCode(SNA 승인 흐름)도 Claude 훅과 같은 정책 — 허락·차단은 바로 답하고, 묻기만 사람에게(대화방에도 알림).
  sna.agent.onPermissionRequest(({ session, request, createdAt }) => {
    const id = g.bySession.get(session); const run = id ? g.runs.get(id) : undefined;
    if (!run) return;
    run.lastEventAt = Date.now();
    if (!ACTIVE.includes(run.state)) { void sna.agent.respondPermission(session, false).catch(() => {}); return; } // 끝난 실행 — 거절(매달려 있지 않게)
    // 사람 답을 기다리는 요청이 이미 있음 — SNA 응답엔 요청 id가 없어, 지금 자동으로 답하면 사람이 볼 그 요청에 답이 가버림(리뷰). 사람 답이 먼저.
    if (run.state === "needs-permission") return;
    const req = (request ?? {}) as Record<string, unknown>;
    const { tool, input } = fromAgentRequest(req);
    const d = decide(tool, input, run.worktree, readPerms()); // #1279 유저가 허용한 항목은 자동;
    if (d !== "ask") {
      run.lastActivity = d === "allow" ? `⚙ ${tool}` : `⛔ ${tool} blocked by policy`;
      persist(run);
      void sna.agent.respondPermission(session, d === "allow").catch(() => {});
      return;
    }
    run.state = "needs-permission"; run.permission = { request, at: createdAt || Date.now() };
    moveCard(run.root, run.taskId, "needs-you");
    persist(run, true);
    const cmd = typeof input.command === "string" ? input.command : "";
    say(run.root, { from: run.role, provider: run.provider, kind: "permission", taskId: run.taskId, mentions: ["you"], ...tx("crewchat.permission", { tool: `${tool}${cmd ? `: ${cmd.slice(0, 200)}` : ""}` }) });
  });
  await sna.agent.subscribePermissions().catch(() => {});
}

// 실행 지침에 붙일 최근 팀 대화(사람·역할 말만) — 크루끼리 서로 한 말을 보고 일하게(유저)
const recentChat = (root: string, skip?: string, card?: string, room = "") => readMsgs(root, 0, 400, false, room).filter((m) => m.id !== skip && (!card || m.taskId !== card) && ["human", "answer", "meeting", "handoff", "question", "decision"].includes(m.kind)).slice(-12)
  .map((m) => `- ${m.from}${m.taskTitle ? ` [${clip(m.taskTitle, 40)}]` : ""}: ${clip(m.text, 300)}`);
function buildPrompt(title: string, body: string, role: CrewRole, pipeline: string[], stage: number, note?: string, consult?: { from: string; question: string }, chat: string[] = []): string {
  // #1108 답하기 모드 — 동료 질문에 답만(코드 수정 금지), 답은 봉투 message에
  if (consult) return [
    `# Board card: ${title}`,
    body.trim() ? `\n${body.trim()}` : "",
    `\nYour teammate "${consult.from}" is asking you (as "${role.id}"):`,
    `> ${consult.question}`,
    `\nAnswer ONLY. Read the code and .crew/ files as needed, but do NOT modify any code or commit. Put your answer (concise, concrete) in .crew/handoff.json "message" with status "done" — it goes straight back to "${consult.from}" in the team chat.`,
  ].join("\n");
  return [
    `# Board card: ${title}`,
    body.trim() ? `\n${body.trim()}` : "",
    `\nPipeline: ${pipeline.map((r, i) => (i === stage ? `**${r}**` : r)).join(" → ")} (step ${stage + 1}/${pipeline.length}).`,
    `You are acting as role "${role.id}". Read earlier roles' files in .crew/ first, then do your role's part for this card now.`,
    note ? `\n## Message for you (from the human or a teammate — follow this)\n${note}` : "",
    chat.length ? `\n## Recent team chat (context — what the human and teammates said; @-mention a teammate in your handoff message to reply)\n${chat.join("\n")}` : "",
  ].join("\n");
}

// ── 공개 API ─────────────────────────────────────────────────────────
export function listRuns(root: string, origin?: string, peek = false): CrewRun[] {
  if (!peek) { registerRoot(root, origin); reconcile(root); } // peek = 쓰기 없음(정리는 다음 일반 조회 때)
  const disk = readRuns(root);
  const mem = [...g.runs.values()].filter((r) => r.root === root);
  const byId = new Map(disk.map((r) => [r.id, r]));
  for (const r of mem) byId.set(r.id, r); // 진행 중은 메모리가 최신
  return [...byId.values()].sort((a, b) => a.startedAt - b.startedAt);
}

// 훅이 다시 부를 주소 — 훅 실행 명령줄에 들어가므로 로컬 http 주소 형식만(명령 주입 방지, 보안 리뷰)
const safeOrigin = (o: string) => (/^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.test(o) ? o : `http://127.0.0.1:${Number(process.env.PORT) || 59720}`);

export async function startRun(root: string, taskId: string, origin: string): Promise<CrewRun> {
  origin = safeOrigin(origin);
  registerRoot(root, origin);
  reconcile(root);
  const task = readBoard(root).tasks.find((t) => t.id === taskId);
  if (!task) throw new Error("task not found");
  if (task.gate && task.gate.kind !== "blocked") throw new Error("gate pending");
  const board0 = readBoard(root).tasks;
  if (waitingOn(task, board0).length) throw new Error("waiting on dependencies"); // #1114
  if (task.children?.length) throw new Error("has subtasks"); // 부모는 하위가 일함 // 관문은 관문 창(사람 결정)으로만 — 실행 버튼으로 건너뛰기 금지(리뷰). 막힘은 다시 실행 허용
  const active = [...g.runs.values()].filter((r) => ACTIVE.includes(r.state));
  if (active.some((r) => r.root === root && r.taskId === taskId)) throw new Error("already running");
  if (active.length >= MAX_CONCURRENT) throw new Error(`concurrency limit (${MAX_CONCURRENT})`);
  const pipeline = pipelineOf(task);
  const stage = Math.min(task.stage ?? 0, pipeline.length - 1);
  const role = getRole(pipeline[stage]) ?? getRole("scope-planner")!; // 지워진 커스텀 역할 등 = 범위 기획자
  const note = task.note;
  patchTask(root, taskId, { pipeline, stage, note: undefined, gate: undefined, status: "running" }); // 사람 말은 이번 실행에 한 번만

  const run: CrewRun = { id: randomUUID(), root, taskId, role: role.id, stage, provider: role.provider, model: modelFor(role), worktree: "", branch: "", base: "", state: "starting", startedAt: Date.now(), toolCount: 0, lastActivity: "preparing worktree" };
  g.runs.set(run.id, run);
  persist(run, true);
  try {
    // #1171 실행 파일·로그인 문제가 보이면 main에 바로 다시 감지를 부탁하고 그 새 결과로 확실할 때만 worktree도 안 만들고 막힘(재시도 안 함 — 사람이 고쳐야)
    const seen = checkAgent(role.provider);
    if (seen && seen.kind !== "ok") {
      const since = await recheck();
      const pre = since ? agentNote(role.provider, since).block : undefined;
      if (pre) throw new Error(pre);
      if (run.state !== "starting") return run; // 기다리는 동안 Stop — worktree 안 만듦(리뷰)
    }
    const dep = board0.find((x) => x.id === task.dependsOn?.[task.dependsOn.length - 1]); // 한계: 의존 여럿이면 마지막 것 브랜치에서 시작(나머지는 그 안에 없을 수 있음), 필요하면 머지 단계 추가
    const wt = await ensureWorktree(root, taskId, task.title, dep ? worktreeFor(root, dep.id, dep.title).branch : undefined);
    Object.assign(run, { worktree: wt.dir, branch: wt.branch, base: wt.base });
    rmSync(join(wt.dir, ".crew", "handoff.json"), { force: true }); // 앞 역할 봉투를 이번 결과로 착각하지 않게
    await wire();
    const sna = await getSnaClient();
    // #1162 이 카드의 직전 실행 세션을 먼저 끔 — 감시·Stop이 못 끈 것, 앱 재시작으로 놓친 것까지(SNA는 앱보다 오래 삶).
    // 이미 끝난 세션이면 no_session. 끄기 실패면 시작 안 함(아래 catch → 사람에게) — 같은 worktree에 둘이 돌지 않게.
    // 나보다 먼저 시작한 실행만 — 감시가 포기한 늦은 startRun이 새 실행을 끄지 않게(리뷰). 끄기는 10초까지.
    if (run.state !== "starting") return run;
    const prev = [...g.runs.values(), ...readRuns(root)].filter((r) => r.taskId === taskId && r.id !== run.id && r.startedAt < run.startedAt && r.sessionId).sort((a, b) => b.startedAt - a.startedAt)[0];
    if (prev?.sessionId) await Promise.race([sna.agent.kill(prev.sessionId), new Promise((_, rej) => setTimeout(() => rej(new Error("previous agent did not stop")), 10_000))]);
    // setup도 옛 에이전트를 끈 뒤에(같은 worktree에 둘이 돌지 않게, 리뷰)
    // #1176 레포 setup 스크립트 — 이 worktree에서 지금 내용으로 아직 안 했으면 에이전트보다 먼저(완료 표시는 worktree 밖). 승인 전이면 사람에게, 실패면 막힘(다시 실행 = 다시 setup).
    {
      if (run.state !== "starting") return run; // 옛 세션 끄는 동안 Stop·감시가 끝냈으면 setup 시작 안 함(리뷰)
      run.lastActivity = "setup"; run.lastEventAt = Date.now(); persist(run, true); // 감시 시계를 setup 시작부터(setup 15분 < 감시 20분, 리뷰)
      const out = await runSetup(root, wt.dir);
      run.lastEventAt = undefined; run.prepAt = Date.now(); // 에이전트의 '안 뜸' 감시는 따로, 준비 단계 감시는 setup 끝부터 다시(리뷰)
      if (run.state !== "starting") return run; // 감시가 포기함
      if (out.status === "too-long") throw new Error(tr("crew.reason.setupTooLong"));
      if (out.status === "untrusted") {
        run.state = "stopped"; run.endedAt = Date.now(); run.lastActivity = "setup approval needed";
        patchTask(root, taskId, { gate: { kind: "setup", stage, text: out.script.slice(0, 4000) }, status: "needs-you" });
        say(root, { from: "board", kind: "gate", taskId, taskTitle: task.title, mentions: ["you"], ...tx("crewchat.gate.setup") });
        persist(run, true);
        return run;
      }
      if (out.status === "failed") throw new Error(tr("crew.reason.setupFailed", { tail: out.result.timedOut ? "timeout" : out.result.tail.slice(-400) }));
    }
    const { sessionId } = await sna.sessions.create({ label: `crew:${task.title.slice(0, 60)}`, cwd: wt.dir, meta: { crew: true, root, taskId, runId: run.id, role: role.id } });
    run.sessionId = sessionId;
    g.bySession.set(sessionId, run.id);
    if (run.state !== "starting") { void sna.agent.kill(sessionId).catch(() => {}); return run; } // #1162 준비 중에 감시가 실패 처리 — 시작하지 않음
    persist(run, true); // 세션 번호를 바로 기록 — agent.start 도중 앱이 꺼져도 다음 시작이 이 세션을 끔(리뷰)
    // 한계: agent.start가 20분 넘게 걸렸다가 사람이 다시 실행한 뒤에야 풀리면, 아래 상태 확인이 끌 때까지 잠깐 둘이 겹칠 수 있음 — 실제로 보이면 옛 startRun을 기다렸다 시작
    await sna.agent.subscribe(sessionId);
    const isClaude = role.provider === "claude-code";
    const token = randomUUID();
    g.tokens.set(run.id, token);
    if (isClaude) writeHook();
    await sna.agent.start(sessionId, {
      provider: role.provider, model: modelFor(role), cwd: wt.dir,
      appendSystemPrompt: `${role.instructions}\n\n${crewProtocol(LANG[narrationLocale()] ?? "Korean", readGuidelines(root))}`, // 팀 지침(대화방에서 사람이 준 것)
      prompt: buildPrompt(task.title, task.body, role, pipeline, stage, note, task.consult?.stage === stage ? task.consult : undefined, recentChat(root, undefined, undefined, task.room ?? "")),
      // Claude: SNA 훅 대신 Mustard 훅(정책 자동 허락·차단, 나머지만 사람에게). Codex·OpenCode: SNA 기본 승인 흐름(onPermissionRequest).
      permissionMode: isClaude ? "bypassPermissions" : "acceptEdits",
      // Codex: SNA 기본은 작업 폴더마다 .sna/codex-home에 로그인 정보를 복사 → 리프레시 토큰은 한 번 쓰면 무효라 복사본끼리 서로 깨뜨림
      // (라이브 테스트: "refresh token was already used", 사용자 CLI 로그인까지 깨질 위험) → 사용자 원래 CODEX_HOME 하나를 공유(#1108).
      ...(role.provider === "codex" ? { configDir: process.env.CODEX_HOME?.trim() || join(homedir(), ".codex") } : {}),
      ...(isClaude ? { providerOptions: { settings: { hooks: { PreToolUse: [{ matcher: ".*", hooks: [{ type: "command", command: `node "${hookPath()}" --url=${origin} --run=${run.id} --token=${token}`, timeout: 900 }] }] } } } } : {}),
      disallowedTools: DISALLOWED,
      meta: { crew: true, runId: run.id },
    });
    if (run.state !== "starting") { void sna.agent.kill(sessionId).catch(() => {}); return run; } // #1162 준비가 너무 길어 감시가 이미 실패 처리 — 늦게 뜬 에이전트는 끔
    run.state = "running"; run.lastActivity = "started"; run.runningAt = Date.now();
    requestTrackerSync("start", task.issue); // #1172 이슈 연결 카드 → 트래커 "진행 중"(설정 켜진 때, main이 처리)
    persist(run, true);
    say(root, { from: role.id, provider: role.provider, kind: "start", taskId, taskTitle: task.title, ...tx(note ? "crewchat.restart" : "crewchat.start", { card: task.title }) });
  } catch (e) {
    if (run.state !== "starting") { if (run.sessionId) void getSnaClient().then((c) => c.agent.kill(run.sessionId!)).catch(() => {}); return run; } // #1162 감시가 이미 실패 처리(재시도 중) — 만든 세션은 정리
    run.state = "failed"; run.endedAt = Date.now(); run.error = oneLine(String((e as Error)?.message ?? e), 400);
    block(root, taskId, stage, run.error); // 시작 자체 실패(worktree·SNA)는 재시도 안 함 — 사람이 확인
    persist(run, true);
  }
  return run;
}

const activeFor = (root: string, taskId: string) => [...g.runs.values()].find((r) => r.root === root && r.taskId === taskId && ACTIVE.includes(r.state));

export async function stopRun(root: string, taskId: string): Promise<CrewRun> {
  const run = activeFor(root, taskId);
  if (!run) throw new Error("not running");
  run.state = "stopped"; run.endedAt = Date.now(); run.error = tr("crew.reason.stopped"); run.permission = undefined;
  g.pending.get(run.id)?.resolve(false); // 기다리던 훅은 거부로 풀기
  if (run.sessionId) await (await getSnaClient()).agent.kill(run.sessionId).catch(() => {});
  if (run.worktree) killSetup(root, run.worktree); // #1176 setup 단계면 setup도 끔(세션이 아직 없음)
  block(root, taskId, run.stage ?? 0, tr("crew.reason.stopped"));
  persist(run, true);
  return run;
}

// 권한 요청 응답 — 화면 버튼(사람 클릭)에서만 옴. 에이전트가 전한 "승인됐다"는 받지 않음.
export async function respondPermission(root: string, taskId: string, approved: boolean): Promise<CrewRun> {
  const run = activeFor(root, taskId);
  if (!run || run.state !== "needs-permission") throw new Error("no pending permission");
  const hook = g.pending.get(run.id);
  if (!hook && !run.sessionId) throw new Error("no pending permission");
  // #1137 상태를 먼저(동기) 바꿈 — 기다리는 동안 두 번째 클릭이 같은 세션에 또 답하지 않게(리뷰). SNA 실패면 되돌림.
  const prev = run.permission;
  run.state = "running"; run.permission = undefined; run.lastEventAt = Date.now(); // 사람 기다린 시간은 멈춤으로 안 셈(리뷰)
  if (hook) hook.resolve(approved); // Claude — Mustard 훅이 기다리는 중
  else {
    try { await (await getSnaClient()).agent.respondPermission(run.sessionId!, approved); } // Codex·OpenCode — SNA 승인
    catch (e) { run.state = "needs-permission"; run.permission = prev; throw e; }
  }
  run.lastActivity = approved ? "permission approved" : "permission denied";
  moveCard(root, taskId, "running");
  persist(run, true);
  return run;
}

// #1102 사람 결정(보드 클릭) — 관문 승인/반려, 질문 답. 결과가 Ready면 tick이 다음 역할을 시작.
export function decideCard(root: string, taskId: string, action: "approve" | "reject" | "answer", text = "") {
  if (activeFor(root, taskId)) throw new Error("running");
  const task = readBoard(root).tasks.find((t) => t.id === taskId);
  if (!task) throw new Error("task not found");
  // #1176 setup 승인 = 지금 worktree 스크립트가 보여 준 것과 **완전히** 같을 때만 신뢰(바뀌었으면 다시), 거절 = 이번 worktree는 setup 없이(표시는 worktree 밖)
  if (task.gate?.kind === "setup") {
    const dir = worktreeFor(root, task.id, task.title).dir;
    if (action === "approve") {
      const cur = readConfig(dir).setup;
      if (!cur || cur !== task.gate.text) throw new Error("setup script changed");
      trustScript(root, cur);
    } else if (action === "reject") {
      markSetupDone(root, dir, "skipped");
      text = text.trim() || "(setup skipped)";
    } else throw new Error("approve or skip"); // 답변으로 건너뛰기 금지(리뷰)
  }
  const r = decideGate(task, action, text);
  g.delegated?.delete(`${root}\n${taskId}`); // 결정됨 — 사람이든 에이전트든, 맡김은 끝(같은 단계에 새 관문이 와도 이어받지 않게, 리뷰)
  if (action === "approve" && task.gate?.kind === "spec" && task.split?.length) return splitCard(root, task); // #1114 쪼개기 승인
  const board = patchTask(root, taskId, { ...r.patch, status: r.status });
  say(root, { from: "human", kind: "decision", taskId, taskTitle: task.title,
    ...(action === "approve" ? tx(task.gate?.kind === "blocked" ? "crewchat.decision.retry" : "crewchat.decision.approve") : { text: text.trim() }),
    ...(task.gate && task.gate.kind !== "merge" ? { mentions: [(task.pipeline ?? [])[task.gate.stage] ?? ""].filter(Boolean) } : {}) });
  return board;
}

// 사람이 "에이전트에게 맡기기"를 누른 관문 — 그 카드의 지금 관문 하나만, 30분, 한 번. 터미널 에이전트(MCP crew_decide)는 이것만 결정 가능(#1161 비밀값 쿠키는 main만 — 크루·스크립트는 못 부름)
//  setup(레포 스크립트 신뢰)은 맡길 수 없음 — 보드에서만
export function delegateGate(root: string, taskId: string) {
  const t = readBoard(root).tasks.find((x) => x.id === taskId);
  if (!t?.gate || t.gate.kind === "setup") throw new Error("no gate to delegate");
  (g.delegated ??= new Map()).set(`${root}\n${taskId}`, { until: Date.now() + 30 * 60_000, kind: t.gate.kind, stage: t.gate.stage, text: t.gate.text ?? "" });
}
export const undelegateGate = (root: string, taskId: string) => { g.delegated?.delete(`${root}\n${taskId}`); }; // 붙여넣기 실패 — 맡김 취소(리뷰)
export function decideDelegated(root: string, taskId: string, action: "approve" | "reject" | "answer", text = "") {
  const k = `${root}\n${taskId}`, d = g.delegated?.get(k);
  const t = readBoard(root).tasks.find((x) => x.id === taskId);
  if (action === "answer" && !text.trim()) throw new Error("answer text required");
  if (!d || d.until < Date.now() || !t?.gate || t.gate.kind !== d.kind || t.gate.stage !== d.stage || (t.gate.text ?? "") !== d.text) throw new Error("not delegated — ask the user to press \"Let the agent decide\" on this card in Mustard");
  const board = decideCard(root, taskId, action, text); // 성공하면 decideCard가 맡김도 지움(한 번만) — 실패면 남아 다시 시도 가능
  say(root, { from: "board", kind: "decision", taskId, taskTitle: t.title, ...tx("crewchat.delegatedDecision") });
  return board;
}
// 대화방 짧은 답으로 승인할 수 있는 관문 — setup(스크립트 신뢰)은 보드에서만(리뷰). merge 승인 = 보드 버튼처럼 머지 없이 Done
const CHAT_APPROVE = new Set(["spec", "schema", "merge"]);
// #1104 사람이 팀 채팅에 쓴 말.
// - 카드 메시지에 답글: 질문 중이면 답 / spec·schema·merge 관문이면 반려(코멘트로 다시) / 막힘이면 다시 / 그 밖은 다음 실행 메모
// - 답글 아님 + @역할: 그 역할이 대화로 먼저 답하며 의도 판단 — 작업 요청일 때만 카드(Ready = 바로 시작), 지침·지적은 팀 지침으로, 질문은 답만
//   (앱 확인: 지적·공지까지 전부 카드가 돼 일을 시작함)
// #1392 방에서 온 사람 글 — 그 글에 다는 답(say replyTo)이 같은 방으로 가게 기억(메모리, 최근 500개)
function keepRoom(m: CrewMsg): CrewMsg {
  if (m.room) { const map = (g.roomOf ??= new Map()); map.set(m.id, m.room); if (map.size > 500) map.delete(map.keys().next().value!); }
  return m;
}
// #1392 room = 방 id. 1:1(dm-역할) = @ 없이도 그 역할만 받음(전원·회의 없음), 일 요청이면 그 역할 하나짜리 카드가 그 방에.
//  그룹방(g-…)은 다음 커밋에서 멤버 한정 — 지금은 팀방처럼(멤버만 @ 인식).
export function postHuman(root: string, text: string, replyTo?: string, handoff = false, room?: string): { msg: CrewMsg; taskId?: string; created?: boolean } {
  const body = text.trim().slice(0, 8000);
  if (!body) throw new Error("empty");
  registerRoot(root);
  const members = roomMembers(root, room, listRoles().map((r) => r.id));
  if (!members?.length) throw new Error("unknown room"); // 없는 방·멤버가 다 지워진 방(리뷰)
  const known = new Set(members);
  const dm = dmRole(room);
  const mentions = dm ? [dm] : parseMentions(body, known);
  const parent = replyTo ? findMsg(root, replyTo) : undefined;
  const found = parent?.taskId ? readBoard(root).tasks.find((t) => t.id === parent.taskId) : undefined;
  const task = found && (found.room ?? "") === (room ?? "") ? found : undefined; // 다른 방 카드에 답글로 손대지 못하게(리뷰)
  if (!task && !mentions.length) { // #1139 @ 없는 글 — 가장 최근 카드의 담당 역할(없으면 범위 기획자)이 받고, 누구에게 한 말인지 판단해 답함
    const tasks = readBoard(root).tasks.filter((t) => (t.room ?? "") === (room ?? "")); // #1392 이 방 카드만
    const waiting = tasks.filter((t) => CHAT_APPROVE.has(t.gate?.kind ?? "") && !activeFor(root, t.id));
    if (waiting.length === 1 && isApproval(body)) { // 사람을 기다리는 카드가 하나뿐 + 짧은 승인 말 = 그 카드 승인(답글 안 달아도, 유저) — 보드 버튼과 같은 처리
      const m = keepRoom(appendMsg(root, { from: "human", kind: "human", text: body, taskId: waiting[0].id, taskTitle: waiting[0].title, ...(room ? { room } : {}) }));
      decideCard(root, waiting[0].id, "approve");
      return { msg: m, taskId: waiting[0].id };
    }
    // 받는 역할 = 최근 카드 담당, 그 카드는 답의 참고로만 — 글·답에 카드를 붙이지 않고 카드 메모에도 안 넣음(예전: 상관없는 잡담에 카드 칩이 달리고 작업 메모에 섞임, 유저). 카드에 남길 말은 그 카드 메시지에 답글로
    const picked = pickListener(tasks, (id) => activeFor(root, id)?.role);
    const who = known.has(picked.role) ? picked : { role: roomModerator(members, picked.role) }; // 그룹방 — 멤버 아닌 역할이 받지 않게
    const m = keepRoom(appendMsg(root, { from: "human", kind: "human", text: body, ...(replyTo ? { replyTo } : {}), ...(room ? { room } : {}) }));
    void answerHuman(root, m, who.role, who.taskId, callsEveryone(body)); // @all = 모든 역할(일 요청이면 전원 회의)
    return { msg: m };
  }
  const msg = appendMsg(root, { from: "human", kind: "human", text: body, ...(mentions.length && !dm ? { mentions } : {}), ...(replyTo ? { replyTo } : {}), ...(task ? { taskId: task.id, taskTitle: task.title } : {}), ...(room ? { room } : {}) });
  keepRoom(msg);
  if (task) {
    if (activeFor(root, task.id)) { patchTask(root, task.id, { note: [task.note, body].filter(Boolean).join("\n\n") }); return { msg, taskId: task.id }; } // 실행 중 — 다음 실행에
    const g0 = task.gate;
    if (g0 && CHAT_APPROVE.has(g0.kind) && isApproval(body)) { decideCard(root, task.id, "approve"); return { msg, taskId: task.id }; } // ㅇㅇ·ㄱㄱ·승인 = 보드 승인 버튼과 같은 처리(쪼개기 포함, 리뷰)
    const retry = g0?.kind === "blocked" ? decideGate(task, "approve") : null; // 막힘 = 그 단계부터 다시(답글을 메모로)
    const r = g0?.kind === "question" ? decideGate(task, "answer", body)
      : retry ? { ...retry, patch: { ...retry.patch, note: body } }
      : g0 ? decideGate(task, "reject", body) // spec·schema·merge 관문에 답글 = 반려 코멘트
      : null;
    if (r) patchTask(root, task.id, { ...r.patch, status: r.status });
    else patchTask(root, task.id, { note: [task.note, body].filter(Boolean).join("\n\n") });
    return { msg, taskId: task.id };
  }
  if (mentions.length && handoff) { // 맡기기 버튼(GitHub 이슈·PR 등) — 의도 판단 없이 바로 카드(리뷰)
    const created = createFor(root, body, mentions, room);
    return { msg, taskId: created.id, created: true };
  }
  if (mentions.length) {
    // 불린 역할이 지금 실행 중인 카드만 — 답의 재료이자 메모(엉뚱한 옛 카드에 붙이지 않게, 리뷰)
    const role = mentions[0];
    const card = readBoard(root).tasks.find((t) => activeFor(root, t.id)?.role === role && (t.room ?? "") === (room ?? "")); // 그 방 카드만
    if (card) patchTask(root, card.id, { note: [card.note, body].filter(Boolean).join("\n\n") });
    void answerHuman(root, msg, role, card?.id, dm ? false : callsEveryone(body), mentions);
    return { msg, ...(card ? { taskId: card.id } : {}) };
  }
  return { msg };
}

// #1139 @ 없는 사람 글에 역할이 답함 — 에이전트 세션 없이 한 번 묻는 AI(실시간 해설과 같은 통로, 도구 없음 = 권한 안 생김).
// 재료 = 카드 상태·최근 대화·마지막 인계(카드 없으면 보드 요약). 카드 상태는 안 바꿈(관문 결정은 사람이 보드에서).
// 일 요청이면(또는 @all) 팀 회의 — 진행자(범위 기획자)가 참여 역할을 고르고, 차례로 발언, 마무리로 카드를 만들어 바로 실행(유저).
const ANALYZE: Record<string, typeof snaClaudeProvider> = { codex: snaCodexProvider, opencode: snaOpenCodeProvider };
const AGENT_ID: Record<string, string> = { codex: "codex-agent", opencode: "opencode-agent" };
const MODERATOR = "scope-planner";
const clip = (x: string | undefined, n: number) => (x ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// 실패 이유를 사람 말로(앱 확인: Codex 한 번 묻기는 SNA 복사본 로그인을 써서 "refresh token was already used"로 실패)
function failReason(e: unknown): string {
  const m = String((e as Error)?.message ?? e);
  // 이유는 서버 언어 글자로 넣음(화면이 언어를 바꿔도 이 괄호 안은 그대로 — 짧은 진단이라 둠)
  return /refresh token|unauthori[sz]ed|\bsign ?in\b|\blog ?in\b|authenticat/i.test(m) ? tr("crewchat.why.login")
    : /rate.?limit|usage limit|quota|429|too many/i.test(m) ? tr("crewchat.why.limit")
    : /timeout|timed out|abort/i.test(m) ? tr("crewchat.why.timeout")
    : clip(m, 120) || tr("crewchat.why.other");
}
// 역할에게 묻되, Claude가 아닌 AI가 실패하면 Claude로 한 번 더(대화방에 이유와 함께 알림). 그래도 실패면 throw(이유 담김).
// failed = 이번 글 처리에서 이미 실패한 AI — 다음 역할부턴 바로 Claude, 알림도 한 번만(리뷰: 같은 AI 역할 여럿이면 알림·헛호출 반복).
async function askOrFallback(root: string, role: CrewRole, prompt: string, replyTo: string, failed: Set<string>, room = ""): Promise<{ text: string; provider: string }> { // room = 알림이 갈 방(#1392)
  // #1162 시간 초과면 같은 AI에게 한 번 더(일시적으로 느린 것 — 대화방에 알림). 두 번째도 실패면 그대로 던짐.
  // 다시 묻기·Claude로 바꾸기 전부 한 마감(4분) 안에서 — 사람이 기다리는 최대 시간(리뷰: 따로 세면 최악 16분).
  const deadline = Date.now() + ASK_MAX_MS;
  const askRetry = async (r: CrewRole) => {
    try { return await ask(r, prompt, deadline); }
    catch (e) {
      if (!/timeout/i.test(String((e as Error)?.message ?? e)) || deadline - Date.now() < 30_000) throw e; // 남은 시간이 너무 짧으면 그만
      say(root, { from: "board", kind: "blocked", replyTo, room, ...tx("crewchat.retrying", { role: roleLabel(r.id) }) });
      return await ask(r, prompt, deadline);
    }
  };
  const viaClaude = async () => { try { return { text: await askRetry({ ...role, provider: "claude-code", model: "" }), provider: "claude-code" }; } catch (e2) { throw new Error(failReason(e2)); } };
  if (role.provider !== "claude-code" && failed.has(role.provider)) return viaClaude();
  try { return { text: await askRetry(role), provider: role.provider }; }
  catch (e) {
    const why = failReason(e);
    if (role.provider === "claude-code") throw new Error(why);
    failed.add(role.provider);
    say(root, { from: "board", kind: "blocked", replyTo, room, ...tx("crewchat.fallback", { role: roleLabel(role.id), ai: PROVIDER[role.provider] ?? role.provider, why }) });
    return viaClaude();
  }
}

// 역할 하나에게 한 번 묻기 — 역할의 AI·모델. #1162 사람이 기다리는 답이라 SNA 줄 맨 앞(priority), 타이머는 '무진행 90초 + 마감까지'
// (자리 잡은 뒤부터 셈, 스트림 글자·추론이 오면 다시 셈 — 조용히 멈춘 CLI는 그대로 끊김). 실패면 throw.
const ASK_MAX_MS = 240_000;
async function ask(role: CrewRole, prompt: string, deadline = Date.now() + ASK_MAX_MS): Promise<string> {
  if (deadline - Date.now() <= 0) throw new Error("timeout");
  const provider = ANALYZE[role.provider] ?? snaClaudeProvider;
  const pid = AGENT_ID[role.provider] ?? "claude-agent";
  const res = await withIdleTimeout((touch, signal) => provider.analyze({ locale: narrationLocale(), providerId: pid, mode: "crew", code: prompt, messages: [{ role: "user", content: prompt }],
    ...(role.model?.trim() && (role.provider === "claude-code" || ANALYZE[role.provider]) ? { providerSettings: { [pid]: { model: role.model.trim() } } } : {}) } as Parameters<typeof provider.analyze>[0], // 다른 AI(grok·cursor)는 Claude로 → 그 모델 id는 안 맞음
    { signal, onStart: touch, onProgress: touch, onThinking: touch, priority: true }), 90_000, deadline - Date.now());
  // chat 모드는 학습 카드 블록(```nunopi-cards …```)을 붙임 — 대화방 답엔 필요 없음, 어디 있든 전부 뺌(안 닫힌 건 끝까지)(앱 확인)
  const text = (res?.summary ?? "").replace(/```nunopi-cards[\s\S]*?(```|$)/g, "").trim();
  if (!text || isFailedNote(text)) throw new Error(text || "empty");
  return text;
}

function factsFor(root: string, human: CrewMsg, taskId?: string): string[] {
  const tasks = readBoard(root).tasks;
  const t = taskId ? tasks.find((x) => x.id === taskId) : undefined;
  if (!t) return ["This message is not tied to a card. Board:", ...tasks.filter((x) => (x.room ?? "") === (human.room ?? "")).slice(-20).map((x) => `- [${x.status}] ${clip(x.title, 120)}`)];
  const p = pipelineOf(t), run = activeFor(root, t.id);
  const last = [...readRuns(root)].reverse().find((r) => r.taskId === t.id);
  return [`Card: "${clip(t.title, 200)}" — column: ${t.status}${t.gate ? `, waiting for the human: ${t.gate.kind}${t.gate.text ? ` (${clip(t.gate.text, 300)})` : ""}` : ""}`,
    `Card body: ${clip(t.body, 1200) || "(none)"}`,
    `Pipeline: ${p.map((r, i) => (i === Math.min(t.stage ?? 0, p.length - 1) ? `[${r}]` : r)).join(" → ")}`,
    ...(run ? [`Now running: ${run.role} (${run.state}), last activity: ${clip(run.lastActivity, 200)}`] : []),
    ...(last?.summary ? [`Last summary from ${last.role}: ${clip(last.summary, 1200)}`] : []),
    `Recent team chat on this card:`, ...readMsgs(root, 0, 100_000).filter((m) => m.taskId === t.id && m.id !== human.id).slice(-12).map((m) => `- ${m.from} (${m.kind}): ${clip(m.text, 300)}`)];
}
const roomModerator = (scope: string[], prefer?: string) => pickModerator(scope, MODERATOR, prefer);
const teamList = (scope?: string[]) => listRoles().filter((r) => !scope || scope.includes(r.id)).map((r) => `- ${r.id} (${roleLabel(r.id)}): ${clip(r.instructions, 140)}`).join("\n");
const speaking = (root: string, roleId?: string) => { // 지금 말하는 역할 = '쓰는 중' 표시
  const a = (g.answering ??= new Set());
  for (const k of [...a]) if (k.startsWith(`${root}\n`)) a.delete(k);
  if (roleId) a.add(`${root}\n${roleId}`);
};

// 레포마다 한 번에 하나(리뷰: 글을 연달아 보내면 AI 호출이 줄줄이 — 다른 해설과 슬롯을 나눠 씀). 쓰는 중에 온 글은 가장 최근 것만 이어서.
// @역할 카드 — 첫 줄(멘션 뺀)이 제목, Ready = tick이 바로 시작
function createFor(root: string, text: string, roles: string[], room?: string) {
  const title = text.replace(/@[a-z0-9-]+/gi, "").split("\n").map((l) => l.trim()).find(Boolean)?.slice(0, 80) || text.slice(0, 80);
  const b = applyOp(root, { op: "create", title, body: text, status: "ready", role: roles[0], pipeline: roles, ...(room ? { room } : {}) });
  return b.tasks[b.tasks.length - 1];
}
// mentioned = @로 부른 역할들(답글 아님) — 그 역할들이 답하고, 작업 요청이면 회의 없이 그 역할들 카드.
async function answerHuman(root: string, human: CrewMsg, roleId: string, taskId?: string, everyone = false, mentioned: string[] = [], routed = false) { // routed = @ 없는 글을 받은 역할이 넘김(일이면 회의로)
  const queue = (g.answerNext ??= new Map());
  // 쓰는 중에 온 글은 차례대로(최대 10개) — 예전엔 가장 최근 것만 남아 앞 글이 답 없이 사라짐(앱 확인)
  if ([...(g.answering ?? [])].some((k) => k.startsWith(`${root}\n`))) {
    const prev = queue.get(root) ?? [];
    const list = [...prev, { human, roleId, taskId, everyone, mentioned, routed }];
    // 넘친 글(10개 초과)·두 번째 @all(전원 회의 = AI 호출 20번 가까이, 리뷰)은 조용히 버리지 않고 알림
    const drop = list.splice(0, Math.max(0, list.length - 10));
    if (everyone && prev.some((x: { everyone?: boolean }) => x.everyone)) drop.push(list.pop()!);
    for (const d of drop) say(root, { room: d.human.room ?? "", from: "board", kind: "blocked", replyTo: d.human.id, ...tx("crewchat.answerFailed", { role: roleLabel(d.roleId), why: tr("crewchat.why.other") }) }); // 넘친 글은 조용히 버리지 않고 알림(리뷰)
    queue.set(root, list); return;
  }
  // #1392 이 방에서 말할 수 있는 봇(팀방 = 전부, 그룹 = 멤버) — 받는 사람·회의·토론·카드 파이프라인 모두 이 안에서
  const scope = roomMembers(root, human.room, listRoles().map((r) => r.id)) ?? [];
  const MOD = roomModerator(scope, roleId);
  const first = getRole(everyone ? MOD : roleId) ?? getRole(MOD);
  (g.speakRoom ??= new Map()).set(root, human.room ?? ""); // '쓰는 중'을 그 방에만(리뷰)
  if (!first) { say(root, { room: human.room ?? "", from: "board", kind: "blocked", replyTo: human.id, ...tx("crewchat.answerFailed", { role: roleId, why: tr("crewchat.why.other") }) }); answerNextIn(root); return; } // 대기열은 계속(리뷰)
  let who = first, meeting = false, debating = false;
  const routing = !everyone && !mentioned.length; // 받는 사람 판단은 @ 없는 글만
  speaking(root, first.id);
  const failed = new Set<string>();
  const askR = (r: CrewRole, prompt: string) => askOrFallback(root, r, prompt, human.id, failed, human.room ?? "");
  try {
    // 질문한 말로 답함(일본어로 물으면 일본어) — 판단이 안 서면 앱 언어(유저)
    const lang = `the same language as the human's message (if unclear, ${LANG[narrationLocale()] ?? "English"})`;
    // 카드 밖 대화도 보게 — 예전엔 카드 대화만 넣어 바로 위 논의를 모르고 엉뚱한 카드 얘기를 함(유저)
    const chat = recentChat(root, human.id, taskId, human.room ?? ""); // 카드 대화는 factsFor가 이미 넣음(중복 X, 리뷰)
    const facts = [...factsFor(root, human, taskId), ...(chat.length ? ["", `Recent team chat (oldest first — the human's message usually continues it):`, ...chat] : [])];
    const t = taskId ? readBoard(root).tasks.find((x) => x.id === taskId) : undefined;
    // 칩은 @역할로 부른 글만(그 역할의 실행 중 카드) — @ 없는 글·@all은 카드를 참고로만(상관없는 잡담에 칩, 유저)
    const card = t && mentioned.length && !routed ? { taskId: t.id, taskTitle: t.title } : {};
    const request = clip(human.text, 2000);
    // ① 첫 답 + 질문/일 요청 판단
    const op = await askR(first, [`You are "${roleLabel(first.id)}" (${first.id}), an agent on a software team board in Mustard.`,
      everyone ? `The human wrote to the whole team (@all):` : dmRole(human.room) ? `The human wrote to you in your private 1:1 chat:` : mentioned.length && !routed ? `The human wrote to you directly (@${first.id}) in the team chat:` : `The human wrote in the team chat without @mentioning anyone:`, `> ${request}`, "",
      `Facts (use ONLY these; do not invent progress):`, ...facts, "",
      `Decide the intent:`,
      `- "work": the human asks the team to build, change, fix or plan something NEW that needs its own board card.`,
      dmRole(human.room) ? `- "instruction": a rule, correction or preference about how YOU should work (no new card). It is not saved yet — answer for this conversation only.`
        : `- "instruction": a guideline, rule, correction, complaint or notice about HOW the team should work (no new card). It is saved as a team guideline every later run follows.`, // #1392 1:1 방은 팀 지침에 안 넣음(봇 기억은 다음 이슈)
      `- "debate": the human EXPLICITLY asks the team to debate, argue it out or vote and reach a conclusion (no card). A plain "what do you think?" is "question". Add "format":"court" if it is a choice between two options (A or B), else "format":"council".`,
      `- "question": status, explanation, opinion.`,
      dmRole(human.room) ? `For "instruction", acknowledge it briefly and say how you will handle it in this conversation — do not promise to remember it later.` : `For "instruction", say concretely what you will do differently from now on — no long apology, no question back.`,
      `Reply as ${first.id} in 1-4 short sentences, in ${lang}. You cannot run tools here.${everyone ? " Other teammates will add their view after you." : ""}`,
      ...(routing || routed ? [`Do NOT bring up cards, approvals or merges unless the human asks about them.`] : [`Only if the message is about the board or a card's progress: if a card waits for the human (spec/schema/merge approval, a question), say what they need to decide — they can reply to that card's message in this chat (a short "ok" approves).`]),
      `If intent is "debate", your reply only opens it in one sentence — the debate runs right after.`,
      mentioned.length && !routed && !everyone ? `If intent is "work", a card for ${mentioned.join(" → ")} starts right after your reply (say so briefly).` : `If intent is "work", your reply opens a short team meeting about it (say so briefly).`,
      ...(routing ? ["", `Team:`, teamList(scope), "", `Who is the message for? "me" if it is about your card or role, a teammate's role id if it is clearly meant for that role, "all" ONLY if the human wants each teammate's own view (e.g. "what do the others think?", "everyone answer"). A request to sum up or pick the best is "me" — you answer it alone from the chat.`] : []),
      `Answer ONLY with JSON: {"intent":"question"|"work"|"instruction"|"debate","format"?:"council"|"court",${routing ? `"audience":"me"|"all"|"<role-id>",` : ""}"reply":"..."}`].join("\n"));
    const opener = readAnswer(op.text);
    if (dmRole(human.room) && opener.intent === "debate") opener.intent = "question"; // #1392 1:1 방은 혼자 — 토론(여러 역할)은 그룹·팀방에서
    // @ 없는 글 — 다른 역할에게 한 말이면 내 답은 버리고 그 역할이 답하게(대기열 맨 앞), 모두에게면 나머지도 이어서(유저: 회사처럼)
    const to = opener.audience;
    if (routing && to && to !== "me" && to !== "all" && to !== first.id && getRole(to) && scope.includes(to)) {
      const active = readBoard(root).tasks.find((x) => activeFor(root, x.id)?.role === to && (x.room ?? "") === (human.room ?? "")); // 이 방 카드만(리뷰)
      queue.set(root, [{ human, roleId: to, taskId: active?.id, mentioned: [to], routed: true }, ...(queue.get(root) ?? [])]);
      return;
    }
    if (routing && to === "all") everyone = true;
    say(root, { room: human.room ?? "", from: first.id, provider: op.provider, kind: opener.intent === "work" || opener.intent === "debate" ? "meeting" : "answer", text: opener.reply.slice(0, 2000), replyTo: human.id, ...card });
    const transcript = [`${first.id}: ${clip(opener.reply, 600)}`];
    if (opener.intent === "instruction" && !dmRole(human.room)) addGuideline(root, human.text.replace(/@[a-z0-9-]+/gi, "").trim()); // 이후 모든 실행에 붙음
    //  한계: 터미널 CLI 에이전트가 crew_chat(MCP)으로 준 지침도 저장됨 — 유저 요청(리드 에이전트가 지침 전달). 크루 자신은 crew_* 못 씀(작업 폴더에서 거부), 금지 규칙은 정책 훅이 강제
    if (opener.intent === "work" && mentioned.length && !everyone && !routed) { // @역할 작업 요청 — 회의 없이 그 역할(여럿이면 그 순서) 카드, Ready = 바로 시작
      createFor(root, human.text, mentioned, human.room);
      return;
    }
    if (opener.intent === "debate") { // #1318 토론 — 카드 없이 대화방에서 끝까지
      debating = true;
      const mod = getRole(MOD) ?? first;
      // 참여자: @all 전원(상한 8) / @ 여러 역할(상한 8) / 2명 미만이면 진행자가 채움(부른 역할은 유지, 최대 5)
      let members = everyone ? scope.filter((id) => id !== mod.id).slice(0, 8) : mentioned.filter((id) => id !== mod.id && getRole(id) && scope.includes(id)).slice(0, 8);
      if (!everyone && members.length < 2) {
        who = mod; speaking(root, mod.id);
        const kick = readJson((await askR(mod, [`You moderate a team debate on a software board. Topic from the human:`, `> ${request}`, "",
          `Team:`, teamList(scope), "", `Pick 2-5 roles whose views differ most usefully (not you). Answer ONLY with JSON: {"participants":["role-id",...]}`].join("\n"))).text);
        members = [...new Set([...members, ...pickParticipants(kick?.participants, new Set(scope), mod.id)])].slice(0, 5); // 부른 역할 유지(리뷰)
      }
      const log = [`${first.id}: ${clip(opener.reply, 300)}`];
      // 한 차례 — 실패한 역할은 건너뛰고 계속(회의와 같음). 성공하면 발언, 실패면 null
      const turn = async (id: string, task: string): Promise<string | null> => {
        const r = getRole(id); if (!r) return null;
        who = r; speaking(root, r.id);
        try {
          const { text, provider } = await askR(r, [`You are "${roleLabel(r.id)}" (${r.id}) in a team debate. Topic from the human:`, `> ${request}`, "",
            `Board facts:`, ...facts, "", `Debate so far:`, ...log, "", `${task} In ${lang}, plain text, no repeating others.`].join("\n"));
          say(root, { room: human.room ?? "", from: r.id, provider, kind: "meeting", text: text.slice(0, 1500), replyTo: human.id, ...card });
          log.push(`${r.id}: ${clip(text, 500)}`);
          return text;
        } catch (e) { say(root, { room: human.room ?? "", from: "board", kind: "blocked", replyTo: human.id, ...tx("crewchat.skipped", { role: roleLabel(r.id), why: String((e as Error)?.message ?? e) }) }); return null; }
      };
      const seats = opener.format === "court" ? courtSeats(members) : null;
      let closing: string;
      const council = `You moderate. Conclude in up to 6 short lines: the main points of contention, each role's final position in a few words, and the conclusion with its reason.`;
      if (seats) { // 재판식 — 양측 주장 → 서로 반박 → 배심 → 판결
        const a = await turn(seats.a, `You argue side A: the first option the human named (or "yes"). Make the strongest case in 2-3 sentences.`);
        const b = await turn(seats.b, `You argue side B: the second option the human named (or "no"). Make the strongest case in 2-3 sentences.`);
        if (a && b) {
          await turn(seats.a, `Rebut side B's argument (@${seats.b}) in 1-2 sentences.`);
          await turn(seats.b, `Rebut side A's argument (@${seats.a}) in 1-2 sentences.`);
          const votes = { A: 0, B: 0 };
          for (const j of seats.jurors) {
            const v = juryVote(await turn(j, `You are a juror. Side A = @${seats.a}'s position, side B = @${seats.b}'s position. Your first character must be the side you vote for ("A" or "B"), then why in 1-2 sentences.`));
            if (v) votes[v]++;
          }
          closing = `You are the judge.${votes.A + votes.B ? ` Juror votes: A ${votes.A}, B ${votes.B}.` : ""} Give the verdict in up to 5 short lines: which side wins (A: @${seats.a} / B: @${seats.b}), the decisive reasons, and what to watch out for.`;
        } else closing = council; // 한쪽 주장이 없으면 재판 대신 남은 발언으로 정리(리뷰)
      } else { // 회의식 — 각자 입장 → 반박·보완 → 진행자 결론
        for (const id of members) await turn(id, `State your position and main reason from your role in 2-3 sentences.`);
        for (const id of members) await turn(id, `Now rebut or refine: where you disagree with a named teammate (@role-id) or what they missed, in 1-3 sentences. Change your mind if convinced.`);
        closing = council;
      }
      who = mod; speaking(root, mod.id);
      const end = await askR(mod, [`Team debate. Topic from the human:`, `> ${request}`, "", `Debate:`, ...log, "", `${closing} In ${lang}, plain text.`].join("\n"));
      say(root, { room: human.room ?? "", from: mod.id, provider: end.provider, kind: "meeting", text: end.text.slice(0, 2000), replyTo: human.id, ...card });
      return;
    }
    meeting = opener.intent === "work";
    if (opener.intent !== "work") {
      const others = everyone ? listRoles().filter((x) => x.id !== first.id && scope.includes(x.id)) : mentioned.slice(1).map((id) => getRole(id)).filter((r): r is CrewRole => !!r);
      if (!others.length) return;
      // @all·여러 역할 — 나머지 역할이 차례로(앞 답을 보며) 한두 문장
      for (const r of others.slice(0, 8)) { // 역할을 늘려도 호출 상한(리뷰)
        who = r; speaking(root, r.id);
        const { text, provider } = await askR(r, [`You are "${roleLabel(r.id)}" (${r.id}) on a software team board. The human wrote to ${everyone ? "the whole team" : "you and teammates"}${opener.intent === "instruction" ? " (a guideline for how the team works — say concretely what you will do differently, no apology)" : ""}:`, `> ${request}`, "",
          `Facts:`, ...facts, "", `Teammates so far:`, ...transcript, "",
          `Add your own view from your role in 1-2 short sentences, in ${lang}. Don't repeat others. Plain text.`].join("\n"));
        say(root, { room: human.room ?? "", from: r.id, provider, kind: "answer", text: text.slice(0, 1500), replyTo: human.id, ...card }); // 대신 답한 AI로 표시(리뷰)
        transcript.push(`${r.id}: ${clip(text, 400)}`);
      }
      return;
    }
    // ② 팀 회의 — 진행자가 참여 역할 고르기(@all이면 전원)
    const mod = getRole(MOD) ?? first;
    const known = new Set(scope);
    let members = scope.filter((id) => id !== mod.id).slice(0, 8); // @all 전원(상한 8, 리뷰)
    if (!everyone) {
      who = mod; speaking(root, mod.id);
      const kick = readJson((await askR(mod, [`You moderate a short team meeting on a software board. Request from the human:`, `> ${request}`, "",
        `Team:`, teamList(scope), "", `Pick 2-5 roles that should weigh in (not you). Answer ONLY with JSON: {"participants":["role-id",...]}`].join("\n"))).text);
      members = pickParticipants(kick?.participants, known, mod.id);
    }
    for (const id of members) {
      const r = getRole(id); if (!r) continue;
      who = r; speaking(root, r.id);
      // 참여자 하나가 실패해도(Claude로도) 건너뛰고 회의는 계속 — 카드는 만듦(유저: 멈추면 이유 알림)
      let text: string, provider: string;
      try {
        ({ text, provider } = await askR(r, [`You are "${roleLabel(r.id)}" (${r.id}) in a short team meeting. The human asked the team:`, `> ${request}`, "",
          `Board facts:`, ...facts, "", `Meeting so far:`, ...transcript, "",
          `In 1-3 short sentences, in ${lang}: what you would do for this, any risk, and a question for a teammate (@role-id) if needed. Plain text, don't repeat others.`].join("\n")));
      } catch (e) {
        say(root, { room: human.room ?? "", from: "board", kind: "blocked", replyTo: human.id, ...tx("crewchat.skipped", { role: roleLabel(r.id), why: String((e as Error)?.message ?? e) }) });
        continue;
      }
      say(root, { room: human.room ?? "", from: r.id, provider, kind: "meeting", text: text.slice(0, 1500), replyTo: human.id });
      transcript.push(`${r.id}: ${clip(text, 500)}`);
    }
    // ③ 마무리 → 카드(Ready = 바로 실행)
    who = mod; speaking(root, mod.id);
    const wrapR = await askR(mod, [`You moderate the meeting. Request:`, `> ${request}`, "", `Meeting:`, ...transcript, "", `Team role ids: ${[...known].join(", ")}`, "",
      `Wrap up. Answer ONLY with JSON: {"reply":"1-3 sentences in ${lang}: decisions and who does what","title":"short card title","body":"card description in ${lang} with acceptance criteria","pipeline":["role-id in working order"]}`].join("\n"));
    const wrap = readJson(wrapR.text);
    const plan = planFromWrapUp(wrap, human.text, known);
    if (human.room && !plan.pipeline.length) plan.pipeline = [mod.id]; // #1392 그룹방 카드는 멤버가 맡게(비면 자동 배정 = 범위 기획자가 멤버 밖일 수 있음)
    const b = applyOp(root, { op: "create", title: plan.title, body: plan.body, status: "ready", ...(plan.pipeline.length ? { role: plan.pipeline[0], pipeline: plan.pipeline } : {}), ...(human.room ? { room: human.room } : {}) }); // 그 방 카드
    const made = b.tasks[b.tasks.length - 1];
    const summary = typeof wrap?.reply === "string" && wrap.reply.trim() ? wrap.reply.trim() : plan.title;
    say(root, { room: human.room ?? "", from: mod.id, provider: wrapR.provider, kind: "meeting", text: summary.slice(0, 2000), replyTo: human.id, taskId: made.id, taskTitle: made.title, ...(plan.pipeline[0] ? { mentions: [plan.pipeline[0]] } : {}) });
  } catch (e) {
    // 회의 중에 끊기면 카드 없이 멈췄다고(리뷰: 발언만 남고 끝난 것처럼 보임) + 이유(로그인·한도·시간 초과, 유저)
    say(root, { room: human.room ?? "", from: "board", kind: "blocked", replyTo: human.id, ...tx(debating ? "crewchat.debateStopped" : meeting ? "crewchat.meetingStopped" : "crewchat.answerFailed", { role: roleLabel(who.id), why: String((e as Error)?.message ?? e).slice(0, 160) }) });
  } finally {
    speaking(root);
    answerNextIn(root);
  }
}
function answerNextIn(root: string) {
  const queue = (g.answerNext ??= new Map());
  const [nx, ...rest] = queue.get(root) ?? [];
  if (rest.length) queue.set(root, rest); else queue.delete(root);
  if (nx) void answerHuman(root, nx.human, nx.roleId, nx.taskId, nx.everyone, nx.mentioned, nx.routed);
}
export const answeringRoles = (root: string, room?: string) => [...new Set([
  ...(room === undefined || (g.speakRoom?.get(root) ?? "") === room ? [...(g.answering ?? [])].filter((k) => k.startsWith(`${root}\n`)).map((k) => k.slice(root.length + 1)) : []),
  ...(g.answerNext?.get(root) ?? []).filter((x) => room === undefined || (x.human.room ?? "") === room).map((x) => x.roleId)])]; // #1392 room = 그 방만 // 차례를 기다리는 답도 '쓰는 중'(재리뷰)

// #1110 Draft PR 만들기 — 사람 클릭으로만(에이전트는 push·PR 금지 정책). 카드 마지막 실행의 작업 폴더·브랜치에서 push → gh pr create --draft.
const pexecFile = promisify(execFile);
const prInFlight = new Set<string>(); // 같은 카드 PR 두 번 눌림 방지(리뷰)
export async function createPr(root: string, taskId: string): Promise<{ url: string }> {
  const key = `${root}\n${taskId}`;
  if (prInFlight.has(key)) throw new Error("already creating a PR");
  prInFlight.add(key);
  try { return await createPrOnce(root, taskId); } finally { prInFlight.delete(key); }
}
async function createPrOnce(root: string, taskId: string): Promise<{ url: string }> {
  if (activeFor(root, taskId)) throw new Error("running");
  const task = readBoard(root).tasks.find((t) => t.id === taskId);
  if (!task) throw new Error("task not found");
  if (task.pr) return task.pr;
  const run = [...listRuns(root)].reverse().find((r) => r.taskId === taskId && r.worktree && r.branch);
  if (!run || !existsSync(run.worktree)) throw new Error("no worktree for this card");
  const artifacts = (() => { try { return readdirSync(join(run.worktree, ".crew")).filter((f) => f.endsWith(".md")); } catch { return []; } })();
  const body = [
    "## Summary", task.gate?.text || run.summary || task.title, "",
    "## Pipeline", (task.pipeline ?? [run.role]).map((r) => `\`${r}\``).join(" → "), "",
    ...(artifacts.length ? ["## Crew artifacts (in the worktree, not committed)", ...artifacts.map((f) => `- .crew/${f}`), ""] : []),
    "🤖 Opened from Mustard Crew",
  ].join("\n");
  const { url } = await openDraftPr({ dir: run.worktree, branch: run.branch, base: run.base && run.base !== "HEAD" ? run.base : "", title: task.title, body }); // 예전 그대로 넘김
  patchTask(root, taskId, { pr: { url } });
  requestTrackerSync("pr", task.issue, url); // #1172 이슈에 PR 링크 댓글
  say(root, { from: "board", kind: "gate", taskId, taskTitle: task.title, ...tx("crewchat.prCreated", { url }) });
  return { url };
}

// #1110 터미널로 넘겨받기 — 실행 중이면 멈추고, 그 카드 작업 폴더·마지막 역할의 실행 AI를 돌려줌(화면이 새 터미널 탭에서 이어받음).
export async function takeover(root: string, taskId: string): Promise<{ worktree: string; provider: string }> {
  if (activeFor(root, taskId)) await stopRun(root, taskId);
  const run = [...listRuns(root)].reverse().find((r) => r.taskId === taskId && r.worktree);
  if (!run || !existsSync(run.worktree)) throw new Error("no worktree for this card");
  return { worktree: run.worktree, provider: run.provider };
}

// ── #1112 자동 계기 실행 ─────────────────────────────────────────────
async function sh(cmd: string, args: string[], cwd: string, timeout = 30_000): Promise<string> {
  return (await pexecFile(cmd, args, { cwd, timeout, maxBuffer: 5_000_000 })).stdout.trim();
}
async function baseBranch(root: string): Promise<string> {
  const head = await sh("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], root).catch(() => ""); // origin/main
  if (head) return head.replace(/^origin\//, "");
  return sh("git", ["rev-parse", "--abbrev-ref", "HEAD"], root).catch(() => "main");
}
function triggerCard(root: string, t: CrewTrigger, title: string, body: string, chat: { key: string; vars?: Record<string, string | number> }, issue?: CrewTask["issue"]) {
  if (issue && readBoard(root).tasks.some((x) => x.issue?.provider === issue.provider && x.issue.key === issue.key && x.status !== "done")) return; // 이미 그 이슈 카드가 있음(직접 만든 것 포함, 리뷰)
  const b = applyOp(root, { op: "create", title: title.slice(0, 200), body: body.slice(0, 20_000), status: "ready", ...(t.pipeline[0] ? { role: t.pipeline[0] } : {}), ...(t.pipeline.length ? { pipeline: t.pipeline } : {}), ...(issue ? { issue } : {}) });
  const card = b.tasks[b.tasks.length - 1];
  say(root, { from: "board", kind: "gate", taskId: card.id, taskTitle: card.title, ...(() => { const suffix = t.pipeline[0] ? ` @${t.pipeline[0]}` : ""; const c = tx(chat.key, chat.vars); return { text: c.text + suffix, i18n: { ...c.i18n, ...(suffix ? { suffix } : {}) } }; })(), ...(t.pipeline[0] ? { mentions: [t.pipeline[0]] } : {}) });
}
export async function checkTriggers(root: string, now = Date.now()): Promise<void> {
  const list = readTriggers(root);
  let changed = false;
  for (const t of list) {
    if (!t.enabled) continue;
    try {
      if (t.kind === "schedule") {
        if (!scheduleDue(t, now)) continue;
        triggerCard(root, t, t.title ?? tr("crew.scheduledTask"), t.body ?? "", { key: "crewtrig.scheduleChat" });
        t.lastFired = now; delete t.lastError; changed = true;
        continue;
      }
      // CI 실패·이슈 — 새로 나타난 것만, 처음엔 지금 있는 것을 본 것으로만(켜자마자 폭주 방지), 한 번에 최대 2장
      let items: { id: string; title: string; body: string; chat: { key: string; vars?: Record<string, string | number> }; issue?: CrewTask["issue"] }[] = [];
      if (t.kind === "ci-failed") {
        const branch = t.branch || (await baseBranch(root));
        const runs = JSON.parse(await sh("gh", ["run", "list", "--branch", branch, "--limit", "10", "--json", "databaseId,conclusion,name,displayTitle,url"], root) || "[]") as { databaseId: number; conclusion: string; name: string; displayTitle: string; url: string }[];
        items = runs.filter((r) => r.conclusion === "failure").map((r) => ({ id: String(r.databaseId), title: tr("crewtrig.ciTitle", { name: r.name, branch }), body: `${r.displayTitle}\n${r.url}`, chat: { key: "crewtrig.ciChat" } }));
      } else if (t.kind === "tracker-assigned" && t.provider) {
        // #1172 main이 1분마다 남기는 "나에게 배정된 이슈" 목록(토큰은 main에만) — 10분 넘게 안 바뀌었으면 앱이 확인 못 하는 중
        const snap = readTrackerAssigned(t.provider);
        if (!snap) throw new Error(tr("crewtrig.trackerStale"));
        items = snap.map((i) => ({ id: i.key, title: `${i.key} ${i.title}`, body: formatGithubHandoff({ kind: "tracker", provider: t.provider, key: i.key, number: 0, title: i.title, part: "body", url: i.url, body: i.body ?? "" }),
          chat: { key: "crewtrig.trackerChat", vars: { key: i.key } }, issue: { provider: t.provider!, key: i.key, url: i.url } }));
      } else if (t.kind === "issue-label" && t.label) {
        const issues = JSON.parse(await sh("gh", ["issue", "list", "--label", t.label, "--state", "open", "--limit", "30", "--json", "number,title,body,url"], root) || "[]") as { number: number; title: string; body: string; url: string }[];
        items = issues.map((i) => ({ id: String(i.number), title: `#${i.number} ${i.title}`, body: `${i.body ?? ""}\n\n${i.url}`, chat: { key: "crewtrig.issueChat", vars: { label: t.label! } } }));
      }
      if (!t.primed) { t.seen = [...new Set([...t.seen, ...items.map((x) => x.id)])].slice(-500); t.primed = true; delete t.lastError; changed = true; continue; }
      const fresh = freshIds(t.seen, items.map((x) => x.id)).slice(0, 2);
      for (const id of fresh) {
        const it = items.find((x) => x.id === id)!;
        let body = it.body;
        if (t.kind === "ci-failed") { // 실패 로그 뒤쪽(에이전트는 gh를 직접 못 써서 미리 넣어 줌)
          const log = await sh("gh", ["run", "view", id, "--log-failed"], root, 60_000).catch(() => "");
          body = `${tr("crewtrig.ciBody")}\n\n${it.body}${log ? `\n\n\`\`\`\n${log.split("\n").slice(-120).join("\n").slice(-6000)}\n\`\`\`` : ""}`;
        }
        triggerCard(root, t, it.title, body, it.chat, it.issue);
        t.seen = [...t.seen, id].slice(-500); t.lastFired = now; changed = true;
      }
      if (t.lastError) { delete t.lastError; changed = true; }
    } catch (e) {
      const msg = String((e as { stderr?: string }).stderr || (e as Error)?.message || e).trim().slice(0, 300);
      if (t.lastError !== msg) { t.lastError = msg; changed = true; }
    }
  }
  if (changed) { // 실행 중에 화면이 계기를 고쳤을 수 있음 — 최신 파일에 실행 결과 필드만 덮음, 조건이 바뀐 계기는 안 덮음(처음부터 다시, 리뷰)
    const cur = readTriggers(root);
    writeTriggers(root, cur.map((c) => { const r = list.find((x) => x.id === c.id && x.kind === c.kind && x.label === c.label && x.branch === c.branch); return r ? { ...c, seen: r.seen, primed: r.primed, lastFired: r.lastFired, lastError: r.lastError } : c; }));
  }
}

// ── #1114 하위 작업 ─────────────────────────────────────────────────
// 쪼개기 승인 → 하위 카드(Ready, 부모 맥락·기획 요약 첨부, 의존 = 앞 번호 카드), 부모는 Review 칸에서 하위 기다림.
function splitCard(root: string, parent: CrewTask) {
  say(root, { from: "human", kind: "decision", taskId: parent.id, taskTitle: parent.title, ...tx("crewchat.decision.approve") });
  const ids: string[] = [];
  const context = `${tr("crewsplit.parentContext", { title: parent.title })}\n${parent.body}${parent.gate?.text ? `\n\n${parent.gate.text}` : ""}`.slice(0, 6000);
  for (const s of parent.split ?? []) {
    const b = applyOp(root, { op: "create", title: s.title, body: `${s.body ?? ""}\n\n---\n${context}`.trim(), status: "ready", role: s.roles[0], pipeline: s.roles });
    const child = b.tasks[b.tasks.length - 1];
    const dependsOn = (s.after ?? []).map((i) => ids[i]).filter(Boolean);
    patchTask(root, child.id, { parentId: parent.id, ...(dependsOn.length ? { dependsOn } : {}) });
    ids.push(child.id);
  }
  const board = patchTask(root, parent.id, { children: ids, split: undefined, gate: undefined, status: "review" });
  say(root, { from: "board", kind: "gate", taskId: parent.id, taskTitle: parent.title, ...tx("crewsplit.created", { n: ids.length }) });
  return board;
}

// 하위가 전부 Done이면 부모도 Done(tick마다 — 머지 승인·보드에서 끌기 등 어느 경로로 끝나도)
function closeParents(root: string, tasks: CrewTask[]) {
  for (const p of tasks) {
    if (!p.children?.length || p.status === "done") continue;
    const { done, total } = childProgress(p, tasks);
    if (!total || done < total) continue;
    patchTask(root, p.id, { status: "done" });
    say(root, { from: "board", kind: "gate", taskId: p.id, taskTitle: p.title, ...tx("crewsplit.parentDone", { n: total }) });
  }
}
