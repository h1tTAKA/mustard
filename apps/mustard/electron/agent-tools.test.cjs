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
  assert.throws(() => T.setSkill(o, { dir: join(home, ".codex"), on: false }), /not found/, "목록에 없는 폴더는 안 건드림");
  console.log("agent-tools ok");
})().catch((e) => { console.error(e); process.exit(1); });
