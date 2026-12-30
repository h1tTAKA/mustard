// repo-create 점검 — node electron/repo-create.test.cjs
const assert = require("node:assert");
const { mkdtempSync, mkdirSync, writeFileSync, existsSync, chmodSync, rmSync, readFileSync, realpathSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const r = require("./repo-create.cjs");

const url = (s) => r.parseRepoUrl(s)?.url ?? null, name = (s) => r.parseRepoUrl(s)?.name ?? null;
assert.strictEqual(url("owner/repo"), "https://github.com/owner/repo.git");
assert.strictEqual(name("https://github.com/o/r.git"), "r");
assert.strictEqual(url("https://github.com/o/r/tree/main/src?tab=x#L1"), "https://github.com/o/r");
assert.strictEqual(url("https://github.com/o/r/"), "https://github.com/o/r");
assert.strictEqual(name("git@github.com:o/my.repo.git"), "my.repo");
assert.strictEqual(name("ssh://git@host:22/o/r.git"), "r");
for (const bad of ["", "-u", "--upload-pack=x", "ext::sh -c id", "file:///etc", "/etc/passwd", "../x", "./x", "a b/c", "https://", "https://github.com", "ssh://-oProxyCommand=x/a", "git@-host:a/b", "git@host:-x", "git@host::x", "owner/..", "ssh://git:pw@h/a", "ssh://%2doProxyCommand=x@h/a", "https://h/..", null, 3]) assert.strictEqual(r.parseRepoUrl(bad), null, `막혀야: ${bad}`);
for (const bad of ["", ".", "..", "a/b", "a\\b", "-x", " a", "a\n", "x".repeat(101)]) assert.ok(!r.validName(bad), `이름 막혀야: ${JSON.stringify(bad)}`);
assert.ok(r.validName(".dotfiles") && r.validName("한글 이름"));
assert.strictEqual(r.progressOf("Receiving objects:   0% (0/9)\rReceiving objects: 100% (9/9)"), 80);
assert.doesNotThrow(() => r.parseRepoUrl("ssh://%zz@host/r"));
assert.strictEqual(r.splitLogin("https://h/a").args.length, 0);
assert.strictEqual(r.splitLogin("https://u:a%0ab@h/a"), null); assert.strictEqual(r.splitLogin("https://%zz@h/a"), null);
{ // 진짜 git에게 물어봄 — 그 서버에만 답하고, 인자엔 토큰이 없음
  const l = r.splitLogin("https://me:s%40c@h.test/o/r");
  assert.ok(l.url === "https://h.test/o/r" && !l.args.join(" ").includes("s@c"));
  const ask = (host) => { try { return execFileSync("git", [...l.args, "credential", "fill"], { input: `protocol=https\nhost=${host}\n\n`, env: { PATH: process.env.PATH, HOME: "/nonexistent", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", ...l.env }, stdio: ["pipe", "pipe", "ignore"] }).toString(); } catch { return ""; } };
  assert.match(ask("h.test"), /username=me\npassword=s@c/); assert.strictEqual(ask("other.test"), "");
}
assert.strictEqual(r.progressOf("Cloning into"), null);
assert.strictEqual(r.mask("fatal: https://me:tok@h/x"), "fatal: https://…@h/x");
assert.deepStrictEqual(["fatal: Could not resolve host: x", "remote: Repository not found.", "fatal: could not read Username for 'https://h': terminal prompts disabled", "Host key verification failed."].map(r.cloneErrorKind), ["offline", "notFound", "auth", "hostKey"]);

(async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "repo-create-")));
  try {
    const made = await r.createRepo({ parent: base, name: "new" });
    assert.ok(made.ok && existsSync(join(base, "new", ".git")));
    assert.strictEqual(readFileSync(join(base, "new", ".git", "HEAD"), "utf8").trim(), "ref: refs/heads/main");
    assert.strictEqual((await r.createRepo({ parent: base, name: "new" })).kind, "exists");
    assert.strictEqual((await r.createRepo({ parent: "rel", name: "a" })).kind, "noParent");
    assert.strictEqual((await r.createRepo({ parent: base, name: "../a" })).kind, "badName");
    // 가짜 git으로 받기: 성공·실패(만든 폴더만 지움)·취소·이미 있는 폴더는 안 건드림
    const fake = (n, body) => { const p = join(base, n); writeFileSync(p, `#!/bin/bash\n${body}`); chmodSync(p, 0o755); return p; };
    const ok = fake("git-ok", 'echo "$@" > "$(dirname "$0")/args"; echo "$GIT_TERMINAL_PROMPT $GIT_ALLOW_PROTOCOL" > "$(dirname "$0")/env"; echo "Receiving objects:  50% (1/2)" >&2; touch "${@: -1}/f"');
    const seen = [];
    const c1 = await r.cloneRepo({ id: "1", url: "o/r", parent: base }, (p) => seen.push(p), ok);
    assert.ok(c1.ok && existsSync(join(base, "r", "f")) && seen.includes(43), JSON.stringify([c1, seen]));
    assert.ok(readFileSync(join(base, "args"), "utf8").includes("-- https://github.com/o/r.git"));
    assert.strictEqual(readFileSync(join(base, "env"), "utf8").trim(), "0 https:http:ssh");
    const bad = fake("git-bad", 'touch "${@: -1}/half"; echo "fatal: Authentication failed for https://u:secret@h/r" >&2; exit 128');
    const c2 = await r.cloneRepo({ id: "2", url: "https://u:secret@h/x/r2", parent: base }, null, bad);
    assert.ok(!c2.ok && c2.kind === "auth" && !c2.detail.includes("secret") && !existsSync(join(base, "r2")), JSON.stringify(c2));
    mkdirSync(join(base, "mine")); writeFileSync(join(base, "mine", "keep"), "1");
    assert.strictEqual((await r.cloneRepo({ id: "3", url: "o/mine", parent: base }, null, bad)).kind, "exists");
    assert.ok(existsSync(join(base, "mine", "keep")), "이미 있던 폴더는 그대로");
    const slow = fake("git-slow", "sleep 30");
    const p = r.cloneRepo({ id: "4", url: "o/slow", parent: base }, null, slow);
    setTimeout(() => assert.ok(r.cancelClone("4")), 200);
    const t0 = Date.now(), c4 = await p;
    assert.ok(c4.kind === "cancelled" && Date.now() - t0 < 5000 && !existsSync(join(base, "slow")), "취소하면 바로 끝나고 폴더가 없어짐");
    // 주소 속 토큰은 인자에 없음
    const tok = fake("git-tok", 'echo "$@" > "$(dirname "$0")/tokargs"');
    assert.ok((await r.cloneRepo({ id: "5", url: "https://u:secret@h/o/tok", parent: base }, null, tok)).ok);
    assert.ok(!readFileSync(join(base, "tokargs"), "utf8").includes("secret"));
    // 끝내라는 신호를 무시해도 취소가 됨
    const deaf = fake("git-deaf", "trap '' TERM; while :; do sleep 0.2; done");
    const d = r.cloneRepo({ id: "8", url: "o/deaf", parent: base }, null, deaf); setTimeout(() => r.cancelClone("8"), 200);
    assert.ok((await d).kind === "cancelled" && !existsSync(join(base, "deaf")));
    // 소식이 끊기면 스스로 끝남
    const idle = await r.cloneRepo({ id: "6", url: "git@h:o/idle", parent: base }, null, slow, 300);
    assert.ok(idle.kind === "offline" && !existsSync(join(base, "idle")), JSON.stringify(idle));
    // 앱 종료 — 기다리지 않고 바로 폴더까지 지움
    const busy = fake("git-busy", 'while :; do mkdir -p "${@: -1}/x"; echo 1 > "${@: -1}/x/$RANDOM"; done 2>/dev/null'); // 지워도 계속 다시 만드는 git
    const q = r.cloneRepo({ id: "7", url: "o/quit", parent: base }, null, busy);
    await new Promise((x) => setTimeout(x, 200)); r.cancelAll();
    await new Promise((x) => setTimeout(x, 200)); assert.ok(!existsSync(join(base, "quit"))); assert.strictEqual((await q).kind, "cancelled");
    // 진짜 git으로도 한 번(파일 주소는 우리 규칙이 막으니 실패해야 함 = 환경값이 먹는지)
    let blocked = false; try { execFileSync("git", ["clone", join(base, "new"), join(base, "x")], { env: { ...process.env, GIT_ALLOW_PROTOCOL: "https:http:ssh" }, stdio: "pipe" }); } catch { blocked = true; }
    assert.ok(blocked, "GIT_ALLOW_PROTOCOL이 로컬 경로를 막음");
    console.log("repo-create OK");
  } finally { rmSync(base, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
