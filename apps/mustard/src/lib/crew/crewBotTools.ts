// 봇별 도구(MCP) 허용 목록(#1440 H17) — 봇 폴더 tools.json = { mcp: "all" | 서버 이름[] }. 서버 전용.
// 목록이 있으면 그 밖 서버의 도구(mcp__<서버>__…)는 앱 권한 단계(ask)가 묻지 않고 거절. mustard 서버(할 일·자동화 등)는 늘 허용.
// 설치된 서버 이름 = Claude(~/.claude.json mcpServers 키)·Codex(~/.codex/config.toml [mcp_servers.<이름>]) — 이름만 꺼냄(값·비밀은 안 돌려줌).
// 한계: 막는 건 Claude 권한 훅을 거치는 도구만 — Codex 등은 지시문만.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { botHome, listBots } from "./crewBots.ts";

export type McpSetting = "all" | string[];
export const ALWAYS = "mustard", NAME_RE = /^[\w.-]{1,64}$/, MAX = 50;

const file = (bot: string) => join(botHome(bot), "tools.json");
export function readMcp(bot: string): McpSetting {
  try {
    const j = JSON.parse(readFileSync(file(bot), "utf8")) as { mcp?: unknown };
    return Array.isArray(j.mcp) ? j.mcp.filter((x): x is string => typeof x === "string" && NAME_RE.test(x)).slice(0, MAX) : "all";
  } catch { return "all"; } // 없음·깨짐 = 모두(지금까지와 같게)
}
export function writeMcp(bot: string, v: unknown): McpSetting {
  if (!listBots().some((b) => b.id === bot)) throw new Error("not a bot");
  const val: McpSetting = v === "all" ? "all" : Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && NAME_RE.test(x) && x !== ALWAYS))].slice(0, MAX) : (() => { throw new Error("mcp must be \"all\" or a list of server names"); })();
  const f = file(bot);
  writeFileSync(`${f}.tmp`, JSON.stringify({ mcp: val }, null, 1)); renameSync(`${f}.tmp`, f);
  return val;
}

// 도구 이름 → 허용? (mcp 도구가 아니면 이 규칙과 무관 → true)
export function mcpAllowed(tool: string, setting: McpSetting): boolean {
  const m = /^mcp__(.+?)__/.exec(tool);
  if (!m || setting === "all") return true;
  return m[1] === ALWAYS || setting.includes(m[1]);
}

// 설치된 서버 이름 — 파일 위치는 점검용으로 바꿀 수 있음
export function installedServers(paths = { claude: process.env.MUSTARD_CLAUDE_JSON || join(homedir(), ".claude.json"), codex: process.env.MUSTARD_CODEX_TOML || join(homedir(), ".codex", "config.toml") }): string[] {
  const out = new Set<string>();
  try {
    if (existsSync(paths.claude)) {
      const j = JSON.parse(readFileSync(paths.claude, "utf8")) as { mcpServers?: Record<string, unknown> };
      for (const k of Object.keys(j.mcpServers ?? {})) if (NAME_RE.test(k)) out.add(k);
    }
  } catch { /* 못 읽으면 없음 */ }
  try {
    if (existsSync(paths.codex)) for (const m of readFileSync(paths.codex, "utf8").matchAll(/^\s*\[mcp_servers\.("?)([\w-]{1,64})\1\]\s*$/gm)) out.add(m[2]);
  } catch { /* 못 읽으면 없음 */ }
  out.delete(ALWAYS);
  return [...out].sort().slice(0, MAX);
}
