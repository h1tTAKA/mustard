// gitPausedOp 점검 — node --experimental-strip-types src/lib/repo/gitPausedOp.check.ts
// 진짜 git으로 충돌을 만들어 멈춘 merge·rebase를 보고, 중단하면 사라지는지(임시 폴더만 씀)
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pausedOp, isConflict } from "./gitPausedOp.ts";

const d = mkdtempSync(join(tmpdir(), "gitop-"));
const env = { ...process.env, GIT_EDITOR: "true", GIT_CONFIG_GLOBAL: "/dev/null" };
const git = (...a: string[]) => execFileSync("git", a, { cwd: d, encoding: "utf8", stdio: "pipe", env }); // 실패하면 바로 터짐(준비 실패를 숨기지 않게, 리뷰)
const stops = (...a: string[]) => { assert.throws(() => git(...a), undefined, `${a.join(" ")}는 충돌로 멈춰야 함`); }; // 충돌로 멈추는 게 정상인 명령
try {
  git("init", "-q", "-b", "main"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
  writeFileSync(join(d, "a.txt"), "base\n"); git("add", "."); git("commit", "-qm", "base");
  git("checkout", "-qb", "side"); writeFileSync(join(d, "a.txt"), "side\n"); git("commit", "-qam", "side");
  git("checkout", "-q", "main"); writeFileSync(join(d, "a.txt"), "main\n"); git("commit", "-qam", "main");
  const gd = git("rev-parse", "--absolute-git-dir").trim();
  assert.strictEqual(pausedOp(gd), null);
  stops("merge", "side");
  assert.strictEqual(pausedOp(gd), "merge");
  const st = git("status", "--porcelain=v1");
  assert.ok(isConflict(st[0], st[1]), `충돌 표시 ${JSON.stringify(st)}`);
  git("merge", "--abort");
  assert.strictEqual(pausedOp(gd), null, "중단하면 사라짐");
  git("checkout", "-q", "side"); stops("rebase", "main");
  assert.strictEqual(pausedOp(gd), "rebase");
  git("rebase", "--abort");
  git("checkout", "-q", "main"); stops("cherry-pick", "side");
  assert.strictEqual(pausedOp(gd), "cherry-pick");
  git("cherry-pick", "--abort");
  stops("revert", "--no-edit", "HEAD~1"); // main의 "base→main" 뒤 base를 되돌리면 a.txt 충돌
  assert.strictEqual(pausedOp(gd), "revert");
  git("revert", "--abort");
  const patch = join(d, "side.patch"); writeFileSync(patch, git("format-patch", "-1", "side", "--stdout"));
  stops("am", patch);
  assert.strictEqual(pausedOp(gd), "am", "git am은 rebase-apply/applying");
  git("am", "--abort");
  assert.strictEqual(pausedOp(gd), null);
  assert.ok(!isConflict("M", " ") && isConflict("A", "A") && isConflict("D", "D"));
  console.log("gitPausedOp ok");
} finally { rmSync(d, { recursive: true, force: true }); }
