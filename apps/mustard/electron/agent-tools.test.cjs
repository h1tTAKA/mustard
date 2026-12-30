// MCP·스킬 관리 점검 — 임시 홈에서만
const assert = require("node:assert");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, realpathSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const T = require("./agent-tools.cjs");

(async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "tools-"))), calls = [];
  const o = { home, env: {}, clis: { claude: "/bin/claude", codex: "/bin/codex" }, run: async (cmd, args) => { calls.push([cmd, ...args]); return { ok: true, out: "" }; } };
  const put = (p, t) => { mkdirSync(join(home, p, ".."), { recursive: true }); writeFileSync(join(home, p), t); };
  put(".claude.json", JSON.stringify({ other: 1, mcpServers: { mustard: { command: "/x", args: [] }, files: { command: "npx", args: ["-y", "@acme/files", "--key", "SECRET1"], env: { API_KEY: "SECRET2" } }, web: { type: "http", url: "https://mcp.acme.dev/x?token=SECRET3", headers: { Authorization: "Bearer SECRET4" } } } }));
  put(".codex/config.toml", `model = "x"\n[mcp_servers.docs]\ncommand = "node"\nargs = [\n  "/a/b/server.js",\n  "--v",\n]\n[mcp_servers.docs.env]\nK = "v#1"\n[mcp_servers."inline"]\ncommand = 'uvx' # 주석\nargs = ["tool"]\nenv = { A = "1,2", B = "x" }\n[mcp_servers.tok]\nurl = "https://t.dev/mcp"\nbearer_token_env_var = "TOK"\n[other]\ncommand = "no"\n`);
  put(".cursor/mcp.json", JSON.stringify({ keep: true, mcpServers: { files: { command: "npx", args: ["old"] } } }));

  const l = T.listMcp(o);
  assert.deepStrictEqual(l.agents.map((a) => [a.id, a.ok]), [["claude", true], ["codex", true], ["cursor", true]], "안 깔린 에이전트는 안 나옴");
  assert.deepStrictEqual(l.servers.map((s) => [s.name, s.agents.join("+"), s.brief, s.movable]), [["docs", "codex", "node server.js", true], ["files", "claude+cursor", "npx @acme/files", true], ["inline", "codex", "uvx tool", true], ["mustard", "claude", "x", true], ["tok", "codex", "", false], ["web", "claude", "mcp.acme.dev", true]]);
  assert.ok(!/SECRET|v#1/.test(JSON.stringify(l)), "비밀 값은 목록에 없음");
  assert.deepStrictEqual(T.fromToml(readFileSync(join(home, ".codex/config.toml"), "utf8")).docs, { command: "node", args: ["/a/b/server.js", "--v"], env: { K: "v#1" } });
  assert.deepStrictEqual(T.fromToml(readFileSync(join(home, ".codex/config.toml"), "utf8")).inline.env, { A: "1,2", B: "x" });

  // 요약에 옵션 값이 안 나옴
  const B = (command, ...args) => T.brief({ command, args, env: {} });
  assert.deepStrictEqual([B("npx", "-y", "pkg", "--token", "sk-1"), B("npx", "--token", "sk-1"), B("npx", "-y", "--api-key", "sk-1", "pkg"), B("node", "/a/s.js", "sk-1"), B("srv", "sk-1"), B("npx -y @a/b --key sk-1"), B("KEY=sk-1 npx x")], ["npx pkg", "npx", "npx", "node s.js", "srv", "npx", ""]);
  // 다 못 옮기는 것·꺼 둔 것
  const off = new Set(), odd = T.fromToml(`[mcp_servers]\n# 주석\n[mcp_servers.a]\ncommand = "x"\nenabled = false\n[mcp_servers.b]\ncommand = "x"\nenabled_tools = ["read"]\n[mcp_servers.c]\ncommand = "x"\nenv.K = "v"\n[mcp_servers.e]\ncommand = "x"\ntool_timeout_sec = 300\n[mcp_servers.f]\ncommand = "x"\nargs = "-y p"\n[projects."/a[b]"]\ncommand = "no"\n[mcp_servers.'d']\ncommand = "x"\n`, off);
  assert.deepStrictEqual(odd, { a: { command: "x", args: [], env: {} }, b: null, c: null, e: null, f: null, d: { command: "x", args: [], env: {} } }); assert.deepStrictEqual([...off], ["a"]);
  for (const t of ['mcp_servers.docs.command = "x"', 'mcp_servers = { docs = { command = "x" } }', '[mcp_servers]\ndocs = { command = "x" }', '[mcp_servers]\ndocs.command = "x"', '["mcp_servers".docs]\ncommand = "x"', '[ mcp_servers . docs ]\ncommand = "x"']) {
    assert.throws(() => T.fromToml(t), /unreadable/, t);
  }
  const h2 = realpathSync(mkdtempSync(join(tmpdir(), "tools2-"))), o2 = { ...o, home: h2 }; mkdirSync(join(h2, ".codex")); mkdirSync(join(h2, ".cursor")); writeFileSync(join(h2, ".codex/config.toml"), 'mcp_servers.docs.command = "x"');
  const n0 = calls.length; await assert.rejects(T.addMcp(o2, { name: "docs", agent: "codex", def: { command: "y", args: [] } }), /unreadable/); assert.strictEqual(calls.length, n0, "못 읽으면 CLI도 안 부름");
  writeFileSync(join(h2, ".cursor/mcp.json"), JSON.stringify({ mcpServers: { a: { command: "x", disabled: true }, b: { command: "x", includeTools: ["r"] }, c: { command: "x", env: { K: "${TOKEN}" } }, d: { command: "x", env: { N: 1 } } } }));
  assert.deepStrictEqual(T.listMcp(o2).servers.map((s) => [s.name, s.off.join(), s.movable]), [["a", "cursor", true], ["b", "", false], ["c", "", false], ["d", "", false]]);

  writeFileSync(join(h2, ".cursor/mcp.json"), JSON.stringify({ mcpServers: { h: { command: "x", headers: { A: "1" } }, u: { url: "https://a.b", env: { A: "1" } }, two: { command: "new", args: [] }, e: { url: "https://a.b", env: {} } } }));
  writeFileSync(join(h2, ".claude.json"), JSON.stringify({ mcpServers: { two: { command: "old", args: [], disabled: true } } })); writeFileSync(join(h2, ".codex/config.toml"), "");
  assert.deepStrictEqual(T.listMcp(o2).servers.map((s) => [s.name, s.movable]), [["e", true], ["h", false], ["two", true], ["u", false]]);
  await T.copyMcp(o2, { name: "two", agent: "codex" }); assert.deepStrictEqual(calls.at(-1).slice(-2), ["--", "new"], "켜져 있는 것에서 옮김");

  // 옮기기 — 값 그대로, 다른 설정은 안 건드림
  await T.copyMcp(o, { name: "docs", agent: "cursor" });
  const cur = JSON.parse(readFileSync(join(home, ".cursor/mcp.json"), "utf8"));
  assert.deepStrictEqual(cur, { keep: true, mcpServers: { files: { command: "npx", args: ["old"] }, docs: { command: "node", args: ["/a/b/server.js", "--v"], env: { K: "v#1" } } } });
  await assert.rejects(T.copyMcp(o, { name: "files", agent: "cursor" }), /exists/, "있던 것을 덮지 않음");
  await assert.rejects(T.copyMcp(o, { name: "tok", agent: "cursor" }), /cannot copy/, "다 못 옮기는 것은 안 옮김");
  await T.copyMcp(o, { name: "files", agent: "codex" });
  assert.deepStrictEqual(calls.at(-1), ["/bin/codex", "mcp", "add", "files", "--env", "API_KEY=SECRET2", "--", "npx", "-y", "@acme/files", "--key", "SECRET1"]);
  await assert.rejects(T.copyMcp(o, { name: "web", agent: "codex" }), /headers-unsupported/);
  await T.copyMcp(o, { name: "docs", agent: "claude" });
  assert.deepStrictEqual(calls.at(-1), ["/bin/claude", "mcp", "add", "-s", "user", "docs", "-e", "K=v#1", "--", "node", "/a/b/server.js", "--v"]);

  // 더하기·빼기
  for (const [name, def] of [["a b", { command: "x", args: [] }], ["--x", { command: "x", args: [] }], ["mustard", { command: "x", args: [] }], ["n", { url: "file:///etc" }], ["n", { command: "", args: [] }], ["n", { command: "x", args: [], env: { "A B": "1" } }], ["n", { url: "https://a.b", headers: { A: "x\ny" } }]])
    await assert.rejects(T.addMcp(o, { name, agent: "cursor", def }), /bad/, JSON.stringify([name, def]));
  await T.addMcp(o, { name: "r", agent: "claude", def: { url: "https://a.b/mcp", headers: { "X-K": "1" } } });
  assert.deepStrictEqual(calls.at(-1).slice(1), ["mcp", "add", "-s", "user", "--transport", "http", "r", "https://a.b/mcp", "-H", "X-K: 1"]);
  await assert.rejects(T.addMcp({ ...o, run: async () => ({ ok: false, out: "bad TOPSECRET" }) }, { name: "z", agent: "claude", def: { command: "x", args: [], env: { K: "TOPSECRET" } } }), (e) => /•••/.test(e.message) && !/TOPSECRET/.test(e.message), "오류 글에서도 비밀을 가림");
  const leak = async (def, out) => { let m = ""; await T.addMcp({ ...o, run: async () => ({ ok: false, out }) }, { name: "z", agent: "claude", def }).catch((e) => { m = e.message; }); assert.ok(m.startsWith("cli: ") && !/sk-/.test(m), m); };
  await leak({ url: "https://a.b/mcp?token=sk-12345", headers: {} }, "cannot reach https://a.b/mcp?token=sk-12345"); await leak({ url: "https://a.b/mcp?token=sk-12345", headers: {} }, "bad token sk-12345");
  await leak({ url: "https://a.b/mcp", headers: { Authorization: "Bearer sk-abcdef" } }, "401 for sk-abcdef"); await leak({ command: "x", args: ["--key=sk-abcdef"] }, "no sk-abcdef");
  await leak({ command: "x", args: [], env: { K: `sk-${"q".repeat(150)}` } }, `${"e".repeat(150)} sk-${"q".repeat(150)}`); // 자르는 자리에 걸친 비밀
  await leak({ command: "x", args: [], env: { DB: "postgres://me:sk-hunter@h/db" } }, "auth failed for sk-hunter");
  await assert.rejects(T.addMcp(o, { name: "__proto__", agent: "cursor", def: { command: "x", args: [] } }), /bad name/);
  put(".gemini/settings.json", JSON.stringify({ mcpServers: { ev: { url: "https://a.b/sse" }, ht: { httpUrl: "https://a.b/mcp" } } }));
  await T.copyMcp(o, { name: "ev", agent: "claude" }); assert.ok(calls.at(-1).join(" ").includes("--transport sse ev"), "Gemini의 url은 SSE"); await assert.rejects(T.copyMcp(o, { name: "ev", agent: "codex" }), /sse-unsupported/); await T.copyMcp(o, { name: "ht", agent: "claude" }); assert.ok(calls.at(-1).join(" ").includes("--transport http ht"));
  const quiet = await T.addMcp({ ...o, run: undefined, clis: { claude: "/usr/bin/false" } }, { name: "z", agent: "claude", def: { command: "x", args: ["sk-abcdef"] } }).catch((e) => e.message); assert.strictEqual(quiet, "cli: exit 1", "명령줄이 오류 글에 안 나옴");
  // PATH에 없는 자리의 node로 도는 CLI(Dock에서 켠 앱) — 옆에 있는 것을 찾음
  assert.ok(!require("./mustard-mcp-install.cjs").cliEnv("codex").PATH.startsWith("."), "경로 없는 이름이면 지금 폴더를 PATH에 넣지 않음");
  put("nv/bin/node-x", "#!/bin/sh\nexit 0\n"); put("nv/bin/codex", "#!/usr/bin/env node-x\n"); for (const f of ["node-x", "codex"]) require("node:fs").chmodSync(join(home, "nv/bin", f), 0o755);
  await T.addMcp({ ...o, run: undefined, clis: { codex: join(home, "nv/bin/codex") } }, { name: "z", agent: "codex", def: { command: "x", args: [] } });
  await T.removeMcp(o, { name: "docs", agent: "cursor" });
  assert.ok(!JSON.parse(readFileSync(join(home, ".cursor/mcp.json"), "utf8")).mcpServers.docs);
  await assert.rejects(T.removeMcp(o, { name: "mustard", agent: "claude" }), /not found/, "우리 것은 못 뺌(켤 때 다시 들어옴)");
  await T.removeMcp(o, { name: "files", agent: "claude" });
  assert.deepStrictEqual(calls.at(-1), ["/bin/claude", "mcp", "remove", "-s", "user", "files"]);
  const jsonc = '{ // 주석\n "mcpServers": {} }'; put(".cursor/mcp.json", jsonc);
  await assert.rejects(T.addMcp(o, { name: "n", agent: "cursor", def: { command: "x", args: [] } }), /unreadable/); assert.strictEqual(readFileSync(join(home, ".cursor/mcp.json"), "utf8"), jsonc, "못 읽는 파일은 그대로");

  // 스킬
  put(".agents/skills/one/SKILL.md", "---\nname: one\ndescription: >\n  여러 줄\n  설명\n---\n본문"); put(".claude/skills/two/SKILL.md", "---\ndescription: \"둘: 콜론\"\n---\n"); put(".claude/skills/none/readme.md", "x");
  symlinkSync(join(home, ".agents/skills/one"), join(home, ".claude/skills/one"));
  assert.deepStrictEqual(T.listSkills(o).map((s) => [s.name, s.on, s.description, s.where.join("+")]), [["one", true, "여러 줄 설명", "claude+shared"], ["two", true, "둘: 콜론", "claude"]]);
  const dir = join(home, ".claude/skills/two");
  T.setSkill(o, { dir, on: false }); assert.ok(!existsSync(join(dir, "SKILL.md")) && existsSync(join(dir, "SKILL.md.off")));
  assert.strictEqual(T.listSkills(o).find((s) => s.name === "two").on, false); T.setSkill(o, { dir, on: true }); assert.ok(existsSync(join(dir, "SKILL.md")));
  put(".claude/skills/two/SKILL.md.off", "옛것"); assert.throws(() => T.setSkill(o, { dir, on: false }), /both/); assert.strictEqual(readFileSync(join(dir, "SKILL.md.off"), "utf8"), "옛것", "덮지 않음");
  assert.throws(() => T.setSkill(o, { dir: join(home, ".codex"), on: false }), /not found/, "목록에 없는 폴더는 안 건드림");
  console.log("agent-tools ok");
})().catch((e) => { console.error(e); process.exit(1); });
