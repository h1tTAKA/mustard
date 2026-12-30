// 첫 실행 준비 확인(#1503) — AI 도구·GitHub 상태를 화면 줄로. 순수 함수(점검용).
// 모르는 것(unknown)은 '로그인 필요'라고 하지 않음 — 확인을 못 한 것과 안 된 것은 다름.
export type ReadyState = "ready" | "installed" | "signedOut" | "missing" | "broken" | "offline" | "unknown";
export type ReadyRow = { id: string; label: string; state: ReadyState; detail?: string; action?: "install" | "login"; cmd?: string };
type Agent = { id: string; label: string; status: string; auth: string; path?: string; version?: string | null; install: string | null; tried?: { path: string; error: string }[] };

// 셸 한 낱말로(공백·따옴표가 든 경로도 그대로)
export const shq = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
const LOGIN: Record<string, string> = { claude: "auth login", codex: "login" };

export function agentRow(a: Agent): ReadyRow {
  const base = { id: a.id, label: a.label };
  const install = a.install ? { action: "install" as const, cmd: a.install } : {};
  if (a.status === "missing") return { ...base, state: "missing", ...install };
  if (a.status === "broken") return { ...base, state: "broken", detail: a.tried?.[0]?.error, ...install };
  if (a.auth === "authenticated") return { ...base, state: "ready", detail: a.version ?? undefined };
  if (a.auth === "unauthenticated") return { ...base, state: "signedOut", ...(LOGIN[a.id] ? { action: "login" as const, cmd: `${shq(a.path || a.id)} ${LOGIN[a.id]}` } : {}) };
  return { ...base, state: "installed", detail: a.version ?? undefined };
}
// gh가 없으면 Homebrew로 깔고, Homebrew가 없으면 설치 안내 페이지를 엶
export const GH_INSTALL = "command -v brew >/dev/null 2>&1 && brew install gh || open https://cli.github.com";
export function githubRow(state: string): ReadyRow {
  const base = { id: "github", label: "GitHub" };
  if (state === "ok") return { ...base, state: "ready" };
  if (state === "not-installed") return { ...base, state: "missing", action: "install", cmd: GH_INSTALL };
  if (state === "not-authed") return { ...base, state: "signedOut", action: "login", cmd: "gh auth login --hostname github.com --git-protocol https --web" };
  if (state === "offline") return { ...base, state: "offline" };
  return { ...base, state: "unknown" };
}
// 지금 말을 걸 수 있는 AI가 하나라도 있나(로그인 모름은 됨으로 침 — 쓸 수 있는 사람을 막지 않게)
export const anyAgentUsable = (list: Agent[]) => list.some((a) => a.status === "ok" && a.auth !== "unauthenticated");
