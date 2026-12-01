// 봇 둘러보기(#1414 H6d) — 읽기 전용 실행 판정 + 제안 저장. 서버 전용.
// 둘러보기 대화(origin "look")는 앱 권한 단계(chatSessions ask)에서 readOnlyAllowed로만 통과 — 문구가 뚫려도 못 씀.
// Claude 대화는 모든 도구가 PreToolUse 훅 → ask를 거치므로 Claude 봇만 둘러보기 가능(다른 AI는 화면에 안내).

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
