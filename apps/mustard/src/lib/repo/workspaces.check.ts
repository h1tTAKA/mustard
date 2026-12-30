// workspaces 점검 — node --experimental-strip-types src/lib/repo/workspaces.check.ts
import assert from "node:assert";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "ws-")));
process.env.MUSTARD_WORKSPACES_DIR = join(tmp, "workspaces");
process.env.MUSTARD_WORKSPACES_FILE = join(tmp, "made.json");
process.env.MUSTARD_CREW_DIR = join(tmp, "crew");
process.env.MUSTARD_WORKTREE_DIR = join(tmp, "crew-wt");
const { autoNamable, autoRename, checkWorkspace, createWorkspace, forceDeleteBranch, mergedCheck, placeFor, runsIn, removeMerged, removeWorkspace, resolveBase } = await import("./workspaces.ts");
const { branchFor, issueName, slugName } = await import("./workspaceName.ts");
const { trustScript } = await import("../crew/worktreeBootstrap.ts");

// 이름 규칙
assert.strictEqual(slugName("Fix Login Bug!!"), "fix-login-bug");
assert.strictEqual(slugName("a..b"), "a.b");
assert.strictEqual(slugName("x".repeat(60)).length, 48);
assert.strictEqual(slugName("한글만"), "");
assert.strictEqual(issueName(12, "Issue #12: Add dark mode"), "add-dark-mode", "앞머리 떼기");
assert.strictEqual(issueName(7, "한글 제목"), "issue-7", "slug가 비면 issue-N");
assert.strictEqual(branchFor(" a//b ", "x"), "a/b/x"); assert.strictEqual(branchFor("", "x"), "x");

// 임시 레포 + 원격(bare)
const g = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();
const origin = join(tmp, "origin.git"); mkdirSync(origin); g(origin, "init", "-q", "--bare", "-b", "main");
const root = join(tmp, "myrepo"); mkdirSync(root);
g(root, "init", "-q", "-b", "main"); g(root, "config", "user.email", "t@t"); g(root, "config", "user.name", "t");
writeFileSync(join(root, "a.txt"), "1"); g(root, "add", "."); g(root, "commit", "-qm", "c1");
g(root, "remote", "add", "origin", origin); g(root, "push", "-q", "origin", "main");
// PR: 같은 레포 브랜치 feat/x, fork PR은 refs/pull/5/head
g(root, "switch", "-qc", "feat/x"); writeFileSync(join(root, "b.txt"), "2"); g(root, "add", "."); g(root, "commit", "-qm", "c2"); g(root, "push", "-q", "origin", "feat/x");
const prSha = g(root, "rev-parse", "HEAD");
g(origin, "update-ref", "refs/pull/5/head", prSha);
g(root, "switch", "-q", "main"); g(root, "branch", "-qD", "feat/x"); g(root, "update-ref", "-d", "refs/remotes/origin/feat/x");
const mainHead = g(root, "rev-parse", "HEAD");

// 시작점
assert.strictEqual((await resolveBase(root, "main")).ref, "refs/heads/main");
assert.strictEqual((await resolveBase(root, "origin/main")).ref, "refs/remotes/origin/main", "원격 추적 ref 먼저");
await assert.rejects(resolveBase(root, "--upload-pack=x"), "옵션처럼 생긴 시작점 거부");
await assert.rejects(resolveBase(root, "nope"));

// 만들기 — 접두/이름, 겹치면 -2
const w1 = await createWorkspace(root, { name: "Dark Mode", base: "main", prefix: "hong" });
assert.strictEqual(w1.branch, "hong/dark-mode");
assert.strictEqual(w1.dir, join(tmp, "workspaces", "myrepo", "dark-mode"));
assert.strictEqual(g(w1.dir, "rev-parse", "HEAD"), mainHead);
assert.strictEqual(g(root, "config", "branch.hong/dark-mode.base"), "refs/heads/main", "비교 기준 기록");
assert.strictEqual(g(root, "rev-parse", "--abbrev-ref", "HEAD"), "main", "메인 체크아웃은 그대로");
const w2 = await createWorkspace(root, { name: "dark mode", base: "main", prefix: "hong" });
assert.strictEqual(w2.branch, "hong/dark-mode-2");
const w3 = await createWorkspace(root, { name: "main", base: "main" });
assert.strictEqual(w3.branch, "main-2", "있는 브랜치 이름이면 다음 번호");
assert.ok(w3.dir.endsWith("/main-2"), "폴더 이름도 같은 번호");

// PR — 같은 레포(upstream 연결)·fork(refs/pull), head 확인
const p1 = await createWorkspace(root, { name: "", pr: { number: 4, headRefName: "feat/x", headRefOid: prSha, cross: false } });
assert.strictEqual(p1.branch, "feat/x");
assert.strictEqual(g(p1.dir, "rev-parse", "HEAD"), prSha);
assert.strictEqual(g(root, "rev-parse", "--abbrev-ref", "feat/x@{u}"), "origin/feat/x", "같은 레포 PR은 원격 브랜치 추적");
const p2 = await createWorkspace(root, { name: "", pr: { number: 5, headRefName: "feat/x", headRefOid: prSha, cross: true } });
assert.strictEqual(p2.branch, "feat/x-2", "로컬에 같은 이름 있으면 번호");
assert.ok(p2.dir.endsWith("pr-5-2") || p2.dir.endsWith("pr-5"));
await assert.rejects(createWorkspace(root, { name: "", pr: { number: 5, headRefName: "feat/x", headRefOid: "0".repeat(40), cross: true } }), /pr head moved/);
await assert.rejects(createWorkspace(root, { name: "", pr: { number: 5, headRefName: "-x", cross: true } }), /bad pr/);
assert.strictEqual(g(root, "rev-parse", "--abbrev-ref", "HEAD"), "main");

// 점검·지우기
writeFileSync(join(w1.dir, "dirty.txt"), "x");
writeFileSync(join(root, ".gitignore"), "*.local\n"); writeFileSync(join(w1.dir, ".gitignore"), "*.local\n"); writeFileSync(join(w1.dir, "notes.local"), "x");
let c = await checkWorkspace(root, w1.dir);
assert.deepStrictEqual(c.ignored, ["notes.local"], "gitignore된 것도 지워진다고 알림");
assert.deepStrictEqual(await removeWorkspace(root, w1.dir, { force: true, expectDirty: 2 }), { status: "dirty", dirty: 2 }, "못 본 gitignore 파일이 있으면 멈춤");
assert.strictEqual(c.dirty, 2, "dirty.txt + .gitignore");
assert.deepStrictEqual(await removeWorkspace(root, w1.dir, { force: true, expectDirty: 1 }), { status: "dirty", dirty: 2 }, "본 것보다 더 바뀌었으면 force여도 멈춤");
execFileSync("rm", [join(w1.dir, "notes.local"), join(w1.dir, ".gitignore")]);
c = await checkWorkspace(root, w1.dir);
assert.strictEqual(c.dirty, 1); assert.strictEqual(c.unpushed, 0, "main에서 갈라진 직후 = 원격에 다 있음");
let r = await removeWorkspace(root, w1.dir, { deleteBranch: true });
assert.deepStrictEqual(r, { status: "dirty", dirty: 1 }, "미커밋이면 force 없이 안 지움");
g(w1.dir, "add", "."); g(w1.dir, "commit", "-qm", "local");
c = await checkWorkspace(root, w1.dir);
assert.strictEqual(c.dirty, 0); assert.strictEqual(c.unpushed, 1, "올라간 적 없는 커밋 1");
r = await removeWorkspace(root, w1.dir, { deleteBranch: true });
assert.deepStrictEqual(r, { status: "removed", branch: "hong/dark-mode", branchKept: true }, "머지 안 된 브랜치는 -d가 거부 → 남김");
assert.ok(!existsSync(w1.dir));
await forceDeleteBranch(root, "hong/dark-mode");
assert.throws(() => g(root, "rev-parse", "--verify", "refs/heads/hong/dark-mode"));
r = await removeWorkspace(root, w2.dir, { deleteBranch: true });
assert.deepStrictEqual(r, { status: "removed", branch: "hong/dark-mode-2", branchKept: false }, "머지된(같은) 브랜치는 -d로 지움");
await assert.rejects(forceDeleteBranch(root, "main"), /not a kept branch/, "지우며 남긴 브랜치만 강제 삭제(아무 브랜치나 -D 금지)");

// 거부 — 메인·남의 폴더
await assert.rejects(removeWorkspace(root, root), /main worktree/);
await assert.rejects(removeWorkspace(root, tmp), /not a worktree/);

// archive — 승인 전이면 멈춤, 승인 뒤 실행, 실패면 안 지움
const archive = "echo bye > \"$MUSTARD_ROOT_PATH/archived-$MUSTARD_WORKSPACE_NAME\"";
mkdirSync(join(root, ".mustard"), { recursive: true });
writeFileSync(join(root, ".mustard", "config.json"), JSON.stringify({ scripts: { archive } }));
c = await checkWorkspace(root, w3.dir);
assert.deepStrictEqual(c.archive, { script: archive, trusted: false, tooLong: false });
r = await removeWorkspace(root, w3.dir);
assert.deepStrictEqual(r, { status: "archive-untrusted", script: archive });
assert.ok(existsSync(w3.dir), "승인 전엔 안 지움");
trustScript(root, archive);
r = await removeWorkspace(root, w3.dir);
assert.strictEqual(r.status, "removed");
assert.ok(existsSync(join(root, "archived-main-2")), "archive가 지우기 전에 돎(이름도 겹쳐서 main-2)");
assert.ok(!existsSync(join(p1.dir, ".crew")), "사람용 작업공간엔 .crew 안 남김");
writeFileSync(join(root, ".mustard", "config.json"), JSON.stringify({ scripts: { archive: "exit 3" } }));
trustScript(root, "exit 3");
r = await removeWorkspace(root, p1.dir);
assert.strictEqual(r.status, "archive-failed", "archive 실패면 안 지움");
writeFileSync(join(root, ".mustard", "config.json"), JSON.stringify({ scripts: { archive: "touch left-behind.txt" } }));
trustScript(root, "touch left-behind.txt");
assert.deepStrictEqual(await removeWorkspace(root, p1.dir), { status: "dirty", dirty: 1 }, "archive가 untracked를 남겨 git이 거부하면 다시 점검해 보여 줌");
r = await removeWorkspace(root, p1.dir, { force: true, expectDirty: 1, skipArchive: true });
assert.strictEqual(r.status, "removed", "본 개수만큼 force로");
writeFileSync(join(root, ".mustard", "config.json"), JSON.stringify({ scripts: { archive: "exit 3" } }));
r = await removeWorkspace(root, p2.dir, { allowFailedArchive: true });
assert.strictEqual(r.status, "removed", "archive 실패 무시하고 지우기");
// #1307 자동 이름
const a1 = await createWorkspace(root, { name: "", base: "main", prefix: "hong", autoName: true });
const a2 = await createWorkspace(root, { name: "", base: "main", autoName: true });
const named = await createWorkspace(root, { name: "Mine", base: "main", autoName: true });
const off = await createWorkspace(root, { name: "", base: "main" });
assert.strictEqual(await autoNamable(a1.dir), "hong/workspace");
assert.strictEqual(await autoNamable(named.dir), null, "직접 지은 이름은 안 바꿈");
assert.strictEqual(await autoNamable(off.dir), null, "설정을 끄고 만든 것은 안 바꿈");
assert.strictEqual(await autoRename(named.dir, "x"), null);
assert.strictEqual(await autoRename(a1.dir, "--"), null, "쓸 글자가 없으면 그대로");
assert.strictEqual(await autoRename(a1.dir, "Fix Login"), "hong/fix-login", "접두는 유지");
assert.strictEqual(g(a1.dir, "branch", "--show-current").trim(), "hong/fix-login");
assert.strictEqual(g(root, "config", "--get", "branch.hong/fix-login.base").trim(), "refs/heads/main", "비교 기준도 따라감");
assert.strictEqual(await autoRename(a1.dir, "again"), null, "한 번만");
g(root, "branch", "fix-login", "main");
g(root, "update-ref", `refs/remotes/origin/${a2.branch}`, "main");
assert.strictEqual(await autoRename(a2.dir, "fix login"), null, "원격에 있으면 안 바꿈");
g(root, "update-ref", "-d", `refs/remotes/origin/${a2.branch}`);
assert.strictEqual(await autoRename(a2.dir, "fix login"), "fix-login-2", "겹치면 -2");
// #1513 고른 위치
assert.throws(() => placeFor(root, "rel/path"), /bad place/);
assert.throws(() => placeFor(root, root), /place in repo/);
assert.throws(() => placeFor(root, join(root, "deep", "er")), /place in repo/, "아직 없는 폴더라도 레포 안이면 거부");
assert.throws(() => placeFor(root, join(root, "a.txt", "x")), /bad place/, "파일 아래");
assert.ok(placeFor(root, "~/ws").endsWith("/ws") && !placeFor(root, "~/ws").includes("~"));
await assert.rejects(createWorkspace(root, { name: "inside", base: "main", where: tmp }), /place in repo/, "레포의 윗폴더를 고르면 레포 안에 생김 → 거부");
const other = join(tmp, "other place");
const o1 = await createWorkspace(root, { name: "else", base: "main", where: other });
assert.strictEqual(o1.dir, join(other, "myrepo", "else"));
assert.deepStrictEqual(JSON.parse(readFileSync(process.env.MUSTARD_WORKSPACES_FILE!, "utf8")), [o1.dir], "기본 밖에 만든 것만 적음");

// #1343 머지 뒤 정리 — squash 머지처럼 main에 그 커밋이 없어도
writeFileSync(join(root, ".mustard", "config.json"), "{}");
writeFileSync(join(root, ".gitignore"), "node_modules\nbuild\n.env\nnotes.txt\n.mustard\n"); writeFileSync(join(root, ".worktreeinclude"), ".env\n"); writeFileSync(join(root, ".env"), "A=1\n");
g(root, "add", ".gitignore", ".worktreeinclude"); g(root, "commit", "-qm", "ignore");
const m1 = await createWorkspace(root, { name: "merged", base: "main", where: other });
g(m1.dir, "commit", "-q", "--allow-empty", "-m", "work");
const pr = () => ({ headRefName: m1.branch, headRefOid: g(m1.dir, "rev-parse", "HEAD") });
const good = pr(), why = async () => (await mergedCheck(root, m1.dir, good)).why;
assert.strictEqual(await why(), undefined, "지워도 됨");
assert.strictEqual((await mergedCheck(root, m1.dir, { ...good, headRefOid: mainHead })).why, "moved");
assert.strictEqual((await mergedCheck(root, m1.dir, { ...good, headRefOid: "" })).why, "moved");
mkdirSync(join(m1.dir, "node_modules")); writeFileSync(join(m1.dir, "node_modules", "x"), "1");
assert.strictEqual(await why(), undefined, "node_modules는 다시 만들 수 있음");
mkdirSync(join(m1.dir, "docs", "build"), { recursive: true }); writeFileSync(join(m1.dir, "docs", "build", "x"), "1");
assert.strictEqual(await why(), "ignored", "빌드 설정이 없는 build는 손으로 넣은 것일 수 있음"); execFileSync("rm", ["-r", join(m1.dir, "docs")]);
writeFileSync(join(m1.dir, "notes.txt"), "메모"); assert.strictEqual(await why(), "ignored"); execFileSync("rm", [join(m1.dir, "notes.txt")]);
assert.strictEqual(readFileSync(join(m1.dir, ".env"), "utf8"), "A=1\n", ".env가 복사돼 있음");
writeFileSync(join(m1.dir, ".env"), "A=2\n"); assert.strictEqual(await why(), "env", "고친 .env"); writeFileSync(join(m1.dir, ".env"), "A=1\n");
writeFileSync(join(m1.dir, "new.txt"), "x"); assert.strictEqual(await why(), "dirty");
assert.deepStrictEqual(await removeMerged(root, m1.dir, good), { removed: false, why: "dirty", branch: m1.branch }); assert.ok(existsSync(m1.dir));
execFileSync("rm", [join(m1.dir, "new.txt")]);
g(m1.dir, "commit", "-q", "--allow-empty", "-m", "after merge"); assert.strictEqual(await why(), "moved", "머지 뒤 더 커밋함"); g(m1.dir, "reset", "-q", "--hard", good.headRefOid);
const mine = join(tmp, "by-hand"); g(root, "worktree", "add", "-q", "-b", "by-hand", mine, "main");
assert.strictEqual((await mergedCheck(root, mine, { headRefName: "by-hand", headRefOid: g(mine, "rev-parse", "HEAD") })).why, "not-ours", "직접 만든 worktree는 안 건드림");
// 공유 설정에 있어도 여기 것이 진짜 폴더면(메인에 없었음) 하나뿐인 원본 — 지우지 않음
writeFileSync(join(root, ".git", "info", "exclude"), "assets\n"); writeFileSync(join(root, ".mustard", "config.json"), JSON.stringify({ worktree: { sharedDirectories: ["assets"] } }));
mkdirSync(join(m1.dir, "assets")); writeFileSync(join(m1.dir, "assets", "only-here.txt"), "x");
assert.strictEqual(await why(), "ignored", "공유 폴더 이름이지만 링크가 아님"); assert.ok((await checkWorkspace(root, m1.dir)).ignored.includes("assets"), "손으로 지우는 창에도 보임");
execFileSync("rm", ["-r", join(m1.dir, "assets")]); mkdirSync(join(root, "assets")); symlinkSync(join(root, "assets"), join(m1.dir, "assets")); assert.strictEqual(await why(), undefined, "링크면 메인에 원본이 있음");
// 다른 곳에서 cd로 들어와 도는 프로그램
{ const ko = join(tmp, "한글 폴더"), keep = { LANG: process.env.LANG, LC_ALL: process.env.LC_ALL, LC_CTYPE: process.env.LC_CTYPE }; mkdirSync(ko); for (const k of Object.keys(keep)) delete process.env[k];
  const q = spawn("sleep", ["30"], { cwd: ko }); await new Promise((r) => setTimeout(r, 300)); assert.strictEqual(await runsIn(ko), true, "언어 값이 없어도 한글 경로를 알아봄"); q.kill(); await new Promise((r) => q.once("exit", r)); for (const [k, v] of Object.entries(keep)) if (v !== undefined) process.env[k] = v; }
assert.strictEqual(await runsIn(m1.dir), false); const p = spawn("sleep", ["30"], { cwd: m1.dir }); await new Promise((r) => setTimeout(r, 300)); assert.strictEqual(await runsIn(m1.dir), true); p.kill(); await new Promise((r) => p.once("exit", r));
{ // 목록 정리 — 앱 밖에서 지운 것은 빠지고, 뺀 외장 디스크의 것은 남음
  const f = process.env.MUSTARD_WORKSPACES_FILE!, l = JSON.parse(readFileSync(f, "utf8")) as string[]; writeFileSync(f, JSON.stringify([...l, join(tmp, "gone"), "/Volumes/없는디스크/a/b", "/Volumes/없는디스크/c"]));
  const x = await createWorkspace(root, { name: "note", base: "main", where: other }), now = JSON.parse(readFileSync(f, "utf8")) as string[];
  assert.ok(now.includes(m1.dir) && now.includes("/Volumes/없는디스크/a/b") && now.includes("/Volumes/없는디스크/c") && !now.includes(join(tmp, "gone"))); await removeWorkspace(root, x.dir, { force: true, deleteBranch: true, skipArchive: true });
}
assert.deepStrictEqual(await removeMerged(root, m1.dir, good), { removed: true, branch: m1.branch });
assert.ok(!JSON.parse(readFileSync(process.env.MUSTARD_WORKSPACES_FILE!, "utf8")).includes(m1.dir), "지우면 목록에서도 뺌");
assert.ok(!existsSync(m1.dir)); assert.throws(() => g(root, "rev-parse", "--verify", "--quiet", `refs/heads/${m1.branch}`), "브랜치도 지움");
console.log("workspaces.check ok");
