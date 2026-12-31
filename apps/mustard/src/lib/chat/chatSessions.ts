// 채팅 모드 세션(#1341, 에픽 #1354) — 터미널 칸의 채팅 탭 하나 = SNA 세션 하나(cwd = 레포). 서버 전용 싱글톤.
// 흐름: 탭 만들기(기록만) → 첫 보내기 때 SNA 세션 만들고 에이전트 시작 → send. 이벤트는 chatTimeline이 화면 항목으로 접고
// 구독자(SSE)에게 바뀐 자리만 보냄. 권한: Claude = bypassPermissions + Mustard 훅(/api/chat/permission, Crew 훅 재사용),
// Codex = SNA 기본 승인 흐름(onPermissionRequest). 둘 다 Crew 정책(decide)으로 자동 허용, 나머지는 채팅에 허용/거절 카드.
// 저장: ~/.nunopi/chat/<sha(root)>/<id>.json(타임라인), 이미지는 ~/.nunopi/chat/img/<sha>.<ext>.
// 한계: 열린 채팅 탭마다 에이전트 프로세스가 살아 있음(SNA 동시 세션 상한을 Crew와 나눠 씀) — 모자라면 오래 쉰 탭부터 끄기.
// 실행 AI = SNA 런타임 5종(Claude Code·Codex·OpenCode·Grok·Cursor). 모델은 SNA listModels, 생각 강도는 reasoningLevel(0~5),
// 권한 모드 = plan(Claude만) / default(Crew 정책, 나머지 카드) / full(전부 허용). 탭 닫기 = 보관(기록 패널에서 다시 엶), 지우기는 따로.
import { stripHidden } from "@/lib/chat/hiddenChars";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { getSnaClient } from "@mustard/core/sna";
import { defaultSnaModel } from "@mustard/nunopi/server";
import { decide, fromAgentRequest } from "@/lib/crew/crewPolicy";
import { readPerms } from "@/lib/crew/crewPermStore";
import { HOOK_SRC } from "@/lib/crew/crewRunner";
import { limitResetAt, CONTINUE_MESSAGE } from "./usageLimit";
import { applyEvent, itemsFromClaudeTranscript, takeCursor, turnCut, type ChatItem, type Timeline } from "./chatTimeline";
import { projectDirFor } from "@/lib/subagents";
import { observeChat } from "./chatNarrate";
import { ASK_MAX, askTooBig, parseQuestions, pickAnswers, type Answers } from "@/lib/chat/askQuestion";
import { tooBroad } from "@/lib/tooBroad";
import { botFilesNote, botFilesNow, botSystemPrompt, isBotHome, touchedOwn, type BotFiles } from "@/lib/crew/crewBotPrompt";
import { takeResultHeader } from "@/lib/crew/crewBotAutomations";
import { searchIn } from "./chatSearch";
import { worksIn } from "./chatBusy";
import { takeRequestHeader } from "@/lib/crew/crewBotRequests";
import { readOnlyAllowed, slackAllowed } from "@/lib/crew/crewBotLook";
import { mcpAllowed, readMcp } from "@/lib/crew/crewBotTools";
import { chatHookSrc } from "./chatHook";

export type ChatProvider = "claude-code" | "codex" | "opencode" | "grok" | "cursor";
export const CHAT_PROVIDERS: ChatProvider[] = ["claude-code", "codex", "opencode", "grok", "cursor"];
export type ChatMode = "plan" | "default" | "full";
export type ChatOrigin = "automation" | "look" | "repo" | "request" | "slack"; // slack = Slack에서 온 요청(#1434, 읽기 전용) // request = 다른 봇·터미널이 보낸 요청을 하는 대화(#1424) // repo = 레포 패널에서 부른 봇 대화(#1420, cwd = 레포) // #1406 자동화 실행 대화, #1414 둘러보기(읽기 전용) 대화 — 둘 다 Home Chat 고르기에서 빠짐
export const asProvider = (v: unknown): ChatProvider => (CHAT_PROVIDERS.includes(v as ChatProvider) ? (v as ChatProvider) : "claude-code");
const AGENT_ID: Record<ChatProvider, string> = { "claude-code": "claude", codex: "codex", opencode: "opencode", grok: "grok", cursor: "cursor" };
const BACKFILLED = new Set<ChatProvider>(["claude-code", "codex", "cursor"]); // #1358 앱이 꺼진 동안의 작업을 캐치업 백필이 CLI 기록에서 해설하는 AI(agentSessions activityForRoot)
const asMode = (v: unknown): ChatMode => (v === "plan" || v === "full" ? v : "default");
export interface ChatMeta { id: string; title: string; provider: ChatProvider; model: string; effort?: number; mode: ChatMode; createdAt: number; updatedAt: number; busy: boolean; archived: boolean; count: number; cc?: string; handedOff?: boolean; origin?: ChatOrigin; cwd?: string }
export type ChatPush =
  | { type: "snapshot"; items: ChatItem[]; streaming: string; busy: boolean; title: string; provider: ChatProvider }
  | { type: "item"; i: number; item: ChatItem }
  | { type: "delta"; streaming: string }
  | { type: "busy"; busy: boolean };

interface Chat {
  id: string; root: string; cwd: string; provider: ChatProvider; title: string; createdAt: number; updatedAt: number;
  model?: string; effort?: number; mode: ChatMode; archived?: boolean;
  sid?: string; cc?: string; token: string; tl: Timeline; // cc = Claude CLI 대화 id(init 이벤트) — 재시작 뒤 --resume
  bg?: number;
  bf?: BotFiles; // #1472 봇 대화가 가진 ABOUT.md·MEMORY.md 지문 — 바뀌면 다음 메시지 앞에 실음
  idleAt?: number; // #1453 마지막으로 쉬게 된 때(읽은 때 포함) — 끝 줄 없이 오래 쉬면 세션이 죽은 것(자동화·요청이 6시간 막히지 않게)
  replaying?: number; // #1358(겹친 구독이 서로의 표시를 지우지 않게 숫자) 다시 붙어 지난 이벤트를 받는 중 — 그 작업은 캐치업 백필(CLI 기록)이 해설하므로 실시간 해설은 건너뜀(두 번 해설 방지)
  cur?: number; // #1358 마지막으로 접은 SNA 이벤트 번호(cursor) — 앱이 꺼진 동안 쌓인 것을 다시 열 때 이 뒤부터 받아 채움
  stopping?: boolean; // 멈춤을 눌렀음 — 실측: 끊기면 interrupted 대신 error("Unknown error")가 옴 → 멈춤으로 표시
  pending: Map<string, (ok: boolean, why?: string, answers?: unknown) => void>; // 사람 답을 기다리는 권한 카드(permId별 — 병렬 도구가 둘 다 물어도 각자 카드)
  declinedSending?: Set<string[]>; // 보내는 중인 거절 이유(보내기마다 한 묶음) — 끝나기 전 앱이 꺼져도 디스크엔 남게, 겹친 보내기가 서로 지우지 않게(리뷰)
  declined?: string[]; // #1465 Claude 말고 다른 AI — 거절 이유를 다음 메시지 앞에 실음(권한 답에 이유를 못 실음)
  noCont?: boolean; // #1509 사용 한도가 풀려도 이어서 하지 않음(설정 > 채팅 — 사람이 보낼 때마다 그때 값)
  handedOff?: boolean; // 터미널로 넘김 — 같은 대화를 두 프로세스가 쓰지 않게 채팅에서 보내기 막음
  starting?: Promise<void>; // 에이전트 띄우는 중(겹친 보내기가 세션을 또 만들지 않게)
  origin?: ChatOrigin; // #1406 봇 자동화가 만든 실행 대화 — Home Chat 고르기에서 빠지고, 결과 머리말·첫 실행 규칙을 안 붙임
}
type G = { quitAt?: number; /* 끄는 중(#1535) — 이 사이 보낸 말은 답을 못 받으니 안 받음(리뷰). 10초만: 개발 서버는 앱이 꺼져도 남음 */ chats: Map<string, Chat>; bySid: Map<string, string>; subs: Map<string, Set<(p: ChatPush) => void>>; loaded: Set<string>; flush: Map<string, ReturnType<typeof setTimeout>>; subscribed: Set<string>; wired: boolean; wiring?: Promise<void>; attach?: Map<string, Promise<void>>; cont?: Map<string, ReturnType<typeof setTimeout>> };
const g = ((globalThis as unknown as { __mustardChat?: G }).__mustardChat ??= { chats: new Map(), bySid: new Map(), subs: new Map(), loaded: new Set(), flush: new Map(), subscribed: new Set(), wired: false } as G);

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);
const baseDir = () => process.env.MUSTARD_CHAT_DIR || join(homedir(), ".nunopi", "chat");
const rootDir = (root: string) => join(baseDir(), sha(root.replace(/\/+$/, "")));
const imgDir = () => join(baseDir(), "img");
const hookPath = () => join(baseDir(), "claude-hook.cjs");
const ID_RE = /^[a-f0-9-]{36}$/;
const IMG_RE = /^[a-f0-9]{40}\.(png|jpe?g|webp|gif)$/;
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/webp": "webp", "image/gif": "gif" };

export function saveImage(base64: string, mime: string): string {
  const ext = EXT[mime.toLowerCase()];
  if (!ext) return "";
  const buf = Buffer.from(base64, "base64");
  if (!buf.length || buf.length > 20 * 1024 * 1024) return "";
  const name = `${createHash("sha1").update(buf).digest("hex")}.${ext}`;
  mkdirSync(imgDir(), { recursive: true });
  const f = join(imgDir(), name);
  if (!existsSync(f)) writeFileSync(f, buf);
  return name;
}
export function readImage(name: string): { buf: Buffer; mime: string } | null {
  if (!IMG_RE.test(name)) return null; // 경로 조작 막기 — 우리가 지은 이름 꼴만
  try { const ext = name.split(".").pop()!; return { buf: readFileSync(join(imgDir(), name)), mime: ext === "jpg" || ext === "jpeg" ? "image/jpeg" : `image/${ext}` }; } catch { return null; }
}

// ── 저장 ────────────────────────────────────────────────────────────
function persist(c: Chat, now = false) {
  const write = () => {
    g.flush.delete(c.id);
    if (!g.chats.has(c.id)) return; // 닫힌 탭
    const d = rootDir(c.root); mkdirSync(d, { recursive: true });
    const f = join(d, `${c.id}.json`);
    try { rmSync(`${f}.tmp`, { force: true }); } catch { /* 넘김 — 아래 chmod가 막음 */ } // 옛 빌드가 남긴 .tmp(0644)에 이어 쓰지 않게 — 새로 만들어야 0600이 붙음(리뷰)
    writeFileSync(`${f}.tmp`, JSON.stringify({ id: c.id, root: c.root, cwd: c.cwd, provider: c.provider, model: c.model, effort: c.effort, mode: c.mode, archived: c.archived, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, sid: c.sid, cc: c.cc, cur: c.cur, token: c.token, bf: c.bf, handedOff: c.handedOff, ...(c.noCont ? { noCont: true } : {}), ...(c.origin ? { origin: c.origin } : {}), ...(c.declinedSending?.size || c.declined?.length ? { declined: [...[...(c.declinedSending ?? [])].flat(), ...(c.declined ?? [])] } : {}), items: c.tl.items }), { mode: 0o600 });
    renameSync(`${f}.tmp`, f);
    try { chmodSync(f, 0o600); } catch { /* ignore */ } // 옛 빌드가 남긴 .tmp를 이어 받았어도 0600(토큰이 들어 있음, 리뷰)
  };
  const t = g.flush.get(c.id);
  if (now) { if (t) clearTimeout(t); write(); return; }
  if (!t) g.flush.set(c.id, setTimeout(write, 800));
}
function load(root: string) {
  if (g.loaded.has(root)) return;
  g.loaded.add(root);
  let files: string[] = [];
  try { const all = readdirSync(rootDir(root)); for (const t of all) if (t.endsWith(".json.tmp")) try { chmodSync(join(rootDir(root), t), 0o600); } catch { /* 넘김 */ } files = all.filter((f) => f.endsWith(".json")); } catch { return; } // 남은 임시 파일(토큰이 든 채 0644일 수 있음)은 0600으로 — 지우지 않음(다른 프로세스가 쓰는 중일 수 있음, 리뷰)
  for (const f of files) {
    try {
      const j = JSON.parse(readFileSync(join(rootDir(root), f), "utf8"));
      try { chmodSync(join(rootDir(root), f), 0o600); } catch { /* ignore */ } // 이번 빌드 전에 저장된 채팅 파일도 0600으로
      if (!ID_RE.test(j.id) || g.chats.has(j.id)) continue;
      // #1358 앱이 꺼진 동안 기다리던 권한 카드는 뺌 — 에이전트가 아직 기다리면 다시 물어 새 카드가 뜸(Claude 훅 재시도·Codex 대기 권한), 끝났으면 의미 없음
      const items = (Array.isArray(j.items) ? j.items : []).filter((it: ChatItem) => !(it.k === "perm" && it.state === "pending"));
      g.chats.set(j.id, { id: j.id, root, cwd: j.cwd || root, provider: asProvider(j.provider), model: typeof j.model === "string" ? j.model : undefined, effort: typeof j.effort === "number" ? j.effort : undefined, bf: typeof j.bf?.a === "string" && typeof j.bf?.m === "string" ? { a: j.bf.a, m: j.bf.m, ...(typeof j.bf.r === "string" ? { r: j.bf.r } : {}) } : undefined, mode: asMode(j.mode), archived: !!j.archived, title: String(j.title ?? ""), createdAt: Number(j.createdAt) || 0, updatedAt: Number(j.updatedAt) || Number(j.createdAt) || 0, sid: j.sid, cc: typeof j.cc === "string" ? j.cc : undefined, cur: Number.isInteger(j.cur) ? j.cur : undefined, token: typeof j.token === "string" && /^[a-f0-9-]{36}$/.test(j.token) ? j.token : randomUUID() /* #1358 앱이 꺼진 동안 살아 있던 claude의 훅이 같은 토큰으로 들어옴 — 매번 새로 만들면 "unknown chat"으로 전부 거부 */, pending: new Map(), handedOff: !!j.handedOff, ...(j.origin === "automation" || j.origin === "look" || j.origin === "repo" || j.origin === "request" || j.origin === "slack" ? { origin: j.origin as ChatOrigin } : {}), tl: { items, streaming: "", busy: false }, ...(j.sid ? {} : { idleAt: Date.now() }) }); // 세션이 있던 채팅은 다시 붙어 본 뒤에 쉰 때를 정함(SNA가 늦게 떠도 살아 있는 실행을 죽었다고 하지 않게, 리뷰)
      if (Array.isArray(j.declined)) g.chats.get(j.id)!.declined = j.declined.filter((x: unknown): x is string => typeof x === "string"); // 앱을 다시 켜도 거절 이유 유지(리뷰)
      if (j.noCont === true) g.chats.get(j.id)!.noCont = true;
      if (j.sid) g.bySid.set(j.sid, j.id);
    } catch { /* 깨진 파일은 건너뜀 */ }
  }
  for (const c of g.chats.values()) if (c.root === root) armCont(c); // #1467 앱이 꺼진 동안 기다리던 이어가기
  (g.attach ??= new Map()).set(root, reattach(root).catch(() => {})); // #1358 앱이 꺼진 동안에도 돈 채팅 — 살아 있는 세션에 바로 붙어 빈 구간 채우기
}

// ── 구독(SSE) ────────────────────────────────────────────────────────
function emit(id: string, p: ChatPush) { for (const f of g.subs.get(id) ?? []) { try { f(p); } catch { /* 끊긴 구독자 */ } } }
export function subscribe(root: string, id: string, f: (p: ChatPush) => void): (() => void) | null {
  load(root);
  const c = g.chats.get(id);
  if (!c || c.root !== root) return null;
  f({ type: "snapshot", items: c.tl.items, streaming: c.tl.streaming, busy: c.tl.busy, title: c.title, provider: c.provider });
  let set = g.subs.get(id); if (!set) g.subs.set(id, (set = new Set<(p: ChatPush) => void>()));
  set.add(f);
  return () => { set!.delete(f); };
}
function pushItem(c: Chat, item: ChatItem) { c.tl.items.push(item); const i = c.tl.items.length - 1; emit(c.id, { type: "item", i, item }); return i; }
function setItem(c: Chat, i: number, item: ChatItem) { c.tl.items[i] = item; emit(c.id, { type: "item", i, item }); }
function denyAll(c: Chat) { for (const done of [...c.pending.values()]) done(false); }
function setBusy(c: Chat, busy: boolean) { c.bg = (c.bg ?? 0) + 1; if (c.tl.busy !== busy) { c.tl.busy = busy; if (!busy) c.idleAt = Date.now(); emit(c.id, { type: "busy", busy }); } } // bg = 바쁨을 정한 횟수(다시 붙을 때 그 사이 누가 정했는지 보려고)

// ── 목록·만들기·닫기 ────────────────────────────────────────────────
// Claude 최신 모델 — SNA 고정 목록은 옛 버전(Opus 4.7 등)이라 앞에 직접 둠(실측 11-14: CLI 2.1.325에서 이 id로 실행됨, opus 별칭 = claude-opus-5-5).
// 한계: 새 모델이 나오면 여기 갱신.
export interface ModelInfo { id: string; label: string; description?: string; legacy?: boolean }
const CLAUDE_LATEST: ModelInfo[] = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", description: "Complex coding and everyday work" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", description: "Hardest, longest-running problems" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", description: "Fast and efficient for simpler tasks" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", description: "Quickest answers" },
];
export function defaultModel(p: ChatProvider): string {
  if (p === "claude-code") return CLAUDE_LATEST[0].id;
  return p === "grok" ? "grok-build" : p === "cursor" ? "auto" : defaultSnaModel(p); // 비우면 SNA가 Claude 모델을 넣어 다른 AI가 바로 실패(Crew와 같은 이유)
}
const metaOf = (c: Chat): ChatMeta => ({ id: c.id, title: c.title, provider: c.provider, model: c.model || defaultModel(c.provider), ...(c.effort !== undefined ? { effort: c.effort } : {}), mode: c.mode, createdAt: c.createdAt, updatedAt: c.updatedAt, busy: c.tl.busy, archived: !!c.archived, count: c.tl.items.filter((i) => i.k === "user").length, ...(c.cc ? { cc: c.cc } : {}), ...(c.handedOff ? { handedOff: true } : {}), ...(c.origin ? { origin: c.origin } : {}), ...(c.cwd !== c.root ? { cwd: c.cwd } : {}) });
// 열린 탭(보관 안 된 것, 만든 순)
export function listChats(root: string): ChatMeta[] {
  load(root);
  return [...g.chats.values()].filter((c) => c.root === root && !c.archived).sort((a, b) => a.createdAt - b.createdAt).map(metaOf);
}
// 기록 패널 — 이 레포의 모든 채팅(최근 순, 빈 채팅 제외)
export function historyChats(root: string): ChatMeta[] {
  load(root);
  return [...g.chats.values()].filter((c) => c.root === root && c.tl.items.length).sort((a, b) => b.updatedAt - a.updatedAt).map(metaOf);
}
// #1496 주인 대화 중 마지막으로 말이 오간 것(닫힌 것 포함, 빈 대화 제외) — 몇 초마다 도는 봇 활동용이라 모든 대화의 글 수를 세는 metaOf를 안 거침
export function lastOwnerChat(root: string): { id: string; updatedAt: number } | undefined {
  load(root);
  let hit: Chat | undefined;
  for (const c of g.chats.values()) if (c.root === root && !c.origin && c.tl.items.length && (!hit || c.updatedAt > hit.updatedAt)) hit = c;
  return hit && { id: hit.id, updatedAt: hit.updatedAt };
}
// #1436 본문 검색 — 이 root의 모든 대화(닫힌 것 포함, 글도 제목도 없는 대화 제외). 결과 = 메타 + 찾은 곳 조각
export function searchChats(root: string, q: string): { chats: ChatMeta[]; snippets: Record<string, string> } {
  load(root);
  const hits = searchIn([...g.chats.values()].filter((c) => c.root === root && (c.tl.items.length || c.title)).map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt, items: c.tl.items, c })), q);
  return { chats: hits.map((h) => metaOf(h.chat.c)), snippets: Object.fromEntries(hits.filter((h) => h.snippet).map((h) => [h.chat.id, h.snippet])) };
}
export function createChat(root: string, provider: ChatProvider, opts: { model?: string; effort?: number; mode?: ChatMode; title?: string; origin?: ChatOrigin; cwd?: string } = {}): ChatMeta {
  load(root);
  const now = Date.now();
  // #1420 레포 대화 — 봇 대화일 때만, 절대 경로의 있는 폴더만 cwd로. 아니면 거절(조용히 봇 폴더로 바꾸면 "이 레포에서 일함"이 거짓이 됨, 리뷰)
  const cwd = opts.cwd ? repoDir(root, opts.cwd) : root;
  const c: Chat = { id: randomUUID(), root, cwd, provider, model: opts.model, effort: opts.effort, mode: opts.mode ?? "default", title: opts.title ?? "", createdAt: now, updatedAt: now, token: randomUUID(), pending: new Map(), tl: { items: [], streaming: "", busy: false }, ...(opts.origin ? { origin: opts.origin } : {}) };
  g.chats.set(c.id, c);
  persist(c, true);
  return metaOf(c);
}
// 레포 대화 폴더로 안 되는 곳 — /, 홈과 그 위, 시스템 폴더, 홈 바로 아래 숨김 폴더(.ssh 등)와 그 안
// 한계: 앱이 연 레포 목록과 대조하지 않음(목록은 화면 쪽에 있음) — 같은 앱 화면(crossSite 확인)이 보낸 절대 경로의 있는 폴더면 받음
function repoDir(root: string, cwd: string): string {
  if (!isBotHome(root) || !isAbsolute(cwd)) throw new Error("repo chats need a bot home and an absolute folder");
  let r: string;
  try { r = realpathSync.native(cwd); } catch { throw new Error("repo folder not found"); } // native = 디스크의 실제 대소문자(/users → /Users, 아래 규칙을 대소문자로 비켜 가지 않게, 리뷰)
  if (!statSync(r).isDirectory()) throw new Error("repo folder not found");
  if (tooBroad(r)) throw new Error("pick a project folder (not /, your home folder, a folder above it, a system folder or a hidden folder in home)"); // 너무 넓은·민감한 곳에서 전부 허용으로 돌지 않게(리뷰)
  return r;
}
// #1420 이 봇·이 레포의 열린 레포 대화를 다시 쓰고, 없으면 새로(서버에서 한 번에 — 두 번 눌러도 하나, 실경로로 비교)
export function openRepoChat(root: string, cwd: string, provider: ChatProvider, opts: { model?: string; mode?: ChatMode } = {}): ChatMeta {
  load(root);
  const dir = repoDir(root, cwd);
  const hit = [...g.chats.values()].filter((c) => c.root === root && c.origin === "repo" && !c.archived && c.cwd === dir).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return hit ? metaOf(hit) : createChat(root, provider, { ...opts, origin: "repo", cwd: dir });
}
const permModeOf = (c: Chat) => (c.provider === "claude-code" ? (c.mode === "plan" ? "plan" : "bypassPermissions") : c.mode === "full" ? "bypassPermissions" : "acceptEdits");
// 입력 카드의 고르기 — 실행 AI는 첫 메시지 전만, 모델·권한 모드는 대화 중에도(살아 있으면 바로), 생각 강도는 쉬는 중이면 다시 띄워 적용.
export async function setOptions(root: string, id: string, o: { provider?: unknown; model?: unknown; effort?: unknown; mode?: unknown }): Promise<ChatMeta | null> {
  load(root);
  const c = g.chats.get(id);
  if (!c || c.root !== root) return null;
  const started = !!c.sid || c.tl.items.length > 0;
  if (o.provider !== undefined && !started) { c.provider = asProvider(o.provider); c.model = undefined; if (c.provider !== "claude-code" && c.mode === "plan") c.mode = "default"; }
  const sna = c.sid ? await getSnaClient().catch(() => null) : null;
  const alive = sna && c.sid ? (await sna.agent.getStatus(c.sid).catch(() => null))?.alive : false;
  if (typeof o.model === "string" && o.model.trim() && o.model !== c.model) {
    c.model = o.model.trim().slice(0, 120);
    if (alive) await sna!.agent.update(c.sid!, { model: c.model }).catch(() => {});
  }
  if (o.mode !== undefined) {
    const before = permModeOf(c);
    c.mode = asMode(o.mode); if (c.provider !== "claude-code" && c.mode === "plan") c.mode = "default";
    persist(c, true); // 모드는 바로 파일에 — 앱이 꺼진 동안 훅이 이 파일로 "전부 허용"인지 봄(SNA 호출을 기다리다 늦게 쓰이면 옛 모드로 허용될 수 있음, 리뷰)
    if (alive && permModeOf(c) !== before) await sna!.agent.setPermissionMode(c.sid!, permModeOf(c)).catch(() => {});
  }
  if (o.effort !== undefined) {
    const e = o.effort === null ? undefined : Math.max(0, Math.min(5, Math.round(Number(o.effort))));
    if (e !== c.effort) {
      c.effort = Number.isFinite(e) ? e : undefined;
      // 한계: 생각 강도는 시작 설정이라 쉬는 중이면 다시 띄움(대화는 이어짐), 일하는 중이면 다음 시작부터
      if (alive && !c.tl.busy) await sna!.agent.restart(c.sid!, { reasoningLevel: c.effort as 0 | 1 | 2 | 3 | 4 | 5 | undefined }).catch(() => {});
    }
  }
  persist(c, true);
  return metaOf(c);
}
// 닫기 = 보관(에이전트는 끄고 기록 패널에 남김). 다시 열기·지우기는 기록 패널에서.
export async function closeChat(root: string, id: string): Promise<boolean> {
  load(root);
  const c = g.chats.get(id);
  if (!c || c.root !== root) return false;
  denyAll(c);
  if (!c.tl.items.length) return deleteChat(root, id); // 빈 채팅은 남길 것 없음
  c.archived = true;
  await killAgent(c);
  persist(c, true);
  return true;
}
// #1343 이 폴더에서 일하는 채팅이 있나 — root가 아니라 실제로 도는 폴더(cwd)로. 봇의 레포 대화는 root가 봇 폴더라 roots로 받아 같이 봄.
// 막 불러온 채팅은 살아 있는 세션을 확인할 때까지 기다림
export async function chatBusyIn(dir: string, roots: string[]): Promise<boolean> {
  for (const r of [dir, ...roots]) load(r);
  const late = Symbol(), r = await Promise.race([Promise.all([dir, ...roots].map((x) => g.attach?.get(x))), new Promise((f) => setTimeout(f, 5000, late))]);
  if (r === late) return true; // 채팅 서버가 답이 없으면 모르는 것 → 일하는 중으로(리뷰)
  const real = (p: string) => { try { return realpathSync.native(p); } catch { return p; } }; // 위치가 링크여도 같은 폴더로(리뷰)
  return [...g.chats.values()].some((c) => worksIn({ ...c, cwd: real(c.cwd) }, real(dir)));
}
// #1406 자동화 실행기용 — 대화 상태(바쁨·항목)와 Home Chat 노트 넣기
export function chatState(root: string, id: string): { busy: boolean; items: ChatItem[]; idleAt?: number } | null {
  load(root);
  const c = g.chats.get(id);
  return c && c.root === root ? { busy: c.tl.busy, items: c.tl.items, idleAt: c.idleAt } : null;
}
export function addNote(root: string, id: string, note: Omit<Extract<ChatItem, { k: "note" }>, "k">): boolean {
  load(root);
  const c = g.chats.get(id);
  if (!c || c.root !== root) return false;
  pushItem(c, { k: "note", ...note }); c.updatedAt = Date.now(); persist(c);
  return true;
}
export function reopenChat(root: string, id: string): ChatMeta | null {
  load(root);
  const c = g.chats.get(id);
  if (!c || c.root !== root) return null;
  c.archived = false; persist(c, true);
  return metaOf(c);
}
// 터미널로 넘긴 대화를 다시 채팅에서 — 사람이 터미널 쪽을 끝냈다고 고른 것
export function resumeHere(root: string, id: string): ChatMeta | null {
  load(root);
  const c = g.chats.get(id);
  if (!c || c.root !== root) return null;
  c.handedOff = false; persist(c, true);
  return metaOf(c);
}
export async function deleteChat(root: string, id: string): Promise<boolean> {
  load(root);
  const c = g.chats.get(id);
  if (!c || c.root !== root) return false;
  denyAll(c);
  await killAgent(c);
  g.chats.delete(id); g.subs.delete(id);
  rmSync(join(rootDir(root), `${id}.json`), { force: true });
  try { rmSync(join(rootDir(root), `${id}.json.tmp`), { force: true }); } catch { /* 넘김 */ } // 끊긴 저장이 남긴 임시 파일(토큰·기록)도 같이(리뷰)
  return true;
}
async function killAgent(c: Chat) {
  if (!c.sid) return;
  const sid = c.sid;
  g.bySid.delete(sid); g.subscribed.delete(sid); c.sid = undefined; setBusy(c, false);
  await getSnaClient().then((s) => s.agent.kill(sid)).catch(() => {});
}
// 터미널에서 이어 하기 — 같은 대화를 두 프로세스가 쓰지 않게 채팅 에이전트를 먼저 끄고 CLI 대화 id를 돌려줌(그 id로 터미널이 resume)
export async function handoffChat(root: string, id: string): Promise<{ provider: ChatProvider; cc?: string } | null> {
  load(root);
  const c = g.chats.get(id);
  if (!c || c.root !== root) return null;
  denyAll(c);
  await killAgent(c);
  c.handedOff = true;
  persist(c, true);
  return { provider: c.provider, ...(c.cc ? { cc: c.cc } : {}) };
}

// ── 터미널(CLI)에서 했던 Claude 대화 가져오기 ─────────────────────────
const CC_RE = /^[a-f0-9-]{36}$/;
function readTail(file: string, n: number): string {
  const fd = openSync(file, "r");
  try { const size = fstatSync(fd).size, buf = Buffer.alloc(Math.min(n, size)); readSync(fd, buf, 0, buf.length, size - buf.length); return buf.toString("utf8"); } finally { closeSync(fd); }
}
function readHead(file: string, n: number): string {
  const fd = openSync(file, "r");
  try { const buf = Buffer.alloc(n); const got = readSync(fd, buf, 0, n, 0); return buf.subarray(0, got).toString("utf8"); } finally { closeSync(fd); }
}
export function listCliSessions(root: string): { id: string; title: string; mtime: number }[] {
  load(root);
  const linked = new Set([...g.chats.values()].map((c) => c.cc).filter(Boolean));
  const dir = projectDirFor(root);
  let files: { id: string; mtime: number }[] = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).map((f) => ({ id: f.slice(0, -6), mtime: statSync(join(dir, f)).mtimeMs })).filter((f) => CC_RE.test(f.id) && !linked.has(f.id)); } catch { return []; }
  return files.sort((a, b) => b.mtime - a.mtime).slice(0, 40).map((f) => {
    let title = "";
    try {
      const head = readHead(join(dir, `${f.id}.jsonl`), 256 * 1024).split("\n").slice(0, -1); // 앞부분만(기록 파일은 수백 MB일 수 있음), 잘린 끝 줄은 버림
      const first = itemsFromClaudeTranscript(head, () => "").find((i) => i.k === "user");
      title = first && first.k === "user" ? first.text.replace(/\s+/g, " ").trim().slice(0, 80) : "";
    } catch { /* 제목 없이 */ }
    return { ...f, title };
  }).filter((f) => f.title);
}
export function importCliSession(root: string, cc: string): ChatMeta | null {
  if (!CC_RE.test(cc)) return null;
  load(root);
  const dup = [...g.chats.values()].find((c) => c.root === root && c.cc === cc); // 두 번 가져와도 채팅은 하나(같은 대화를 둘이 resume하지 않게, 리뷰)
  if (dup) { dup.archived = false; persist(dup, true); return metaOf(dup); }
  let lines: string[];
  try {
    const f = join(projectDirFor(root), `${cc}.jsonl`);
    const size = statSync(f).size, MAX = 30 * 1024 * 1024;
    // 기록이 크면 뒤쪽(최근) 30MB만 — 통째로 읽다 메모리가 터지지 않게(리뷰). 잘린 첫 줄은 버림
    lines = size > MAX ? readTail(f, MAX).split("\n").slice(1) : readFileSync(f, "utf8").split("\n");
  } catch { return null; }
  const items = itemsFromClaudeTranscript(lines, saveImage);
  const first = items.find((i) => i.k === "user");
  const now = Date.now();
  const c: Chat = { id: randomUUID(), root, cwd: root, provider: "claude-code", mode: "default", cc, title: first && first.k === "user" ? first.text.replace(/\s+/g, " ").trim().slice(0, 40) : "CLI", createdAt: now, updatedAt: now, token: randomUUID(), pending: new Map(), tl: { items, streaming: "", busy: false } };
  g.chats.set(c.id, c);
  persist(c, true);
  return metaOf(c); // 다음 보내기 때 --resume cc 로 이어 시작
}

// 모델 목록(SNA listModels) — 실행 AI마다 10분 캐시
const modelCache = new Map<string, { at: number; models: ModelInfo[] }>();
export async function listModels(p: ChatProvider): Promise<ModelInfo[]> {
  const hit = modelCache.get(p);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.models;
  const r = await (await getSnaClient()).agent.listModels(p, {}).catch(() => null);
  let models: ModelInfo[] = (r?.models ?? []).filter((m) => !m.deprecated).map((m) => ({ id: m.id, label: m.label || m.id, ...(m.notes ? { description: m.notes } : {}) }));
  // Claude: 최신을 앞에, SNA 목록의 별칭(opus·sonnet·haiku — 이름이 옛 버전으로 붙어 헷갈림)은 빼고 나머지는 옛 모델로 뒤에
  if (p === "claude-code") models = [...CLAUDE_LATEST, ...models.filter((m) => !/^(opus|sonnet|haiku)$/.test(m.id) && !CLAUDE_LATEST.some((x) => x.id === m.id)).map((m) => ({ ...m, legacy: true }))];
  if (!models.some((m) => m.id === defaultModel(p))) models.unshift({ id: defaultModel(p), label: defaultModel(p) });
  if (r && !r.error) modelCache.set(p, { at: Date.now(), models }); // 실패·부분 결과는 캐시 안 함(리뷰)
  return models;
}
// 제대로 받은 모델 목록만(SNA 실패 땐 기본 모델 하나만 든 목록이라 대조에 못 씀) — 실패면 null(#1397 봇 만들기 모델 확인)
export async function knownModels(p: ChatProvider): Promise<ModelInfo[] | null> {
  await listModels(p);
  const h = modelCache.get(p);
  return h && Date.now() - h.at < 10 * 60_000 ? h.models : null; // 이번에 못 받았으면 지난 목록(낡음)도 안 씀(리뷰)
}

// ── 에이전트 ────────────────────────────────────────────────────────
function wire(): Promise<void> {
  g.wiring ??= wireOnce().catch((e) => { g.wiring = undefined; throw e; }); // 실패하면 다음 보내기 때 다시(리뷰: 영영 안 붙던 문제)
  return g.wiring;
}
async function wireOnce() {
  const sna = await getSnaClient();
  sna.agent.onEvent(({ session, cursor, event, isHistory }) => {
    if (isHistory) return;
    const c = g.chats.get(g.bySid.get(session) ?? "");
    if (!c) return;
    if (!takeCursor(c, cursor)) return; // #1358 다시 붙을 때 받은 것 중 이미 접은 건 건너뜀
    const wasBusy = c.tl.busy;
    let ev = event as Record<string, unknown>;
    if (ev.type === "init") { const cc = (ev.data as { sessionId?: unknown } | undefined)?.sessionId; if (typeof cc === "string" && cc !== c.cc) { c.cc = cc; persist(c); } }
    if (c.stopping && ev.type === "error") ev = { type: "interrupted" };
    if (ev.type === "complete" || ev.type === "interrupted" || ev.type === "error") c.stopping = false;
    const r = applyEvent(c.tl, ev, saveImage);
    if ((!c.replaying || !BACKFILLED.has(c.provider)) && !isBotHome(c.root)) observeChat(c.id, c.cwd, AGENT_ID[c.provider], ev); // 캐치업 실시간 해설(터미널과 같은 narrate). 다시 붙어 받은 지난 이벤트는 백필이 CLI 기록을 읽는 AI만 건너뜀(리뷰)
    for (const i of r.changed) emit(c.id, { type: "item", i, item: c.tl.items[i] });
    if (r.delta) emit(c.id, { type: "delta", streaming: c.tl.streaming });
    if (wasBusy !== c.tl.busy) { if (!c.tl.busy) { c.idleAt = Date.now(); ownFiles(c); } emit(c.id, { type: "busy", busy: c.tl.busy }); }
    if (wasBusy && !c.tl.busy && !c.origin) limitCut(c); // #1467 사람이 모는 채팅만(봇 실행 대화는 자동화가 다시 돌림)
    if (r.changed.length) persist(c);
  });
  // Codex(SNA 승인 흐름) — 정책으로 바로 답하거나 채팅 카드로 사람에게
  sna.agent.onPermissionRequest(({ session, request }) => {
    const c = g.chats.get(g.bySid.get(session) ?? "");
    if (!c) return;
    if (c.pending.size) { // SNA 응답엔 요청 id가 없어 먼저 온 카드가 우선 — 겹친 요청은 거절(매달리지 않게, 리뷰). 말없이 거절되지 않게 한 줄 남김(#1451)
      void sna.agent.respondPermission(session, false).catch(() => {});
      const { tool } = fromAgentRequest((request ?? {}) as Record<string, unknown>);
      pushItem(c, { k: "note", title: "", text: String(tool || "tool"), at: Date.now(), tone: "warn", code: "permBusy" }); c.updatedAt = Date.now(); persist(c);
      return;
    }
    const { tool, input } = fromAgentRequest((request ?? {}) as Record<string, unknown>);
    void ask(c, tool, input).then((ok) => sna.agent.respondPermission(session, ok)).catch(() => {});
  });
  await sna.agent.subscribePermissions().catch(() => {});
  // #1358 SNA 클라이언트는 끊겼다 붙으면 번호 없이 다시 구독함(그 사이 이벤트 빠짐) → 우리가 마지막 번호부터 다시 구독
  sna.onConnectionStatus((st) => {
    if (st !== "connected") return;
    for (const c of g.chats.values()) if (c.sid && g.subscribed.has(c.sid)) { const sid = c.sid; void sna.agent.getStatus(sid).catch(() => undefined).then((st) => sna.agent.subscribe(sid, sinceOf(c, st?.eventCount))).catch(() => {}); } // 앱이 켜져 있던 동안 끊김 — 백필이 안 덮으니 지난 이벤트도 실시간 해설(리뷰)
  });
}

// 번호를 아는 채팅만 since로(0을 주면 SNA가 DB 기록 전체를 다른 번호 체계로 다시 보내 겹침) — 번호 없는 옛 채팅은 지금부터만
// SNA는 최근 500개만 들고 있고, since가 그보다 오래되면 받은 이벤트에 번호를 어긋나게 붙임(리뷰) → 간격이 크면 지금부터만 받고 번호를 서버 값으로 맞춤
const BUF = 450;
function sinceOf(c: Chat, eventCount?: number) {
  if (c.cur === undefined) return undefined; // 0도 아는 번호(리뷰)
  if (eventCount !== undefined && (eventCount - c.cur > BUF || eventCount < c.cur)) { c.cur = eventCount; return undefined; } // 서버 번호가 내 것보다 작음 = 번호가 처음부터 다시 셈 → 내 번호를 맞춤(안 그러면 새 이벤트를 전부 중복으로 버림, 리뷰)
  return { since: c.cur };
}

// #1358 앱(Next)이 다시 뜨면 — 저장된 채팅 중 SNA 세션이 아직 살아 있는 것(앱이 닫힌 동안에도 일함)에 붙어 그동안의 이벤트를 받아 접음.
// 한계: SNA는 세션마다 최근 이벤트 500개만 들고 있어 그보다 많이 쌓였으면 앞부분은 화면에 안 채워짐(대화 자체·캐치업 기록은 남음).
async function reattach(root: string) {
  const mine = [...g.chats.values()].filter((c) => c.root === root && c.sid && !c.handedOff);
  if (!mine.length) return;
  await wire();
  const sna = await getSnaClient();
  for (const c of mine) {
    const sid = c.sid!, b0 = c.bg ?? 0;
    const st = await sna.agent.getStatus(sid).catch(() => null);
    // #1535 답하던 중 꺼진 세션(완전히 종료·재부팅) — 멈췄다고 표시. 못 물었거나(null) 묻는 사이 새로 보냈으면 안 붙임
    if (st && !st.alive && c.sid === sid && !c.tl.busy && !c.starting && (c.bg ?? 0) === b0 && turnCut(c.tl.items, st.lastMessage?.kind)) { pushItem(c, { k: "stopped" }); persist(c); }
    if (!st?.alive) { c.idleAt ??= Date.now(); continue; } // 꺼진 세션 — 다음 보내기 때 이어 시작(ensureAgent)
    if (!g.subscribed.has(sid)) { g.subscribed.add(sid); c.replaying = (c.replaying ?? 0) + 1; await sna.agent.subscribe(sid, sinceOf(c, st.eventCount)).catch(() => { g.subscribed.delete(sid); }).finally(() => { c.replaying = (c.replaying ?? 1) - 1; }); } // 지난 이벤트는 구독 응답 전에 옴
    const g0 = c.bg ?? 0, cur0 = c.cur;
    const now = await sna.agent.getStatus(sid).catch(() => null); // 바쁨은 구독(지난 이벤트 접기)이 끝난 뒤 상태로
    if (now && !c.starting && (c.bg ?? 0) === g0 && c.cur === cur0) setBusy(c, now.agentStatus === "busy"); // 묻는 사이 이벤트·보내기로 바뀌었으면 그쪽이 최신(옛 값으로 덮지 않게, 리뷰)
    if (!c.tl.busy) c.idleAt ??= Date.now();
    persist(c);
    // Codex 등(SNA 승인 흐름): 앱이 닫힌 동안 들어와 SNA가 붙잡고 있는 권한 요청 → 카드로 되살림(Claude는 훅이 다시 물어 옴)
    if (c.provider !== "claude-code" && !c.pending.size) {
      const { pending } = await sna.agent.getPendingPermissions(sid).catch(() => ({ pending: [] as { request: Record<string, unknown> }[] }));
      const p = pending[0];
      if (p && !c.pending.size) { const { tool, input } = fromAgentRequest((p.request ?? {}) as Record<string, unknown>); void ask(c, tool, input).then((ok) => sna.agent.respondPermission(sid, ok)).catch(() => {}); }
    }
  }
}

const unattended = (c: Chat) => c.origin === "automation" || c.origin === "request";
const UNATTENDED_REASON = "No one is watching this run, so actions that need approval are refused. Do what you can without it, and say in your answer what you needed and why.";
// 정책 → 허용이면 바로, 아니면 채팅에 카드(최대 10분, 넘으면 거절). 채팅은 사람이 직접 모는 자리라 Crew의 '사람만'(push 등)도 묻기로.
function ask(c: Chat, tool: string, input: Record<string, unknown>): Promise<boolean> { return askWhy(c, tool, input).then((r) => r.ok); }
// #1469 Claude가 묻는 질문·계획 승인 — 정책·전부 허용 모드로 넘기지 않고 늘 사람에게(답·승인이 곧 결과)
const askKind = (c: Chat, tool: string): "question" | "plan" | undefined => (c.provider !== "claude-code" ? undefined : tool === "AskUserQuestion" ? "question" : tool === "ExitPlanMode" ? "plan" : undefined);
// ok + 사람이 적은 거절 이유(#1465) + 질문 답(#1469)
// 카드용 입력 — 질문은 읽어 낸 질문만, 계획은 계획 글만(상한 4만 자) 담은 온전한 JSON
const askInput = (kind: "question" | "plan", input: Record<string, unknown>) => JSON.stringify(kind === "question" ? { questions: parseQuestions(input) } : { plan: String(input.plan ?? "").slice(0, PLAN_MAX) });
const PLAN_MAX = 40_000;
const QUESTION_TOO_BIG = `Too many or too long questions to show (at most ${ASK_MAX.questions} questions, ${ASK_MAX.options} options each, ${ASK_MAX.text} characters per question, ${ASK_MAX.label} per option label). Ask again within these limits.`;
type AskResult = { ok: boolean; why?: string; answers?: Answers };
function askWhy(c: Chat, tool: string, input: Record<string, unknown>): Promise<AskResult> {
  const res0 = (ok: boolean) => Promise.resolve({ ok });
  const kind = askKind(c, tool);
  // #1406 자동화 실행 대화(지켜보는 사람 없음, 외부 글을 읽음)는 자동화를 만들·바꾸·돌리지 못함 — 지시문 문구만으론 못 믿음(리뷰)
  // 한계: Claude 훅·권한 요청을 거치는 도구만. 권한을 안 묻고 MCP를 부르는 AI는 지시문만 지킴.
  if ((c.origin === "automation" || c.origin === "request") && /(bot_automation_(add|set|remove|run)|bot_offer)$/.test(tool)) return res0(false); // #1426 새 봇 제안도(주인이 안 보는 대화) // #1424 요청 대화도(남이 쓴 글로 움직임)
  if (isBotHome(c.root) && !mcpAllowed(tool, readMcp(basename(c.root)))) return res0(false); // #1440 봇별 MCP 허용 목록 — 전부 허용 모드보다 먼저, 묻지 않고 거절
  if (kind === "question" && (unattended(c) || c.origin === "look" || c.origin === "slack")) return res0(false); // 답할 사람 없음 — 이유(스스로 정하고 적으라)는 훅 답으로
  if (kind === "plan" && (unattended(c) || c.origin === "look" || c.origin === "slack")) return res0(true); // 지켜보는 사람 없는 대화는 계획 모드로 안 돎 — 예전처럼 통과
  if (kind === "question" && askTooBig(input)) return Promise.resolve({ ok: false, why: QUESTION_TOO_BIG });
  if (kind === "plan" && String(input.plan ?? "").length > PLAN_MAX) return Promise.resolve({ ok: false, why: `The plan is too long to show in full (over ${PLAN_MAX} characters). Shorten it and call ExitPlanMode again.` }); // 끝을 못 본 채 승인하지 않게(리뷰)
  if (c.origin === "look") return res0(readOnlyAllowed(tool, input)); // #1414 둘러보기 = 읽기만(묻지도 않음 — 지켜보는 사람 없음)
  if (c.origin === "slack") return res0(slackAllowed(tool, input, c.root)); // #1434 Slack 요청 = 봇 폴더 읽기·할 일 목록만(답이 Slack에 올라감, 리뷰) // #1414 둘러보기 = 읽기만(묻지도 않음 — 지켜보는 사람 없음)
  if (!kind && c.mode === "full") return res0(true); // 전부 허용 모드
  if (!kind && decide(tool, input, c.cwd, readPerms()) === "allow") return res0(true);
  if (unattended(c)) return res0(false); // #1453 자동화·요청 대화는 지켜보는 사람이 없어 카드가 10분 매달렸다 거절됨 → 바로 거절(이유는 훅 답으로 — 결과에 적게)
  const permId = randomUUID();
  const i = pushItem(c, { k: "perm", id: permId, tool, input: kind ? askInput(kind, input) : JSON.stringify(input).slice(0, 2000), state: "pending", ...(kind ? { kind } : {}) }); // 질문·계획은 카드에 통째로 — 잘라도 읽히는 JSON으로(리뷰)
  persist(c);
  const qs = kind === "question" ? parseQuestions(input) : [];
  return new Promise<AskResult>((res) => {
    const timer = setTimeout(() => done(false), 10 * 60_000);
    const done = (ok0: boolean, why?: string, raw?: unknown) => {
      clearTimeout(timer);
      c.pending.delete(permId);
      const answers = ok0 && kind === "question" ? pickAnswers(qs, raw) : null;
      const ok = kind === "question" ? !!answers : ok0; // 답 없는 '답하기'는 건너뛰기와 같음(빈 답으로 도구가 돌지 않게)
      const it = c.tl.items[i];
      if (it?.k === "perm" && it.id === permId) { setItem(c, i, { ...it, state: ok ? "allowed" : "denied", ...(!ok && why ? { why } : {}), ...(answers ? { answers } : {}) }); persist(c); }
      if (ok && kind === "plan" && c.mode === "plan") { // 계획 승인 = 기본 모드로(다음 시작도), SNA 쪽 모드도 맞춤(리뷰)
        c.mode = "default"; persist(c, true);
        const sid = c.sid;
        if (sid) void getSnaClient().then((sna) => sna.agent.setPermissionMode(sid, permModeOf(c))).catch(() => {});
      }
      if (!ok && why && c.provider !== "claude-code") { (c.declined ??= []).push(`${tool}: ${why}`); persist(c); } // 다른 AI는 다음 메시지 앞에
      res({ ok, ...(!ok && why ? { why } : {}), ...(answers ? { answers } : {}) });
    };
    c.pending.set(permId, done);
  });
}
export function answerPermission(root: string, id: string, permId: string, allow: boolean, why?: string, answers?: unknown): boolean {
  const c = g.chats.get(id);
  const done = c?.root === root ? c.pending.get(permId) : undefined;
  if (!done) return false;
  done(allow, why?.trim().slice(0, 2000) || undefined, answers);
  return true;
}
// Claude 훅 창구 — 탭마다 무작위 토큰으로만 통과
export async function hookDecision(id: string, token: string, tool: string, input: Record<string, unknown>): Promise<{ decision: "allow" | "deny"; reason?: string; updatedInput?: Record<string, unknown> }> {
  const c = g.chats.get(id) ?? findChat(id); // #1358 앱이 다시 뜬 직후엔 그 레포 채팅을 아직 안 읽었을 수 있음(읽기는 레포를 열 때) — 훅이 먼저 오면 찾아 읽음
  if (!c || c.token !== token) return { decision: "deny", reason: "unknown chat" };
  const r = await askWhy(c, tool, input);
  if (r.ok) return r.answers ? { decision: "allow", updatedInput: { ...input, answers: r.answers } } : { decision: "allow" }; // #1469 질문 답은 도구 입력에 실어 CLI가 결과로 돌려줌
  const kind = askKind(c, tool);
  if (kind === "question" && (unattended(c) || c.origin === "look" || c.origin === "slack")) return { decision: "deny", reason: UNATTENDED_QUESTION }; // 아무도 못 본 질문 — "사용자가 건너뜀"이라 하지 않게
  if (unattended(c)) return { decision: "deny", reason: UNATTENDED_REASON };
  if ((kind === "plan" && String(input.plan ?? "").length > PLAN_MAX) || (kind === "question" && askTooBig(input))) return { decision: "deny", reason: r.why! };
  if (kind === "plan") return { decision: "deny", reason: r.why ? `The user asked you to keep planning and said:\n${r.why}` : "The user asked you to keep planning. Revise the plan and call ExitPlanMode again." };
  if (kind === "question") return { decision: "deny", reason: r.why ? `The user skipped your question and said:\n${r.why}` : "The user skipped your question. Decide yourself, and say what you assumed." };
  return { decision: "deny", reason: r.why ? `The user denied this action and said: ${r.why}` : "The user denied this action" }; // #1465 사람이 적은 이유
}
const UNATTENDED_QUESTION = "No one is watching this run, so no one can answer questions. Decide yourself, and say in your answer what you assumed and why.";

// 채팅 id로 저장 파일을 찾아 그 레포 채팅을 읽음(훅이 화면보다 먼저 올 때)
function findChat(id: string): Chat | undefined {
  if (!ID_RE.test(id)) return undefined;
  let dirs: string[] = [];
  try { dirs = readdirSync(baseDir()); } catch { return undefined; }
  for (const d of dirs) {
    try { const j = JSON.parse(readFileSync(join(baseDir(), d, `${id}.json`), "utf8")); if (typeof j.root === "string") { load(j.root); return g.chats.get(id); } } catch { /* 이 폴더엔 없음 */ }
  }
  return undefined;
}

const safeOrigin = (o: string) => (/^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.test(o) ? o : `http://127.0.0.1:${Number(process.env.PORT) || 59720}`);

// #1472 봇이 이번 턴에 스스로 고친 ABOUT.md·MEMORY.md는 가진 것으로(다음 메시지에 자기 글을 다시 싣지 않게).
// 고친 것 = 파일 고치기 도구가 그 봇 폴더의 그 파일을 가리킴(다른 봇·다른 폴더의 같은 이름은 아님).
// 한계: 턴이 끝날 때 디스크를 읽음 — 그 턴 동안 바깥에서도 같은 파일을 바꿨으면 그 바뀜은 못 알림. 셸 명령으로 고친 건 못 알아봐 다음 메시지에 한 번 더 실림(손해 없음).
function ownFiles(c: Chat) {
  if (!c.bf || !isBotHome(c.root)) return;
  const touched = (f: string) => touchedOwn(c.tl.items, c.root, c.cwd, f);
  const a = touched("ABOUT.md"), m = touched("MEMORY.md");
  if (!a && !m) return;
  const now = botFilesNow(c.root).bf;
  c.bf = { ...c.bf, a: a ? now.a : c.bf.a, m: m ? now.m : c.bf.m };
  persist(c);
}
// 살아 있는 에이전트 확보 — 없으면(첫 보내기·앱 재시작 뒤) SNA 세션을 만들거나 저장된 대화로 이어 시작.
function ensureAgent(c: Chat, origin: string): Promise<void> {
  c.starting ??= ensureAgentOnce(c, origin).finally(() => { c.starting = undefined; }); // 겹친 보내기는 같은 시작을 기다림(리뷰)
  return c.starting;
}
async function ensureAgentOnce(c: Chat, origin: string) {
  await wire();
  const sna = await getSnaClient();
  const isClaude = c.provider === "claude-code";
  // #1401 봇 대화(root = 봇 폴더) — 시작 때마다 정체성·기억을 새로 읽어 지시문으로 덧붙임. 봇 답이 아직 없으면 첫 실행 규칙도.
  // 한계: 대화 중 바뀐 기억은 다음 시작(새 대화·앱 재시작)부터. 생각 강도 바꾸기(restart)는 SNA가 시작 설정을 이어 받는다고 봄(직접 확인 안 함).
  // 첫 실행 규칙은 사람과의 첫 대화에만 — 자동화 실행 대화엔 안 붙임, 노트(#1406)는 봇 답이 아님
  const files = isBotHome(c.root) ? botFilesNow(c.root) : null; // #1472 지시문과 지문을 같은 한 번 읽기로(사이에 바뀐 걸 놓치지 않게, 리뷰)
  const system = files ? botSystemPrompt(c.root, !c.origin && c.tl.items.every((i) => i.k === "user" || i.k === "note"), c.cwd, files) : undefined;
  const config = {
    provider: c.provider, model: c.model || defaultModel(c.provider), cwd: c.cwd,
    ...(system ? { appendSystemPrompt: system } : {}),
    permissionMode: permModeOf(c),
    ...(c.effort !== undefined ? { reasoningLevel: c.effort as 0 | 1 | 2 | 3 | 4 | 5 } : {}),
    ...(isClaude ? { providerOptions: { settings: { hooks: { PreToolUse: [{ matcher: ".*", hooks: [{ type: "command", command: `node "${hookPath()}" --url=${safeOrigin(origin)} --run=${c.id} --token=${c.token}`, timeout: 900 }] }] } } } } : {}),
    // Codex: 작업 폴더마다 로그인 복사본을 만들면 리프레시 토큰이 서로 깨짐 → 사용자 CODEX_HOME 공유(Crew #1108과 같은 이유)
    ...(c.provider === "codex" ? { configDir: process.env.CODEX_HOME?.trim() || join(homedir(), ".codex") } : {}),
  };
  if (isClaude) { mkdirSync(baseDir(), { recursive: true }); writeFileSync(hookPath(), chatHookSrc(HOOK_SRC)); }
  if (c.sid) {
    let st = await sna.agent.getStatus(c.sid).catch(() => null);
    if (!st) st = await sna.agent.getStatus(c.sid).catch(() => null); // 잠깐 못 물은 것일 수 있어 한 번 더
    if (!st) throw new Error("chat agent status unavailable — try again"); // 모름을 "꺼짐"으로 보면 살아 있는 대화 옆에 둘째 에이전트가 뜸(리뷰)
    if (st.alive) { const sid = c.sid; if (!g.subscribed.has(sid)) { g.subscribed.add(sid); c.replaying = (c.replaying ?? 0) + 1; await sna.agent.subscribe(sid, sinceOf(c, st.eventCount)).catch((e) => { g.subscribed.delete(sid); throw e; }).finally(() => { c.replaying = (c.replaying ?? 1) - 1; }); } return; } // 앱이 꺼진 동안 쌓인 것 — 다시 붙기와 같게(리뷰) // 서버만 다시 뜬 경우 — 살아 있는 세션 구독부터
    g.bySid.delete(c.sid); c.sid = undefined;
  }
  // 앱 재시작 뒤(에이전트 없음) — 새 SNA 세션. Claude는 CLI 대화 id로 이어 시작(--resume, 실측: SNA resume은 맥락이 안 이어짐).
  // 한계: Claude 말고는 이어 시작이 없어 맥락이 처음부터(화면 기록은 남음).
  if (files) c.bf = files.bf; // 새 세션 지시문에 이 파일이 들어감(생각 강도 restart는 대화를 이어 가므로 그대로 둠)
  const { sessionId } = await sna.sessions.create({ label: `chat:${c.title.slice(0, 40) || c.id.slice(0, 8)}`, cwd: c.cwd, meta: { mustardChat: true, root: c.root, chatId: c.id } });
  c.sid = sessionId; c.cur = undefined; g.bySid.set(sessionId, c.id); // 새 세션은 이벤트 번호가 처음부터
  persist(c, true);
  await sna.agent.subscribe(sessionId); g.subscribed.add(sessionId);
  // #1469 --permission-prompt-tool stdio = 헤드리스 CLI에서도 질문 도구(AskUserQuestion)가 켜짐(실측: 없으면 도구 자체가 없음). 답·허락은 늘 훅이 먼저 정해 실제 stdio로 묻는 일은 없음.
  // 한계: 훅이 아무 결정도 안 내면 CLI가 stdio로 묻고 SNA는 그 물음에 답하지 않아 멈춤 — 훅은 실패해도 늘 거절을 내도록 짜여 있음.
  const extraArgs = isClaude ? ["--permission-prompt-tool", "stdio", ...(c.cc ? ["--resume", c.cc] : [])] : [];
  await sna.agent.start(sessionId, { ...config, ...(extraArgs.length ? { extraArgs } : {}), meta: { mustardChat: true, chatId: c.id } });
}

// 보내기 — 일하는 중에 보내도 됨(실측: 같은 턴에 이어 붙음). 이미지는 저장해 화면에 보이고 에이전트에도 같이 감.
export async function sendChat(root: string, id: string, text: string, images: { base64: string; mime: string }[], origin: string, autoContinue?: boolean): Promise<{ ok: boolean; error?: string; kept?: true }> { // kept = 실패했지만 글은 대화에 남음(화면이 대기열로 되돌리지 않게, #1505)
  load(root);
  const c = g.chats.get(id);
  if (!c || c.root !== root) return { ok: false, error: "unknown chat" };
  if (quitting()) return { ok: false, error: "quitting" };
  if (c.handedOff) return { ok: false, error: "handed-off" }; // 터미널에서 이어 하는 중 — 같은 기록 파일에 둘이 쓰면 꼬임
  if (autoContinue !== undefined) c.noCont = !autoContinue;
  const hid = stripHidden(text); text = hid.text;
  if (hid.removed && !text.trim() && !images.length) return { ok: false, error: "hidden-only" }; // 숨은 문자뿐이면 안 보냄(리뷰: 빈 글이 "(image)"로 가던 것) // #1465 사람 눈에 안 보이는 문자(밖에서 온 글에 숨은 지시) 빼기 — 채팅·Slack·봇 요청·자동화 전부 여기로
  const ids = images.map((im) => saveImage(im.base64, im.mime)).filter(Boolean);
  pushItem(c, { k: "user", text, ...(ids.length ? { images: ids } : {}) });
  if (hid.removed) pushItem(c, { k: "note", title: "", at: Date.now(), code: "hidden", text: String(hid.removed) });
  // #1406 봇 Home Chat — 지난 메시지 뒤에 온 자동화 결과를 이번 메시지 앞에 한 번 실어 봇에게(화면엔 노트로 이미 보임)
  c.updatedAt = Date.now(); c.archived = false;
  if (!c.title) c.title = text.replace(/\s+/g, " ").trim().slice(0, 40) || "image";
  setBusy(c, true);
  try { persist(c, true); } catch (e) { const why = String((e as Error)?.message ?? e).slice(0, 400); pushItem(c, { k: "error", text: why }); setBusy(c, false); return { ok: false, error: why, kept: true }; } // 디스크 꽉 참 등 — 글은 이미 대화에 있으니 못 보냈다는 줄을 같이 남김
  let pre: ReturnType<typeof takeResultHeader> = null;
  const taken = c.declined ?? []; c.declined = undefined; if (taken.length) (c.declinedSending ??= new Set()).add(taken); // #1465 거절 이유는 기다리기 전에 꺼냄 — 겹친 보내기가 같은 이유를 두 번 싣지 않게(리뷰). 실패하면 되돌림
  try {
    if (isBotHome(c.root) && !c.origin) { // try 안 — 어디서 실패해도 catch가 release(리뷰). #1424 봇끼리 요청·알림도 같이
      const hs = [takeResultHeader(c.root), takeRequestHeader(c.root)].filter((h) => h !== null); // 자동화 결과·다른 봇 요청도 밖에서 온 글 — 숨은 문자 뺌(리뷰 #1465)
      pre = hs.length ? { text: stripHidden(hs.map((h) => h.text).join("")).text, mark: () => hs.forEach((h) => h.mark()), release: () => hs.forEach((h) => h.release()) } : null;
    }
    await ensureAgent(c, origin);
    if (quitting()) throw new Error("quitting"); // 띄우는 사이 끄기 시작(#1535) — 멈춤은 settleForQuit이 이미 붙임. 보내지 않고 실었던 것만 되돌림
    const files = isBotHome(c.root) ? botFilesNow(c.root) : null; // #1472 대화 중 바뀐 기억·정체성(시작 직후면 같아서 빈 글)
    const note = files ? botFilesNote(c.bf, c.cwd !== c.root ? { ...files, bf: { ...files.bf, r: c.bf?.r } } : files) : ""; // 레포 대화는 일하는 폴더가 따로 있음 — 기본 레포 바뀜은 안 알림(#1505)
    const dec = taken.length ? `[Mustard: the user declined ${taken.length === 1 ? "an action" : "actions"} and said:]\n${taken.join("\n")}\n\n` : ""; // #1465
    await (await getSnaClient()).agent.send(c.sid!, note + dec + (pre?.text ?? "") + (text || "(image)"), images.length ? { images: images.map((im) => ({ base64: im.base64, mimeType: im.mime })) } : undefined);
    if (files && note) { c.bf = files.bf; persist(c); }
    if (taken.length) { c.declinedSending?.delete(taken); persist(c); }
    pre?.mark(); // 보낸 뒤에만 "보냄" — 보내기가 실패하면 다음 메시지에 다시 실림(리뷰)
    return { ok: true };
  } catch (e) {
    pre?.release();
    if (taken.length) { c.declinedSending?.delete(taken); c.declined = [...taken, ...(c.declined ?? [])]; } // 못 보냈으면 다음에 다시
    const why = String((e as Error)?.message ?? e).slice(0, 400);
    if (!quitting()) pushItem(c, { k: "error", text: why });
    setBusy(c, false); persist(c, quitting()); // 끄는 중이면 바로 저장
    return { ok: false, error: why, kept: true };
  }
}

// ── #1467 사용 한도가 풀리면 이어가기 ─────────────────────────────────
// 턴이 한도 줄로 끝나면 노트(code cont, text = 리셋 시각)를 남기고 그 시각 1분 뒤 같은 대화에 이어서 하라고 보냄.
// 노트 글 = "시각"(기다림) · "시각:off"(사람이 안 함) · "시각:sent"(보냄). 그 뒤 사람이 뭘 보냈으면 기다림 끝.
// 한계: 레포를 열어 채팅을 읽어야 시계가 다시 걸림(앱을 다시 켠 뒤). 하루 넘게 지난 건 손으로.
const DAY = 86_400_000;
function activeCont(c: Chat): { i: number; at: number } | null {
  const items = c.tl.items, u = items.findLastIndex((it) => it.k === "user");
  const i = items.findLastIndex((it) => it.k === "note" && it.code === "cont");
  if (i < 0 || i < u) return null;
  const it = items[i] as Extract<ChatItem, { k: "note" }>;
  return /^\d+$/.test(it.text) ? { i, at: Number(it.text) } : null;
}
function limitCut(c: Chat) {
  const items = c.tl.items, u = items.findLastIndex((it) => it.k === "user"), now = Date.now();
  for (let k = items.length - 1; k > u; k--) {
    const it = items[k];
    if (it.k === "note" && it.code === "cont") return; // 이미 걸어 둠
    if (it.k !== "text" && it.k !== "error") continue;
    const at = limitResetAt(it.text, now); // 턴의 마지막 글 하나만 봄(앞 글에 인용된 줄로 오인하지 않게, 리뷰)
    if (at) { pushItem(c, { k: "note", title: "", at: now, code: "cont", text: c.noCont ? `${at}:off` : String(at) }); persist(c); armCont(c); }
    return;
  }
}
function armCont(c: Chat) {
  const m = (g.cont ??= new Map());
  clearTimeout(m.get(c.id)); m.delete(c.id);
  const a = activeCont(c);
  if (!a) return;
  if (Date.now() - a.at > DAY) { offCont(c, a); return; } // 너무 지남 — 손으로(카드가 계속 기다린다고 하지 않게, 리뷰)
  m.set(c.id, setTimeout(() => void fireCont(c.id), Math.min(Math.max(1000, a.at + 60_000 - Date.now()), 2 ** 31 - 1)));
}
async function fireCont(id: string) {
  g.cont?.delete(id);
  if (quitting()) { (g.cont ??= new Map()).set(id, setTimeout(() => void fireCont(id), 11_000)); return; } // 끄는 중(#1535) — 카드는 기다림 그대로, 다음에 켜면 load가 다시 검(리뷰: "안 함"으로 굳지 않게)
  const c = g.chats.get(id);
  const a = c ? activeCont(c) : null;
  if (!c || !a || c.archived || c.handedOff || c.tl.busy) return;
  setItem(c, a.i, { ...(c.tl.items[a.i] as Extract<ChatItem, { k: "note" }>), text: `${a.at}:sent` });
  persist(c);
  const r = await sendChat(c.root, c.id, CONTINUE_MESSAGE, [], "").catch(() => ({ ok: false })); // 저장 실패 등으로 던져도 카드는 '안 함'으로(리뷰)
  if (!r.ok) { const n = c.tl.items[a.i]; if (n?.k === "note" && n.code === "cont") { setItem(c, a.i, { ...n, text: `${a.at}:off` }); persist(c); } } // 못 보냈으면 보냈다고 하지 않음(리뷰)
}
function offCont(c: Chat, a: { i: number; at: number }) {
  setItem(c, a.i, { ...(c.tl.items[a.i] as Extract<ChatItem, { k: "note" }>), text: `${a.at}:off` });
  persist(c);
}
export function cancelCont(root: string, id: string): boolean {
  const c = g.chats.get(id);
  const a = c?.root === root ? activeCont(c) : null;
  if (!c || !a) return false;
  clearTimeout(g.cont?.get(id)); g.cont?.delete(id);
  offCont(c, a);
  return true;
}

// #1535 완전히 종료 직전 — 답하던 채팅의 쓰던 글을 굳히고 멈춤을 붙여 바로 저장(조각 글은 SNA 기록에 없어 지금 아니면 사라짐).
// 화면엔 안 알림: 바쁨이 풀렸다고 하면 대기열의 다음 말이 끄는 도중에 나감. 뒤늦게 오는 이벤트(에이전트가 죽으며 내는 오류)는 연결을 끊어 버림.
const quitting = () => Date.now() - (g.quitAt ?? 0) < 10_000;
export function settleForQuit(): number {
  let n = 0; g.quitAt = Date.now();
  for (const c of g.chats.values()) {
    if (!c.tl.busy) continue;
    if (c.sid) g.bySid.delete(c.sid);
    applyEvent(c.tl, { type: "interrupted" }, saveImage);
    try { persist(c, true); n++; } catch { /* 디스크 문제 — 다음에 켤 때 reattach가 표시 */ }
  }
  return n;
}

export async function stopChat(root: string, id: string): Promise<boolean> {
  const c = g.chats.get(id);
  if (!c || c.root !== root) return false;
  denyAll(c);
  if (c.tl.busy) c.stopping = true;
  const r = c.sid ? await (await getSnaClient()).agent.interrupt(c.sid).catch(() => null) : null;
  if (!r || r.status === "no_session") { if (c.tl.busy) { c.stopping = false; pushItem(c, { k: "stopped" }); setBusy(c, false); persist(c); } } // 에이전트가 없으면 멈춤 이벤트가 안 옴 — 직접 표시
  return true;
}
