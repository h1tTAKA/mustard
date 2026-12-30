// Mustard MCP를 유저 에이전트들에 자동 등록(#1041 → #1070 통합) — 부팅 시 1회(패키징 앱), 실패해도 앱 정상.
// - 스크립트를 userData에 복사(앱 번들 안 경로는 업데이트·이동으로 바뀜) → 그 경로를 등록.
// - 실행 = Mustard 실행파일을 node로(ELECTRON_RUN_AS_NODE=1) — 에이전트 환경에 node가 없어도 됨.
// - 깔려 있는 에이전트만: Claude·Codex·Grok은 각 CLI로(설정 파일은 읽기만), OpenCode·Cursor·Gemini·Antigravity는 설정 JSON에 우리 항목만.
// - 이미 같은 설정이면 건너뜀. 옛 Mustard 항목(mustard-browser·mustard-katchup)만 지움 — 다른 MCP는 절대 안 건드림.
// - 주의: claude의 -e는 값을 여러 개 받는 옵션이라 이름을 -e 뒤에 두면 이름까지 env로 먹음(#1041 리뷰) → 이름 먼저.
const { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, statSync, unlinkSync, realpathSync, lstatSync, readlinkSync } = require("node:fs");
const { execFile } = require("node:child_process");
// npm으로 깐 CLI(codex 등)는 node로 도는 스크립트 — Dock에서 켜면 PATH에 node가 없을 수 있어, 보통 옆에 있는 node를 찾게 그 폴더를 앞에 붙임
const cliEnv = (cmd, { isAbsolute, dirname } = require("node:path")) => ({ ...process.env, PATH: [...(isAbsolute(cmd) ? [dirname(cmd)] : []), process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin"].join(":") });
const { join, dirname, resolve } = require("node:path");
const { homedir } = require("node:os");

const NAME = "mustard";
const LEGACY = ["mustard-browser", "mustard-katchup"];
const ENV = { ELECTRON_RUN_AS_NODE: "1" };

function readText(p) { try { return readFileSync(p, "utf8"); } catch { return null; } }
// #1453 BOM(윈도 메모장 등이 앞에 붙이는 보이지 않는 글자)이 있으면 JSON.parse가 실패해 설정을 못 읽던 것 — 떼고 읽고, 쓸 때 다시 붙임
const BOM = "\uFEFF";
const parseJson = (t) => JSON.parse(t.startsWith(BOM) ? t.slice(1) : t);
// 다른 프로그램도 읽는 사용자 설정 — 쓰다 끊기면 반쪽 파일이 남지 않게 임시 파일에 쓰고 바꿔치기(권한은 원래 파일 것)
// 링크(dotfiles 레포로 이은 설정 등)면 링크가 가리키는 실제 파일 자리에서 바꿔치기 — 링크 자체를 덮으면 일반 파일이 돼 링크가 끊김(리뷰)
function writeAtomic(p, text) {
  let real = p;
  try { real = realpathSync(p); } catch { try { if (lstatSync(p).isSymbolicLink()) real = resolve(dirname(p), readlinkSync(p)); } catch { /* 새 파일 */ } } // 대상이 없는 링크도 링크 쪽을 살림(리뷰)
  const tmp = `${real}.${process.pid}.tmp`;
  let mode; try { mode = statSync(real).mode & 0o777; } catch { /* 새 파일 */ }
  try { writeFileSync(tmp, text, mode ? { mode } : undefined); renameSync(tmp, real); }
  catch (e) { try { unlinkSync(tmp); } catch { /* 무시 */ } throw e; } // 쓰다 실패(디스크·권한)해도 임시 파일 안 남김(리뷰)
}
const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: 20000, env: cliEnv(cmd) }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || stderr || err?.message || "").slice(0, 300) })));

// ── 순수 판정(테스트) ──
function claudeHasSame(claudeJsonText, want, name = NAME) {
  try {
    const cur = parseJson(claudeJsonText)?.mcpServers?.[name];
    return !!cur && cur.command === want.command && JSON.stringify(cur.args) === JSON.stringify(want.args) && cur.env?.ELECTRON_RUN_AS_NODE === "1";
  } catch { return false; }
}
const claudeHas = (claudeJsonText, name) => { try { return !!parseJson(claudeJsonText)?.mcpServers?.[name]; } catch { return false; } };
// TOML(Codex·Grok)에서 [mcp_servers.<name>] 섹션(하위 .env 포함, 다음 다른 섹션 전까지)
function tomlSection(tomlText, name = NAME) {
  if (!tomlText) return null;
  const head = `[mcp_servers.${name}]`;
  const start = tomlText.indexOf(head);
  if (start < 0) return null;
  const rest = tomlText.slice(start + 1);
  const esc = name.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
  const next = rest.search(new RegExp(`\\n\\[(?!mcp_servers\\.${esc}[.\\]])`));
  return tomlText.slice(start, next < 0 ? undefined : start + 1 + next);
}
function tomlHasSame(tomlText, want, name = NAME) {
  const sec = tomlSection(tomlText, name);
  return !!sec && sec.includes(JSON.stringify(want.command)) && want.args.every((a) => sec.includes(JSON.stringify(a))) && /ELECTRON_RUN_AS_NODE\s*=\s*"1"/.test(sec);
}
// JSON 설정(OpenCode·Cursor·Gemini) — 우리 항목만 넣고 옛 Mustard 항목만 뺌. 바뀐 게 없으면 null(안 씀). 파싱 실패(주석 등)면 null.
function mergeJsonConfig(text, key, entry) {
  const bom = !!text && text.startsWith(BOM);
  let doc; try { doc = text && text.replace(BOM, "").trim() ? parseJson(text) : {}; } catch { return null; }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return null;
  const servers = doc[key] && typeof doc[key] === "object" ? { ...doc[key] } : {};
  const before = JSON.stringify(servers);
  for (const old of LEGACY) delete servers[old];
  servers[NAME] = entry;
  if (JSON.stringify(servers) === before) return null;
  return (bom ? BOM : "") + JSON.stringify({ ...doc, [key]: servers }, null, 2) + "\n";
}
// 레포 .mcp.json(예전 "MCP 연결" 버튼이 넣은 것) — mustard-katchup 키 하나만 뺌. 없거나 파싱 실패면 null.
function dropLegacyProjectEntry(text) {
  let doc; try { doc = parseJson(text); } catch { return null; }
  if (!doc?.mcpServers?.["mustard-katchup"]) return null;
  const servers = { ...doc.mcpServers }; delete servers["mustard-katchup"];
  return (text.startsWith(BOM) ? BOM : "") + JSON.stringify({ ...doc, mcpServers: servers }, null, 2) + "\n";
}

// ── 등록 ──
async function viaCli(cli, tomlPath, want, addArgs, removeArgs) { // Codex·Grok 공통(TOML + CLI)
  const toml = readText(tomlPath);
  for (const old of LEGACY) if (tomlSection(toml, old)) await run(cli, removeArgs(old));
  if (tomlHasSame(toml, want)) return "same";
  await run(cli, removeArgs(NAME)); // 없으면 실패 — 무시
  const r = await run(cli, addArgs);
  return r.ok ? "added" : `failed: ${r.out}`;
}
function viaJson(path, key, entry) {
  if (!existsSync(dirname(path))) return undefined; // 그 에이전트 안 깔림
  const text = readText(path);
  if (text && text.replace(BOM, "").trim()) { try { parseJson(text); } catch { return "skipped: unreadable"; } } // 주석 든 JSONC 등 — 손대지 않음
  const next = mergeJsonConfig(text ?? "", key, entry);
  if (next === null) return "same";
  try { writeAtomic(path, next); return "added"; } catch (e) { return `failed: ${String(e?.message || e).slice(0, 120)}`; }
}

async function installMustardMcp({ userData, execPath, claudePath, codexPath, grokPath }) {
  const script = join(userData, "mustard-mcp.cjs");
  const endpoint = join(userData, "mustard-mcp-endpoint.json");
  mkdirSync(userData, { recursive: true });
  const src = readFileSync(join(__dirname, "mustard-mcp.cjs"), "utf8");
  if (readText(script) !== src) writeFileSync(script, src);
  const want = { command: execPath, args: [script, endpoint] };
  const result = {};
  const home = homedir();

  if (claudePath) {
    const dir = process.env.CLAUDE_CONFIG_DIR?.trim();
    const cfgPath = dir ? join(dir, ".claude.json") : join(home, ".claude.json");
    let cfg = readText(cfgPath);
    for (const old of LEGACY) if (cfg !== null && claudeHas(cfg, old)) await run(claudePath, ["mcp", "remove", "-s", "user", old]);
    cfg = readText(cfgPath);
    if (cfg !== null && claudeHasSame(cfg, want)) result.claude = "same";
    else {
      await run(claudePath, ["mcp", "remove", "-s", "user", NAME]);
      const r = await run(claudePath, ["mcp", "add", "-s", "user", NAME, "-e", "ELECTRON_RUN_AS_NODE=1", "--", want.command, ...want.args]);
      result.claude = r.ok ? "added" : `failed: ${r.out}`;
    }
    // 예전 레포별 등록(.mcp.json의 mustard-katchup)만 정리 — Claude가 아는 프로젝트 폴더들
    let projects = []; try { projects = Object.keys(parseJson(readText(cfgPath) || "{}").projects || {}); } catch { /* 무시 */ }
    let cleaned = 0;
    for (const p of projects) {
      const f = join(p, ".mcp.json"); const t = readText(f); if (!t) continue;
      const next = dropLegacyProjectEntry(t);
      if (next) { try { writeAtomic(f, next); cleaned++; } catch { /* 권한 등 — 건너뜀 */ } }
    }
    if (cleaned) result.claudeProjectsCleaned = cleaned;
  }
  if (codexPath) {
    const toml = join(process.env.CODEX_HOME?.trim() || join(home, ".codex"), "config.toml");
    result.codex = await viaCli(codexPath, toml, want, ["mcp", "add", NAME, "--env", "ELECTRON_RUN_AS_NODE=1", "--", want.command, ...want.args], (n) => ["mcp", "remove", n]);
  }
  if (grokPath) {
    result.grok = await viaCli(grokPath, join(home, ".grok", "config.toml"), want, ["mcp", "add", NAME, "-s", "user", "-e", "ELECTRON_RUN_AS_NODE=1", "--", want.command, ...want.args], (n) => ["mcp", "remove", n]);
  }
  const std = { command: want.command, args: want.args, env: ENV };
  result.opencode = viaJson(join(home, ".config", "opencode", "opencode.json"), "mcp", { type: "local", command: [want.command, ...want.args], environment: ENV, enabled: true });
  result.cursor = viaJson(join(home, ".cursor", "mcp.json"), "mcpServers", std);
  result.gemini = viaJson(join(home, ".gemini", "settings.json"), "mcpServers", std);
  // #1086 Antigravity(IDE·CLI 공용 — ~/.gemini/antigravity/mcp_config.json이 이 파일을 가리킴). 안 깔렸으면 폴더 없음 → 건너뜀
  result.antigravity = viaJson(join(home, ".gemini", "config", "mcp_config.json"), "mcpServers", std);
  return result;
}

module.exports = { cliEnv, installMustardMcp, claudeHasSame, tomlHasSame, tomlSection, mergeJsonConfig, dropLegacyProjectEntry, NAME, writeAtomic };
