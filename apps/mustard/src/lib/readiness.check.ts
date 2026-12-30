// readiness 점검 — node --experimental-strip-types src/lib/readiness.check.ts
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { agentRow, anyAgentUsable, githubRow, sawDone, shq, withDone } from "./readiness.ts";
const a = (o: object) => ({ id: "claude", label: "Claude", status: "ok", auth: "unknown", install: "curl x | bash", path: "/a/claude", ...o });
assert.deepStrictEqual(agentRow(a({ auth: "authenticated", version: "2.0" })), { id: "claude", label: "Claude", state: "ready", detail: "2.0" });
assert.strictEqual(agentRow(a({})).state, "installed", "로그인 모름 ≠ 로그인 필요");
assert.strictEqual(agentRow(a({})).action, undefined);
assert.strictEqual(agentRow(a({ auth: "unauthenticated", path: "/my dir/it's" })).cmd, `'/my dir/it'\\''s' auth login`);
assert.strictEqual(agentRow(a({ id: "codex", path: "/a/codex", auth: "unauthenticated" })).cmd, "/a/codex login");
assert.strictEqual(agentRow(a({ id: "zzz", auth: "unauthenticated" })).action, undefined, "로그인 명령을 모르면 버튼 없음");
assert.deepStrictEqual([agentRow(a({ status: "missing" })).action, agentRow(a({ status: "missing", install: null })).action], ["install", undefined]);
assert.strictEqual(agentRow(a({ status: "broken", tried: [{ path: "/x", error: "bad shim" }] })).detail, "bad shim");
assert.deepStrictEqual(["ok", "not-installed", "not-authed", "offline", "rate-limited", "error"].map((s) => githubRow(s).state), ["ready", "missing", "signedOut", "offline", "unknown", "unknown"]);
const ids = ["claude"];
assert.ok(!anyAgentUsable([], ids) && !anyAgentUsable([a({ auth: "unauthenticated" }), a({ status: "missing" })], ids) && anyAgentUsable([a({})], ids));
assert.ok(!anyAgentUsable([a({ id: "aider" })], ids), "봇이 못 쓰는 AI만 있으면 없음");
// 끝남 표시 — 진짜 셸에서: 명령이 실패해도 찍히고, 되비친 명령 줄엔 안 걸림
for (const sh of ["/bin/bash", "/bin/zsh"]) if (existsSync(sh)) assert.ok(sawDone(execFileSync(sh, ["-c", withDone("false && true || false")]).toString()), sh);
assert.ok(!sawDone(`$ ${withDone("npm i")}\r\n`));
assert.strictEqual(shq("/usr/bin/x-1"), "/usr/bin/x-1"); assert.strictEqual(shq("a;b"), "'a;b'");
console.log("readiness OK");
