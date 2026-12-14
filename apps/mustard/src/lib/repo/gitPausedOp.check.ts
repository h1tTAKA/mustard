// gitPausedOp 점검 — node --experimental-strip-types src/lib/repo/gitPausedOp.check.ts
// 진짜 git으로 충돌을 만들어 멈춘 merge·rebase를 보고, 중단하면 사라지는지(임시 폴더만 씀)
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pausedOp, isConflict } from "./gitPausedOp.ts";

const d = mkdtempSync(join(tmpdir(), "gitop-"));
const git = (...a: string[]) => { try { return execFileSync("git", a, { cwd: d, encoding: "utf8", stdio: "pipe", env: { ...process.env, GIT_EDITOR: "true", GIT_CONFIG_GLOBAL: "/dev/null" } }); } catch (e) { return String((e as { stdout?: string }).stdout ?? ""); } };
try {
  git("init", "-q", "-b", "main"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
  writeFileSync(join(d, "a.txt"), "base\n"); git("add", "."); git("commit", "-qm", "base");
  git("checkout", "-qb", "side"); writeFileSync(join(d, "a.txt"), "side\n"); git("commit", "-qam", "side");
  git("checkout", "-q", "main"); writeFileSync(join(d, "a.txt"), "main\n"); git("commit", "-qam", "main");
  const gd = git("rev-parse", "--absolute-git-dir").trim();
  assert.strictEqual(pausedOp(gd), null);
  git("merge", "side");
  assert.strictEqual(pausedOp(gd), "merge");
  const st = git("status", "--porcelain=v1");
  assert.ok(isConflict(st[0], st[1]), `충돌 표시 ${JSON.stringify(st)}`);
  git("merge", "--abort");
  assert.strictEqual(pausedOp(gd), null, "중단하면 사라짐");
  git("checkout", "-q", "side"); git("rebase", "main");
  assert.strictEqual(pausedOp(gd), "rebase");
  git("rebase", "--abort");
  git("checkout", "-q", "main"); git("cherry-pick", "side");
  assert.strictEqual(pausedOp(gd), "cherry-pick");
  git("cherry-pick", "--abort");
  assert.ok(!isConflict("M", " ") && isConflict("A", "A") && isConflict("D", "D"));
  console.log("gitPausedOp ok");
} finally { rmSync(d, { recursive: true, force: true }); }
