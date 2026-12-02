// 봇별 도구(MCP) 허용 목록(#1440 H17) — 봇 폴더 tools.json = { mcp: "all" | 서버 이름[] }. 서버 전용.
// 목록이 있으면 그 밖 서버의 도구(mcp__<서버>__…)는 앱 권한 단계(ask)가 묻지 않고 거절. mustard 서버(할 일·자동화 등)는 늘 허용.
// 설치된 서버 이름 = Claude(~/.claude.json mcpServers 키)·Codex(~/.codex/config.toml [mcp_servers.<이름>]) — 이름만 꺼냄(값·비밀은 안 돌려줌).
// 한계: 막는 건 Claude 권한 훅을 거치는 도구만 — Codex 등은 지시문만.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { botHome, listBots } from "./crewBots.ts";

export type McpSetting = "all" | string[];
export const ALWAYS = "mustard", NAME_RE = /^(?!.*__)[\w.-]{1,64}$/, MAX = 50; // "__"가 든 이름은 도구 이름에서 구분이 안 돼 받지 않음(리뷰)

const file = (bot: string) => join(botHome(bot), "tools.json");
export function readMcp(bot: string): McpSetting {
  try {
    const j = JSON.parse(readFileSync(file(bot), "utf8")) as { mcp?: unknown };
    return Array.isArray(j.mcp) ? j.mcp.filter((x): x is string => typeof x === "string" && NAME_RE.test(x)).slice(0, MAX) : "all";
  } catch { return "all"; } // 없음·깨짐 = 모두(지금까지와 같게)
}
export function writeMcp(bot: string, v: unknown): McpSetting {
  if (!listBots().some((b) => b.id === bot)) throw new Error("not a bot");
  const val: McpSetting = v === "all" ? "all" : Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map(normServer).filter((x) => NAME_RE.test(x) && x !== ALWAYS))].slice(0, MAX) /* 도구 이름 모양으로 바꾼 뒤 검사(a..b → a__b는 거절, 리뷰) */ : (() => { throw new Error("mcp must be \"all\" or a list of server names"); })();
  const f = file(bot);
  writeFileSync(`${f}.tmp`, JSON.stringify({ mcp: val }, null, 1)); renameSync(`${f}.tmp`, f);
  return val;
}

// 도구 이름 → 허용? (mcp 도구가 아니면 이 규칙과 무관 → true)
// Claude 도구 이름 = mcp__<서버(글자·숫자·_- 밖은 _로)>__<도구>. 허용한 이름의 앞부분으로 정확히 시작하고 나머지에 "__"가 없을 때만 —
// "a__b" 서버가 "a"로, "mustard__x"가 mustard로 통과하지 않게(리뷰). 훅(앱이 꺼졌을 때)도 같은 규칙(MCP_ALLOWED_SRC — chatHook.check가 같은 경우로 확인).
// 한계: 도구 이름 자체에 "__"가 든 도구는 허용한 서버 것이어도 거절(안전한 쪽). 글자 바꿈 규칙([^A-Za-z0-9_-] → _)은 Claude Code 도구 이름을 보고 맞춘 가정 — 다르면 고른 서버가 거절됨(새지는 않음).
export const normServer = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");
export function mcpAllowed(tool: string, setting: McpSetting): boolean {
  if (!tool.startsWith("mcp__") || setting === "all") return true;
  return [ALWAYS, ...setting].some((n) => { const p = `mcp__${normServer(n)}__`; return tool.startsWith(p) && !tool.slice(p.length).includes("__"); });
}
// 훅 스크립트용 같은 규칙(문자열) — chatHook이 앱 없이 봇 폴더 tools.json을 읽어 씀
export const MCP_ALLOWED_SRC = `const mcpAllowed = (tool, list) => !tool.startsWith("mcp__") || !Array.isArray(list) || ["${ALWAYS}", ...list.filter((n) => typeof n === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(n) && !n.includes("__"))].some((n) => { const p = "mcp__" + String(n).replace(/[^A-Za-z0-9_-]/g, "_") + "__"; return tool.startsWith(p) && !tool.slice(p.length).includes("__"); });
`;

// 설치된 서버 이름 — 파일 위치는 점검용으로 바꿀 수 있음
export function installedServers(paths = { claude: process.env.MUSTARD_CLAUDE_JSON || join(homedir(), ".claude.json"), codex: process.env.MUSTARD_CODEX_TOML || join(homedir(), ".codex", "config.toml") }): string[] {
  const out = new Set<string>();
  try {
    if (existsSync(paths.claude)) {
      const j = JSON.parse(readFileSync(paths.claude, "utf8")) as { mcpServers?: Record<string, unknown>; projects?: Record<string, { mcpServers?: Record<string, unknown> }> };
      for (const k of Object.keys(j.mcpServers ?? {})) if (NAME_RE.test(k)) out.add(k);
      for (const p of Object.values(j.projects ?? {})) for (const k of Object.keys(p?.mcpServers ?? {})) if (NAME_RE.test(k)) out.add(k); // 프로젝트 범위 서버도(리뷰)
    }
  } catch { /* 못 읽으면 없음 */ }
  try {
    if (existsSync(paths.codex)) for (const m of readFileSync(paths.codex, "utf8").matchAll(/^\s*\[mcp_servers\.("?)([\w-]{1,64})\1\]\s*$/gm)) out.add(m[2]);
  } catch { /* 못 읽으면 없음 */ }
  const norm = new Set([...out].map(normServer).filter((x) => NAME_RE.test(x))); // 도구 이름에서 구분 안 되는 이름(my.srv·my_srv)은 한 줄로, 바꾼 뒤 __가 되면 뺌(리뷰)
  norm.delete(ALWAYS);
  return [...norm].sort().slice(0, MAX);
}
