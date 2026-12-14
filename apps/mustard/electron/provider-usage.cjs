// Claude·Codex 구독 사용 한도(세션/주간/Fable) 조회(#735).
// 로컬 크레덴셜(accessToken)을 읽어 각 provider의 usage 엔드포인트를 호출한다.
// per-request 토큰이 아니라 "한도 윈도우 %·리셋 시간". main에서만(파일 접근·CORS 회피). 토큰은 읽기만.
const { readFile, realpath } = require("node:fs/promises");
const { homedir, userInfo } = require("node:os");
const { createHash } = require("node:crypto");
const { join } = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { net } = require("electron");
const execFileAsync = promisify(execFile);
const agentCli = require("./agent-cli.cjs");

const CLAUDE_OAUTH_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const TIMEOUT_MS = 10_000;

// resets_at 단위 판별: >1e10이면 이미 ms epoch, 아니면 초 epoch(×1000).
// 0·음수·2000년 이전은 "모름"(null) — 1970년 날짜·"지금 리셋"으로 보이지 않게(#1447)
const MIN_TS = Date.UTC(2000, 0, 1);
function parseResetTs(v) {
  const sane = (ms) => (Number.isFinite(ms) && ms >= MIN_TS ? ms : null);
  if (typeof v === "number") return Number.isFinite(v) ? sane(v > 1e10 ? v : v * 1000) : null;
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n) && String(v).trim() !== "") return sane(n > 1e10 ? n : n * 1000);
  return sane(new Date(v).getTime());
}

function resetLabel(ts) {
  if (ts == null) return null;
  try {
    const d = new Date(ts);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    return d.toLocaleDateString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
  } catch {
    return null;
  }
}

// 다양한 필드명(utilization/used_percentage/used_percent, resets_at/reset_at) 수용.
function mapWindow(raw, windowMinutes) {
  if (!raw || typeof raw !== "object") return null;
  const pct =
    typeof raw.utilization === "number" ? raw.utilization
    : typeof raw.used_percentage === "number" ? raw.used_percentage
    : typeof raw.used_percent === "number" ? raw.used_percent
    : null;
  if (pct == null) return null;
  const resetsAt = parseResetTs(raw.resets_at ?? raw.reset_at);
  return { usedPercent: Math.min(100, Math.max(0, pct)), windowMinutes, resetsAt, resetLabel: resetLabel(resetsAt) };
}

// Retry-After — 초 또는 HTTP 날짜. 못 읽거나 음수면 null(#1444 리뷰)
function retryAfterSec(v) {
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n)) return n > 0 ? n : null;
  const at = Date.parse(v);
  return Number.isFinite(at) && at > Date.now() ? Math.ceil((at - Date.now()) / 1000) : null;
}

// Electron net.fetch — main에서 OS 프록시/인증서 스택 사용(Node 전역 fetch보다 견고). app ready 후 호출됨.
async function fetchJson(url, headers) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await net.fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) return { error: `http-${res.status}`, retryAfter: retryAfterSec(res.headers?.get?.("retry-after")) };
    return { data: await res.json() };
  } catch {
    return { error: "network" };
  } finally {
    clearTimeout(timer);
  }
}

function extractClaudeAccessToken(raw) {
  return extractClaudeCred(raw)?.token ?? null;
}
// 토큰 + 만료 시각(expiresAt, ms) — 만료 여부로 파일·키체인 중 고름(#1444)
function extractClaudeCred(raw) {
  try {
    const o = JSON.parse(raw)?.claudeAiOauth;
    const tok = o?.accessToken;
    return typeof tok === "string" && tok.trim() ? { token: tok, expiresAt: typeof o.expiresAt === "number" ? o.expiresAt : null } : null;
  } catch {
    return null;
  }
}

// Claude 설정 폴더(CLAUDE_CONFIG_DIR) — 앱 환경 먼저, 없으면 로그인 셸 값(Finder로 띄우면 앱 환경에 없음, #1447)
const claudeConfigDir = () => process.env.CLAUDE_CONFIG_DIR?.trim() || agentCli.shellVars.claudeConfigDir || null;
// 키체인 서비스 이름 — Claude 2.1+는 설정 폴더를 바꾸면 이름 뒤에 폴더 경로(NFC) sha256 앞 8자를 붙임.
// 규칙은 참고 제품의 키체인 읽기와 같게(적힌 경로 그대로 + 심볼릭 링크면 실제 경로도 시도) — 실제 Claude가 쓰는 이름과 대조는 못 해 봄(한계)
const KC_SERVICE = "Claude Code-credentials";
const kcService = (dir) => (dir ? `${KC_SERVICE}-${createHash("sha256").update(dir.normalize("NFC")).digest("hex").slice(0, 8)}` : KC_SERVICE);
// 계정 이름 — 영문·숫자·._- 밖(SSO 이메일 등)이면 Claude가 쓰는 대체 이름
function kcAccount() {
  let u = process.env.USER || process.env.USERNAME || "";
  if (!u) { try { u = userInfo().username; } catch { /* 없음 */ } }
  return /^[a-zA-Z0-9._-]+$/.test(u) ? u : "claude-code-user";
}

// macOS는 Claude Code 크레덴셜을 키체인에 저장 — 설정 폴더를 바꿨으면 그 폴더 이름(심볼릭 링크면 실제 경로도)으로 찾음.
async function readClaudeTokenFromKeychain() {
  if (process.platform !== "darwin") return null;
  const dir = claudeConfigDir();
  const dirs = [dir];
  if (dir) { try { const real = await realpath(dir); if (real !== dir) dirs.push(real); } catch { /* 폴더 없음 */ } }
  for (const d of dirs) {
    try {
      const { stdout } = await execFileAsync("security", ["find-generic-password", "-s", kcService(d), "-a", kcAccount(), "-w"], { timeout: 5000 });
      const tok = extractClaudeAccessToken(stdout.trim());
      if (tok) return tok;
    } catch { /* 없음 — 다음 이름 */ }
  }
  return null;
}

// 토큰 후보 — 파일 토큰이 만료됐으면(Claude Code가 새 토큰을 키체인에만 둔 경우) 키체인 먼저(#1444). 401이면 다음 후보로.
const kcMemo = { token: null, at: 0 };
// 후보는 "부르면 토큰을 주는 함수" — 키체인은 파일 토큰이 없거나 만료됐을 때, 또는 401일 때만 읽음(매번 security를 띄우지 않게, 리뷰)
async function claudeTokenCandidates() {
  await agentCli.shellPath().catch(() => {}); // 로그인 셸 값(설정 폴더)을 먼저 받음 — 한 번만 돌고 기억됨(Finder로 띄운 직후 첫 폴링도 맞게, 리뷰)
  let file = null;
  try { file = extractClaudeCred(await readFile(join(claudeConfigDir() || join(homedir(), ".claude"), ".credentials.json"), "utf8")); } catch { /* 파일 없음 */ }
  const kc = async () => { // 키체인 기억은 "쉬는 중"에만 씀 — 쉬는 동안 폴링마다 security를 띄우지 않게. 평소엔 늘 새로 읽음(로그아웃이 바로 보이게, 리뷰)
    // 한계: 429로 쉬는 중에 로그아웃하면 최대 5분은 옛 값이 "잠시 전 값(cooling)"으로 남음 — 키체인을 매번 읽는 비용과 바꾼 것
    if (kcMemo.at && Date.now() < claudeMemo.until && Date.now() - kcMemo.at < 5 * 60_000) return kcMemo.token;
    const tok = await readClaudeTokenFromKeychain();
    kcMemo.token = tok; kcMemo.at = tok ? Date.now() : 0; // 없음은 기억 안 함 — 새로 로그인하면 바로 보이게(리뷰)
    return tok;
  };
  const fromFile = async () => file?.token ?? null;
  const expired = file?.expiresAt != null && file.expiresAt < Date.now();
  return !file || expired ? [kc, fromFile] : [fromFile, kc];
}

// 401/403 = 인증 만료·무효 → "로그인 필요"(unavailable), 그 외 = error.
function statusForError(error) {
  return error === "http-401" || error === "http-403" ? "unavailable" : "error";
}

// limits[] 배열(#1444) — 세션(5시간)·주간·Fable이 이 배열로 옮겨 간 응답도 읽음.
// 항목: { kind, percent, resets_at, scope?: { model?: { display_name } } }. 모델 범위가 있으면 그 모델 것(Fable),
// 없으면 kind 이름(five_hour·session·seven_day·weekly)으로 세션/주간을 가름. 모르는 kind는 버림.
function windowsFromLimits(data) {
  const limits = Array.isArray(data.limits) ? data.limits : [];
  const out = { session: null, weekly: null, fableWeekly: null };
  for (const l of limits) {
    if (!l || typeof l.percent !== "number") continue;
    const kind = String(l.kind ?? "").toLowerCase();
    const model = String(l.scope?.model?.display_name ?? "").trim().toLowerCase();
    const weeklyKind = /^(seven_day|weekly|weekly_scoped|week)$/.test(kind);
    if (model) { if (model === "fable" && weeklyKind && !out.fableWeekly) out.fableWeekly = mapWindow({ used_percentage: l.percent, resets_at: l.resets_at }, 10080); continue; } // 모델 범위는 주간만(리뷰)
    if (/^(five_hour|session)$/.test(kind) && !out.session) out.session = mapWindow({ used_percentage: l.percent, resets_at: l.resets_at }, 300);
    else if (/^(seven_day|weekly)$/.test(kind) && !out.weekly) out.weekly = mapWindow({ used_percentage: l.percent, resets_at: l.resets_at }, 10080); // 이름이 정확히 맞을 때만(weekly_opus 등 오인 안 함, 리뷰)
  }
  return out;
}

// 월 지출 한도(#1447) — 5시간·주간 창이 없는 좌석(Enterprise 추정)은 이것만 걸림. 세션·주간 창이 있으면 월은 "넘친 뒤 추가 사용"이라 한도가 아님 → 그 둘이 없을 때만 씀.
// Fable 창만 있는 좌석은 월도 같이 보임 — 참고 제품과 같은 규칙(Fable은 모델 범위 창이라 계정 한도를 대신하지 않음).
// spend{used,limit,percent,cap.money}(금액 = amount_minor / 10^exponent, 기본 2) 먼저, 없으면 옛 extra_usage{monthly_limit,used_credits,decimal_places,utilization}.
const MONTH_MIN = 43200;
function money(m) {
  if (typeof m === "number") return Number.isFinite(m) ? m : null;
  if (!m || typeof m.amount_minor !== "number" || !Number.isFinite(m.amount_minor)) return null;
  const e = typeof m.exponent === "number" ? m.exponent : 2;
  return Number.isInteger(e) && e >= 0 && e <= 6 ? m.amount_minor / 10 ** e : null;
}
function claudeMonthly(data) {
  const win = (limit, spent, pct) => {
    const p = typeof pct === "number" && Number.isFinite(pct) ? pct : limit > 0 && spent != null ? (spent / limit) * 100 : null;
    return limit > 0 && p != null ? mapWindow({ used_percentage: p }, MONTH_MIN) : null;
  };
  const s = data.spend && typeof data.spend === "object" ? data.spend : null;
  const x = data.extra_usage && typeof data.extra_usage === "object" ? data.extra_usage : null;
  // 옛 모양은 금액으로만 — utilization은 0~1 비율로도 % 로도 온 적이 있어 단위를 몰라 안 씀(참고 제품은 %로 씀 — 다름, 리뷰)
  const xLimit = x ? money({ amount_minor: x.monthly_limit ?? undefined, exponent: x.decimal_places }) : null;
  const xSpent = x ? money({ amount_minor: x.used_credits ?? undefined, exponent: x.decimal_places }) : null;
  return (s ? win(money(s.limit) ?? money(s.cap?.money), money(s.used), s.percent) : null) ?? (x ? win(xLimit, xSpent, null) : null);
}

// 마지막 성공 값·쉬는 시각 — 429·5xx·네트워크면 마지막 값을 "잠시 전 값"(stale)으로, Retry-After까지 다시 안 물음(#1444)
const claudeMemo = { last: null, until: 0, inflight: null }; // inflight = 묻는 중이면 같은 결과를 나눠 씀(겹친 호출이 같이 429를 맞지 않게, 리뷰)
// envToken = 환경변수 토큰(CLAUDE_CODE_OAUTH_TOKEN)이 있나 — 사용량 권한이 없을 수 있어 그 토큰으론 안 부름
// 환경변수 토큰이면 Claude CLI가 실행 때 그 토큰을 씀 — "한 번 돌리면 갱신"은 참고 제품과 같은 안내(사용량을 직접 못 읽는 경우)
let deps = { fetchJson: (...a) => fetchJson(...a), tokens: () => claudeTokenCandidates(), now: () => Date.now(), envToken: async () => { await agentCli.shellPath().catch(() => {}); return !!process.env.CLAUDE_CODE_OAUTH_TOKEN?.trim() || agentCli.shellVars.claudeEnvToken; } };
const COOL_MS = 5 * 60_000; // 429인데 Retry-After가 없을 때

function fetchClaudeUsage() {
  claudeMemo.inflight ??= fetchClaudeOnce().finally(() => { claudeMemo.inflight = null; });
  return claudeMemo.inflight;
}
async function fetchClaudeOnce() {
  const now = deps.now();
  const keep = (code) => (claudeMemo.last ? { ...claudeMemo.last, stale: true, code } : { provider: "claude", status: "error", code });
  const forget = () => { claudeMemo.last = null; claudeMemo.until = 0; kcMemo.at = 0; }; // 로그아웃·401이면 옛 계정 값을 남기지 않음(리뷰)
  const getters = await deps.tokens();
  if (now < claudeMemo.until) { // 쉬는 중에도 로그아웃(토큰 없음)이면 옛 값을 지움(리뷰)
    for (const get of getters) if (await get()) return keep("cooling");
    forget(); return { provider: "claude", status: "unavailable" };
  }
  let res = null, tried = new Set();
  for (const get of getters) { // 401·403이면 다음 토큰(파일이 낡았을 수 있음)
    const token = await get();
    if (!token || tried.has(token)) continue;
    tried.add(token);
    res = await deps.fetchJson(CLAUDE_OAUTH_USAGE_URL, { Authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20", "User-Agent": "claude-code/2.1.0" });
    if (!(res.error === "http-401" || res.error === "http-403")) break;
  }
  if (!res) { // 파일·키체인에 토큰이 없음 — 환경변수 토큰으로 쓰는 중이면 "Claude를 한 번 돌리면 갱신"(로그인 안 됨이 아님)
    forget();
    return (await deps.envToken()) ? { provider: "claude", status: "error", needsRefresh: true, code: "env-token" } : { provider: "claude", status: "unavailable" };
  }
  const { data, error, retryAfter } = res;
  if (error) {
    if (statusForError(error) === "unavailable") { forget(); return { provider: "claude", status: "unavailable", code: error }; } // forget이 키체인 기억도 지움(새로 로그인했을 수 있음)
    // 쉬기는 429(서버가 정한 시간, 없으면 5분)·5xx(1분)만 — 네트워크 끊김은 바로 다시 물어도 됨(리뷰)
    if (error === "http-429") claudeMemo.until = now + (retryAfter ? Math.min(3600, retryAfter) * 1000 : COOL_MS);
    else if (/^http-5/.test(error)) claudeMemo.until = now + 60_000;
    return keep(error);
  }
  if (!data || typeof data !== "object") return keep("shape");
  const lim = windowsFromLimits(data);
  const session = mapWindow(data.five_hour, 300) ?? lim.session;
  const weekly = mapWindow(data.seven_day, 10080) ?? lim.weekly;
  const fableWeekly = lim.fableWeekly ?? mapWindow(data.fable_weekly, 10080) ?? mapWindow(data.fable_seven_day, 10080) ?? mapWindow(data.seven_day_fable, 10080) ?? null;
  const monthly = session || weekly ? null : claudeMonthly(data);
  if (!session && !weekly && !fableWeekly && !monthly) return { provider: "claude", status: "error", code: "shape", keys: Object.keys(data).slice(0, 12) }; // 읽을 칸이 없음 — 칸 이름만(값 없음) 알려 원인을 보게
  const out = { provider: "claude", status: "ok", session, weekly, fableWeekly, monthly };
  claudeMemo.last = out; claudeMemo.until = 0;
  return out;
}

async function readCodexAuth() {
  try {
    const home = process.env.CODEX_HOME || join(homedir(), ".codex");
    const raw = await readFile(join(home, "auth.json"), "utf8");
    const j = JSON.parse(raw);
    const token = j?.tokens?.access_token;
    const accountId = j?.tokens?.account_id;
    return typeof token === "string" && token.trim() ? { token, accountId: typeof accountId === "string" ? accountId : null } : null;
  } catch {
    return null;
  }
}

// Codex 창 분류(#1447) — 창 길이(분)가 300·10080에 ±1분이면 세션·주간. 길이를 모르거나 다른 길이면
// 옛 배치대로 primary=세션, secondary=주간(둘 다 주간으로 보내 서로 덮던 것 고침). plan마다 창이 다름(team=주간만).
// 한계: primary가 주간으로 판정되고 secondary 길이를 모르면 secondary는 버림 — 참고 제품과 같은 규칙(어느 칸인지 추측하지 않음)
const CODEX_SESSION = 300, CODEX_WEEKLY = 10080;
function codexWindows(rl) {
  const lenOf = (raw) => (typeof raw?.limit_window_seconds === "number" && raw.limit_window_seconds > 0 ? Math.round(raw.limit_window_seconds / 60) : null);
  const kindOf = (min) => (min == null ? null : Math.abs(min - CODEX_SESSION) <= 1 ? "session" : Math.abs(min - CODEX_WEEKLY) <= 1 ? "weekly" : null);
  const ok = (raw) => (raw && typeof raw.used_percent === "number" ? raw : null);
  const primary = ok(rl.primary_window), secondary = ok(rl.secondary_window);
  let session = null, weekly = null;
  for (const raw of [primary, secondary]) {
    if (!raw) continue;
    const k = kindOf(lenOf(raw));
    if (k === "session" && !session) session = raw; else if (k === "weekly" && !weekly) weekly = raw;
  }
  if (!session && primary && kindOf(lenOf(primary)) === null) session = primary;
  if (!weekly && secondary && kindOf(lenOf(secondary)) === null) weekly = secondary;
  return { session: session && mapWindow(session, lenOf(session) ?? CODEX_SESSION), weekly: weekly && mapWindow(weekly, lenOf(weekly) ?? CODEX_WEEKLY) };
}

// 마지막 성공 값·쉬는 시각 — Claude와 같은 규칙(429는 Retry-After 또는 5분, 5xx 1분, 그동안 마지막 값을 "잠시 전 값")
const codexMemo = { last: null, until: 0, who: null }; // who = 마지막 값을 받은 계정(계정이 바뀌면 옛 값을 안 보임, 리뷰)
let codexDeps = { fetchJson: (...a) => fetchJson(...a), auth: () => readCodexAuth(), now: () => Date.now() };

async function fetchCodexUsage() {
  const now = codexDeps.now();
  const auth = await codexDeps.auth();
  const forget = () => { codexMemo.last = null; codexMemo.until = 0; codexMemo.who = null; };
  if (!auth) { forget(); return { provider: "codex", status: "unavailable" }; }
  const who = auth.accountId || createHash("sha256").update(auth.token).digest("hex").slice(0, 16);
  if (codexMemo.who && codexMemo.who !== who) forget();
  const keep = (code) => (codexMemo.last ? { ...codexMemo.last, stale: true, code } : { provider: "codex", status: "error", code });
  if (now < codexMemo.until) return keep("cooling");
  // Codex 백엔드가 요구하는 헤더 — 없으면 인증돼도 거부될 수 있음.
  const headers = {
    Authorization: `Bearer ${auth.token}`,
    "User-Agent": "codex-cli",
    "OpenAI-Beta": "codex-1",
    originator: "Codex Desktop",
  };
  if (auth.accountId) headers["ChatGPT-Account-Id"] = auth.accountId;
  const { data, error, retryAfter } = await codexDeps.fetchJson(CODEX_USAGE_URL, headers);
  if (error) {
    // 401 = 낡은 토큰 — Codex CLI가 다음 실행 때 새로 받음 → "한 번 돌리면 갱신"(로그인 안 됨 아님, #1447)
    if (error === "http-401") { forget(); return { provider: "codex", status: "error", needsRefresh: true, code: "stale-token" }; }
    if (error === "http-403") { forget(); return { provider: "codex", status: "unavailable", code: error }; }
    if (error === "http-429") codexMemo.until = now + (retryAfter ? Math.min(3600, retryAfter) * 1000 : COOL_MS);
    else if (/^http-5/.test(error)) codexMemo.until = now + 60_000;
    return keep(error);
  }
  if (!data || typeof data !== "object") return keep("shape");
  const { session, weekly } = codexWindows(data.rate_limit ?? data.rateLimits ?? {});
  // 창이 없으면(워크스페이스 좌석) 좌석별 월 한도 spend_control.individual_limit(남은 %)
  const il = data.spend_control?.individual_limit;
  const monthly = session || weekly || typeof il?.remaining_percent !== "number" || !Number.isFinite(il.remaining_percent)
    ? null : mapWindow({ used_percentage: 100 - il.remaining_percent, reset_at: il.reset_at }, MONTH_MIN);
  const out = { provider: "codex", status: "ok", session, weekly, monthly };
  codexMemo.last = out; codexMemo.until = 0; codexMemo.who = who;
  return out;
}

// ── Grok(#874). ~/.grok/auth.json 읽어 xAI billing 조회. 토큰 읽기만(로그인/refresh 안 함).
const GROK_BILLING_BASE = (process.env.GROK_CLI_CHAT_PROXY_BASE_URL?.trim().replace(/\/$/, "")) || "https://cli-chat-proxy.grok.com/v1";
const GROK_CREDITS_URL = `${GROK_BILLING_BASE}/billing?format=credits`;
const GROK_DEFAULT_URL = `${GROK_BILLING_BASE}/billing`;
const GROK_ISSUER = "https://auth.x.ai"; // 우선 issuer(auth.json 키 = "<issuer>::<clientId>")
const GROK_SKEW_MS = 5 * 60 * 1000;      // 만료 5분 전이면 stale 취급(요청 도중 만료 방지)
const WEEKLY_MIN = 10080;
const MONTHLY_MIN = 43200;

// auth.json: { "<issuer>::<clientId>": { key(=accessToken), user_id, expires_at, ... } }. 우선 issuer 엔트리 선택.
async function readGrokSession() {
  try {
    const home = process.env.GROK_HOME || join(homedir(), ".grok");
    const parsed = JSON.parse(await readFile(join(home, "auth.json"), "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    let preferred = null;
    let fallback = null;
    for (const [key, e] of Object.entries(parsed)) {
      if (!e || typeof e !== "object" || typeof e.key !== "string" || !e.key) continue;
      const s = { accessToken: e.key, userId: typeof e.user_id === "string" ? e.user_id : null, expiresAtMs: e.expires_at ? Date.parse(e.expires_at) : NaN };
      if (key === GROK_ISSUER || key.startsWith(`${GROK_ISSUER}::`)) { if (!preferred) preferred = s; }
      else if (!fallback) fallback = s;
    }
    return preferred || fallback; // 기본 issuer 우선, 없으면 대체 issuer
  } catch { return null; } // 파일 없음·손상 = 로그인 안 함
}

// 돈 필드 { val: "1.23" | 1.23 } → 숫자.
function grokMoney(v) {
  const raw = v?.val;
  const n = typeof raw === "string" ? Number.parseFloat(raw) : raw;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

// 주간 크레딧% 우선, 없으면 월간 예산쌍(used/limit)으로 %. 한도(분모)가 없으면 null.
// percent는 명시적 유한수일 때만 신뢰 — 필드 누락을 0%로 렌더하지 않게.
// (무료 계정은 billing에 진짜 한도·사용량이 안 잡힘 — top-level used는 history와 모순돼 신뢰 불가라 안 씀.)
function mapGrokWindows(cfg) {
  const periodEnd = cfg.currentPeriod?.end ?? cfg.billingPeriodEnd ?? null;
  const resetsAt = periodEnd ? parseResetTs(periodEnd) : null;
  const win = (pct, minutes) => ({ usedPercent: Math.min(100, Math.max(0, pct)), windowMinutes: minutes, resetsAt, resetLabel: resetLabel(resetsAt) });
  const pct = cfg.creditUsagePercent;
  if (typeof pct === "number" && Number.isFinite(pct)) return { weekly: win(pct, WEEKLY_MIN) };
  const limit = grokMoney(cfg.monthlyLimit);
  const used = grokMoney(cfg.used);
  if (limit !== null && used !== null && limit > 0) return { monthly: win((used / limit) * 100, MONTHLY_MIN) };
  return null;
}

async function fetchGrokUsage() {
  const session = await readGrokSession();
  if (!session) return { provider: "grok", status: "unavailable" };
  // stale 토큰: API 못 침 → "grok 한번 돌려 갱신"(재로그인 아님 — CLI가 refresh_token으로 자동 갱신). expires_at 없으면 그냥 시도.
  if (Number.isFinite(session.expiresAtMs) && session.expiresAtMs - Date.now() < GROK_SKEW_MS) {
    return { provider: "grok", status: "error", needsRefresh: true };
  }
  const headers = { Authorization: `Bearer ${session.accessToken}`, "X-XAI-Token-Auth": "xai-grok-cli", Accept: "application/json" };
  if (session.userId) headers["x-userid"] = session.userId;
  const { data, error } = await fetchJson(GROK_CREDITS_URL, headers);
  // 세션이 있는데 401/403 = 토큰이 거부됨(만료·무효) → "grok 한번 돌려 갱신"(로그인 안 됨과 구분). 그 외는 일반 에러.
  if (error) {
    const authRejected = error === "http-401" || error === "http-403";
    return { provider: "grok", status: "error", ...(authRejected ? { needsRefresh: true } : {}) };
  }
  if (!data) return { provider: "grok", status: "error" };
  const cfg = (data.config && typeof data.config === "object") ? data.config : data;
  const w = mapGrokWindows(cfg);
  if (w) return { provider: "grok", status: "ok", weekly: w.weekly ?? null, monthly: w.monthly ?? null };
  // credits 뷰에 %가 없는 통합빌링 계정 → 기본 billing 뷰서 월간 예산 재시도.
  const fb = await fetchJson(GROK_DEFAULT_URL, headers);
  const fcfg = (fb.data?.config && typeof fb.data.config === "object") ? fb.data.config : (fb.data || {});
  const w2 = mapGrokWindows(fcfg);
  if (w2) return { provider: "grok", status: "ok", weekly: w2.weekly ?? null, monthly: w2.monthly ?? null };
  return { provider: "grok", status: "unavailable", signedIn: true }; // 로그인은 됐지만 노출할 한도 없음(무료 계정)
}

// 셋 병렬. 개별 실패는 status로 격리(전체 실패로 안 번지게).
async function getProviderUsage() {
  const [claude, codex, grok] = await Promise.all([
    fetchClaudeUsage().catch(() => ({ provider: "claude", status: "error" })),
    fetchCodexUsage().catch(() => ({ provider: "codex", status: "error" })),
    fetchGrokUsage().catch(() => ({ provider: "grok", status: "error" })),
  ]);
  return { claude, codex, grok };
}

module.exports = { getProviderUsage, _codex: { fetchCodexUsage, codexWindows, setDeps: (d) => { codexDeps = { ...codexDeps, ...d }; codexMemo.last = null; codexMemo.until = 0; codexMemo.who = null; } }, _claude: { fetchClaudeUsage, windowsFromLimits, parseResetTs, kcService, setDeps: (d) => { deps = { ...deps, ...d }; claudeMemo.last = null; claudeMemo.until = 0; claudeMemo.inflight = null; kcMemo.at = 0; } } };
