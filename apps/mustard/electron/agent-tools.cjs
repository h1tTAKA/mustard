// MCP 서버·스킬 관리 — 에이전트들의 설정 파일이 원본(우리 저장소에 따로 안 둠). Claude·Codex·Grok은 각 CLI로 바꾸고, OpenCode·Cursor·Gemini는 설정 JSON의 그 항목만.
// 화면에는 이름·종류·에이전트와 짧은 요약만 — 환경변수·헤더·인자 값(비밀일 수 있음)은 main 밖으로 안 나감.
// 한계: CLI에 넘기는 환경변수·헤더는 그 명령이 도는 잠깐 동안 같은 컴퓨터의 프로세스 목록에 보임(각 CLI의 정해진 방법).
const { readFileSync, existsSync, readdirSync, statSync, realpathSync, renameSync } = require("node:fs");
const { join, dirname, basename } = require("node:path");
const { homedir } = require("node:os");
const { execFile } = require("node:child_process");
const { writeAtomic, cliEnv, NAME: OWN } = require("./mustard-mcp-install.cjs");

const NAME_RE = /^(?!__proto__$)[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/, ENV_RE = /^[A-Za-z_][A-Za-z0-9_]*$/, HEADER_RE = /^[A-Za-z0-9-]+$/;
const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const strs = (o) => (isObj(o) ? Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "string")) : {});
const parseJson = (t) => JSON.parse(t.replace(/^\uFEFF/, ""));

const AGENTS = [
  { id: "claude", label: "Claude Code", kind: "cli", file: (h, e) => (e.CLAUDE_CONFIG_DIR?.trim() ? join(e.CLAUDE_CONFIG_DIR.trim(), ".claude.json") : join(h, ".claude.json")), key: "mcpServers" },
  { id: "codex", label: "Codex", kind: "cli", file: (h, e) => join(e.CODEX_HOME?.trim() || join(h, ".codex"), "config.toml") },
  { id: "grok", label: "Grok", kind: "cli", file: (h) => join(h, ".grok", "config.toml") },
  { id: "opencode", label: "OpenCode", kind: "json", file: (h) => join(h, ".config", "opencode", "opencode.json"), key: "mcp" },
  { id: "cursor", label: "Cursor", kind: "json", file: (h) => join(h, ".cursor", "mcp.json"), key: "mcpServers" },
  { id: "gemini", label: "Gemini", kind: "json", file: (h) => join(h, ".gemini", "settings.json"), key: "mcpServers" },
];

// ── 읽기: 파일 → { 이름: 정의 | null(읽었지만 옮길 수 없는 모양) } ──
// 정의 = { command, args, env } 또는 { url, headers, sse? }
// 옮길 때 빠지면 뜻이 달라지는 것(쓸 도구 제한, 기다리는 시간, 폴더, 로그인, 글이 아닌 값, ${변수} 참조)이 있으면 null — 반쪽만 옮기지 않게
const KEYS = new Set(["command", "args", "env", "environment", "url", "httpUrl", "serverUrl", "headers", "http_headers", "type", "enabled", "disabled", "description"]);
const isOff = (v) => isObj(v) && (v.enabled === false || v.disabled === true);
const allStr = (o) => o === undefined || (isObj(o) && Object.values(o).every((x) => typeof x === "string"));
function fromJson(v, id) {
  if (!isObj(v) || Object.keys(v).some((k) => !KEYS.has(k)) || ![v.env, v.environment, v.headers].every(allStr) || (v.args !== undefined && !Array.isArray(v.args)) || /\$\{\w|\{(env|file):|"\$\w+"/.test(JSON.stringify(v))) return null;
  const url = v.httpUrl ?? v.url ?? v.serverUrl, has = (...ks) => ks.some((k) => v[k] !== undefined && Object.keys(Object(v[k])).length > 0);
  if (typeof url === "string" ? has("command", "args", "env", "environment") : has("headers")) return null; // 주소인데 환경변수, 명령인데 헤더 — 한쪽이 빠짐
  if (typeof url === "string") return { url, headers: strs(v.headers), ...(v.type === "sse" || (id === "gemini" && v.httpUrl === undefined && v.type !== "http") ? { sse: true } : {}) };
  const all = Array.isArray(v.command) ? v.command : typeof v.command === "string" ? [v.command, ...(Array.isArray(v.args) ? v.args : [])] : [];
  return all.length && all.every((x) => typeof x === "string") ? { command: all[0], args: all.slice(1), env: strs(v.env ?? v.environment) } : null;
}
// TOML은 [mcp_servers.이름] 표만 — 값은 "글"·['글']·["글", …]만 알아봄. 다른 모양이 있으면 이름만 보이고 옮기기는 막음(반쪽만 옮기지 않게)
function tomlVal(s) {
  const t = s.trim();
  if (/^'[^']*'$/.test(t)) return t.slice(1, -1);
  try { const v = JSON.parse(t.replace(/,\s*\]$/, "]")); return v; } catch { return undefined; }
}
// 서버가 [mcp_servers.이름] 표가 아닌 모양(mcp_servers.x.command = …, mcp_servers = { … })으로 적혀 있으면 못 읽는 파일로 침 — 없는 줄 알고 덮지 않게
function fromToml(text, offs = new Set()) {
  const out = Object.create(null), odd = new Set(), no = () => { throw new Error("unreadable"); };
  let name = null, sub = null, open = null, bare = false;
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (open) { // 여러 줄 배열
      open.v += raw.replace(/^\s*#.*$/, "");
      if (/\]\s*(#.*)?$/.test(raw)) { put(open.k, open.v); open = null; }
      continue;
    }
    const h = /^\s*\[([^[\]]+)\]\s*(#.*)?$/.exec(raw);
    if (h) {
      const t = h[1].trim(), m = /^mcp_servers\.(?:"([^"\\]+)"|'([^']+)'|([\w-]+))(?:\.(.+))?$/.exec(t);
      bare = t === "mcp_servers"; if (!m && !bare && /^["']?mcp_servers\b/.test(t)) no();
      name = m ? m[1] ?? m[2] ?? m[3] : null; sub = m?.[4] ?? null;
      if (name) out[name] ??= {};
      if (name && sub && !["env", "http_headers", "headers"].includes(sub)) odd.add(name);
      continue;
    }
    if (/^\s*\[/.test(raw)) { if (/^\s*\[+\s*["']?mcp_servers\b/.test(raw)) no(); name = null; bare = false; continue; }
    if (!raw.trim() || /^\s*#/.test(raw)) continue;
    if (!name) { if (bare || /^\s*["']?mcp_servers["']?\s*[.=]/.test(raw)) no(); continue; }
    const kv = /^\s*(?:"([^"]+)"|([\w-]+))\s*=\s*(.*)$/.exec(raw);
    if (!kv) { odd.add(name); continue; } // env.K = … 같은 모양
    const k = kv[1] ?? kv[2], v = kv[3];
    if (v.startsWith("[") && !/\]\s*(#.*)?$/.test(v)) open = { k, v }; else put(k, v);
  }
  if (open) no();
  function put(k, v) {
    const s = out[name], val = tomlVal(v) ?? tomlVal(v.replace(/\s+#[^"']*$/, ""));
    if (sub) { if (typeof val === "string") (s[sub === "env" ? "env" : "headers"] ??= {})[k] = val; else odd.add(name); return; }
    if (k === "env" || k === "http_headers" || k === "headers") { // env = { A = "b" }
      const o = {}; let ok = /^\{.*\}\s*$/.test(v);
      for (const p of v.replace(/^\{|\}\s*$/g, "").split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).filter((x) => x.trim())) { const m = /^\s*(?:"([^"]+)"|([\w-]+))\s*=\s*(.+)$/.exec(p), x = m && tomlVal(m[3]); if (typeof x === "string") o[m[1] ?? m[2]] = x; else ok = false; }
      if (ok) s[k === "env" ? "env" : "headers"] = o; else odd.add(name);
      return;
    }
    if (["command", "url", "args"].includes(k)) { if (val === undefined) odd.add(name); else s[k] = val; }
    else if (!KEYS.has(k)) odd.add(name);
    if (k === "enabled" && val === false) offs.add(name);
  }
  return Object.fromEntries(Object.entries(out).map(([n, s]) => [n, odd.has(n) ? null : fromJson(s)]));
}
function readAgent(a, { home, env }) {
  const f = a.file(home, env);
  if (!existsSync(f)) return { file: f, servers: {}, offs: new Set(), state: a.kind === "json" && existsSync(dirname(f)) ? "ok" : "none" };
  try {
    const text = readFileSync(f, "utf8"), offs = new Set();
    if (f.endsWith(".toml")) return { file: f, servers: fromToml(text, offs), offs, state: "ok" };
    const doc = text.trim() ? parseJson(text) : {};
    if (!isObj(doc) || (doc[a.key] !== undefined && !isObj(doc[a.key]))) return { file: f, servers: {}, offs, state: "unreadable" };
    const all = Object.entries(doc[a.key] ?? {}); for (const [n, v] of all) if (isOff(v)) offs.add(n);
    return { file: f, servers: Object.fromEntries(all.map(([n, v]) => [n, fromJson(v, a.id)])), offs, state: "ok" };
  } catch { return { file: f, servers: {}, offs: new Set(), state: "unreadable" }; }
}
// 화면에 보일 짧은 요약 — 주소는 호스트까지만, 명령은 이름과(npx 등이면) 바로 뒤의 패키지 이름까지만(--key 값 같은 것이 보이지 않게)
const RUNNERS = /^(npx|bunx|uvx|pnpx|node|python3?|deno)$/;
function brief(d) {
  if (!d) return "";
  if (d.url) { try { return new URL(d.url).host; } catch { return ""; } }
  const word = d.command.trim().split(/\s+/)[0], cmd = word.includes("=") ? "" : basename(word); // 명령 한 줄을 통째로 적은 설정이면 첫 낱말만(뒤에 --key 값이 있을 수 있음)
  const first = d.args.find((x) => !/^(-y|--yes|-q|--quiet|-u)$/.test(x));
  return RUNNERS.test(cmd) && first && /^[@\w./][@\w./-]{0,99}$/.test(first) ? `${cmd} ${basename(first) === first || first.startsWith("@") ? first : basename(first)}` : cmd;
}
const ctxOf = (o = {}) => ({ home: o.home ?? homedir(), env: o.env ?? process.env, clis: o.clis ?? {}, run: o.run ?? runCli });
// 오류 글은 자르지 않고 줌(가린 다음 자름). err.message에는 명령줄이 통째로 들어 있어 안 씀
function runCli(cmd, args, home) {
  return new Promise((res) => execFile(cmd, args, { timeout: 30_000, cwd: home, env: cliEnv(cmd) }, (err, _o, stderr) => res({ ok: !err, out: String(stderr || "").trim() || (err?.killed ? "timeout" : `exit ${err?.code ?? "?"}`) })));
}

function listMcp(o) {
  const c = ctxOf(o), agents = [], by = new Map();
  for (const a of AGENTS) {
    const r = readAgent(a, c), usable = a.kind === "json" ? r.state === "ok" : !!c.clis[a.id];
    if (r.state === "none" && !usable) continue; // 안 깔림
    agents.push({ id: a.id, label: a.label, ok: usable && r.state !== "unreadable", unreadable: r.state === "unreadable" });
    for (const [n, d] of Object.entries(r.servers)) {
      const s = by.get(n) ?? { name: n, own: n === OWN, remote: false, brief: "", agents: [], off: [], movable: false };
      s.agents.push(a.id); if (r.offs.has(n)) s.off.push(a.id); // off = 있지만 그 에이전트 설정에서 꺼 둠
      if (d) { s.movable = NAME_RE.test(n); s.brief ||= brief(d); s.remote ||= !!d.url; }
      by.set(n, s);
    }
  }
  return { agents, servers: [...by.values()].sort((x, y) => x.name.localeCompare(y.name)) };
}

// ── 쓰기 ──
function jsonEntry(id, d) {
  if (id === "opencode") return d.url ? { type: "remote", url: d.url, ...(Object.keys(d.headers).length ? { headers: d.headers } : {}), enabled: true } : { type: "local", command: [d.command, ...d.args], ...(Object.keys(d.env).length ? { environment: d.env } : {}), enabled: true };
  if (d.url) return { [id === "gemini" && !d.sse ? "httpUrl" : "url"]: d.url, ...(Object.keys(d.headers).length ? { headers: d.headers } : {}) };
  return { command: d.command, args: d.args, ...(Object.keys(d.env).length ? { env: d.env } : {}) };
}
function editJson(a, c, edit) {
  const f = a.file(c.home, c.env), text = existsSync(f) ? readFileSync(f, "utf8") : "";
  const doc = text.trim() ? parseJson(text) : {}; // 주석 든 파일 등은 여기서 실패 — 손대지 않음
  if (!isObj(doc) || (doc[a.key] !== undefined && !isObj(doc[a.key]))) throw new Error("unreadable");
  const servers = { ...doc[a.key] }; edit(servers);
  writeAtomic(f, (text.startsWith("\uFEFF") ? "\uFEFF" : "") + JSON.stringify({ ...doc, [a.key]: servers }, null, 2) + "\n");
}
function cliAdd(id, name, d) {
  const env = Object.entries(d.env ?? {}).map(([k, v]) => `${k}=${v}`), heads = Object.entries(d.headers ?? {}).map(([k, v]) => `${k}: ${v}`);
  if (id === "codex") {
    if (d.url) { if (d.sse) throw new Error("sse-unsupported"); if (heads.length) throw new Error("headers-unsupported"); return ["mcp", "add", name, "--url", d.url]; }
    return ["mcp", "add", name, ...env.flatMap((e) => ["--env", e]), "--", d.command, ...d.args];
  }
  const s = ["mcp", "add", "-s", "user"]; // -e·-H는 뒤의 값을 여러 개 먹음(#1041) → 이름 뒤에
  if (d.url) return [...s, "--transport", d.sse ? "sse" : "http", name, d.url, ...heads.flatMap((h) => ["-H", h])];
  return [...s, name, ...env.flatMap((e) => ["-e", e]), "--", d.command, ...d.args];
}
function checkDef(d) {
  if (!isObj(d)) throw new Error("bad definition");
  if (d.url !== undefined) {
    let u; try { u = new URL(d.url); } catch { throw new Error("bad url"); }
    if (!/^https?:$/.test(u.protocol)) throw new Error("bad url");
    const headers = strs(d.headers);
    if (Object.entries(headers).some(([k, v]) => !HEADER_RE.test(k) || /[\r\n]/.test(v))) throw new Error("bad header");
    return { url: d.url, headers, ...(d.sse ? { sse: true } : {}) };
  }
  if (typeof d.command !== "string" || !d.command.trim() || d.command.startsWith("-") || !Array.isArray(d.args) || d.args.some((x) => typeof x !== "string")) throw new Error("bad command");
  const env = strs(d.env);
  if (Object.keys(env).some((k) => !ENV_RE.test(k))) throw new Error("bad env");
  return { command: d.command, args: d.args, env };
}
async function addMcp(o, { name, agent, def }) {
  const c = ctxOf(o), a = AGENTS.find((x) => x.id === agent);
  if (!a || typeof name !== "string" || !NAME_RE.test(name) || name === OWN) throw new Error("bad name");
  const d = checkDef(def), now = readAgent(a, c);
  if (now.state === "unreadable") throw new Error("unreadable");
  if (Object.hasOwn(now.servers, name)) throw new Error("exists"); // 있던 것을 말없이 덮지 않음
  if (a.kind === "json") editJson(a, c, (s) => { s[name] = jsonEntry(a.id, d); });
  else {
    if (!c.clis[a.id]) throw new Error("no-cli");
    const r = await c.run(c.clis[a.id], cliAdd(a.id, name, d), c.home);
    if (!r.ok) throw new Error(`cli: ${short(r.out, d)}`);
  }
}
// CLI 오류 글에 우리가 넘긴 비밀이 나올 수 있어 가림 — 통째로, 조각으로("Bearer x"의 x, --key=x의 x, 주소의 ?token=x), 따옴표 안 모양으로. 긴 것부터 가리고 그다음 자름
function short(s, d) {
  const vals = [...Object.values(d?.env ?? {}), ...Object.values(d?.headers ?? {}), ...(d?.args ?? []), ...(d?.url ? [d.url] : [])];
  let dec = []; try { const u = new URL(d.url); dec = [...u.searchParams.values(), u.password, decodeURIComponent(u.password)]; } catch { /* 주소 아님 */ }
  const all = [...vals, ...dec, ...vals.flatMap((v) => [...v.split(/[\s=?&/]+/), ...v.split(/[\s=?&/:@]+/)]).filter((x) => x.length > 5)].filter((v) => v.length > 3).flatMap((v) => [v, JSON.stringify(v).slice(1, -1)]);
  return [...new Set(all)].sort((a, b) => b.length - a.length).reduce((x, v) => x.split(v).join("•••"), s).split("\n")[0].slice(0, 200);
}
// 이미 있는 정의를 그대로 다른 에이전트에(거기서 꺼 뒀어도 됨 — 사람이 이 에이전트에서 켜려고 누른 것) — 값은 화면을 거치지 않음
async function copyMcp(o, { name, agent }) {
  const c = ctxOf(o);
  const from = AGENTS.filter((a) => a.id !== agent).map((a) => readAgent(a, c)).filter((r) => Object.hasOwn(r.servers, name) && r.servers[name]);
  const src = from.find((r) => !r.offs.has(name)) ?? from[0]; // 켜져 있는 것 먼저 — 꺼 둔 것은 옛것일 수 있음
  if (!src) throw new Error("cannot copy");
  return addMcp(o, { name, agent, def: src.servers[name] });
}
async function removeMcp(o, { name, agent }) {
  const c = ctxOf(o), a = AGENTS.find((x) => x.id === agent), had = a ? readAgent(a, c).servers : {};
  if (!a || typeof name !== "string" || name === OWN || name.startsWith("-") || !Object.hasOwn(had, name)) throw new Error("not found");
  if (a.kind === "json") return editJson(a, c, (s) => { delete s[name]; });
  if (!c.clis[a.id]) throw new Error("no-cli");
  const r = await c.run(c.clis[a.id], ["mcp", "remove", ...(a.id === "codex" ? [] : ["-s", "user"]), name], c.home);
  if (!r.ok) throw new Error(`cli: ${short(r.out, had[name])}`);
}

// ── 스킬: 폴더마다 SKILL.md. 끄기 = SKILL.md.off로 이름만 바꿈(내용은 그대로, 다시 켤 수 있음) ──
const SKILL_DIRS = [["claude", ".claude/skills"], ["codex", ".codex/skills"], ["shared", ".agents/skills"]];
function describe(f) {
  let t; try { if (statSync(f).size > 256 * 1024) return ""; t = readFileSync(f, "utf8"); } catch { return ""; }
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(t); if (!m) return "";
  const d = /^description:[ \t]*(.*(?:\r?\n[ \t]+.*)*)/m.exec(m[1])?.[1] ?? "";
  return d.replace(/^[>|][+-]?\s*/, "").replace(/\s+/g, " ").trim().replace(/^(["'])(.*)\1$/, "$2").slice(0, 300);
}
function listSkills(o) {
  const { home } = ctxOf(o), by = new Map(); // 실제 폴더로 묶음 — 링크로 여러 에이전트가 같이 쓰는 스킬은 한 줄
  for (const [id, rel] of SKILL_DIRS) {
    let names; try { names = readdirSync(join(home, rel)); } catch { continue; }
    for (const n of names) {
      if (n.startsWith(".")) continue;
      let dir; try { dir = realpathSync(join(home, rel, n)); } catch { continue; }
      const on = existsSync(join(dir, "SKILL.md")), off = !on && existsSync(join(dir, "SKILL.md.off"));
      if (!on && !off) continue;
      const s = by.get(dir) ?? { name: n, dir, on, description: describe(join(dir, on ? "SKILL.md" : "SKILL.md.off")), where: [] };
      if (!s.where.includes(id)) s.where.push(id);
      by.set(dir, s);
    }
  }
  return [...by.values()].sort((x, y) => x.name.localeCompare(y.name));
}
const findSkill = (o, dir) => { const s = listSkills(o).find((x) => x.dir === dir); if (!s) throw new Error("not found"); return s; }; // 목록에 있는 폴더만
function setSkill(o, { dir, on }) {
  const s = findSkill(o, dir);
  if (s.on === !!on) return;
  const [from, to] = on ? ["SKILL.md.off", "SKILL.md"] : ["SKILL.md", "SKILL.md.off"];
  if (existsSync(join(dir, to))) throw new Error("both"); // 둘 다 있으면 하나를 덮게 됨
  renameSync(join(dir, from), join(dir, to));
}

module.exports = { listMcp, addMcp, copyMcp, removeMcp, listSkills, setSkill, findSkill, fromToml, brief, cliAdd };
