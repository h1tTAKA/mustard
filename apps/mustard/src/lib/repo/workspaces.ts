// 사람용 worktree 작업공간(#1170) — 브랜치·커밋·PR에서 새 작업 폴더를 만들고, 안전하게 지움. 서버 전용.
// 브랜치 접두 = Mustard 설정(branchPrefix), fork PR push 연결·squash 머지 판정 없음, setup은 터미널이 아니라 #1176 runSetup(환경변수 허용 목록).
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, isAbsolute } from "node:path";
import { homedir } from "node:os";
import { promisify } from "node:util";
import { branchFor, slugName, sanitizeSegment } from "./workspaceName.ts";
import { clearSetupState, materialize, MAX_REVIEW, readConfig, readInclude, isTrusted, runArchive, type MaterializeReport, type ScriptResult } from "../crew/worktreeBootstrap.ts";

const pexec = promisify(execFile);
const git = async (cwd: string, args: string[], timeout = 120_000) => (await pexec("git", args, { cwd, timeout, maxBuffer: 10_000_000 })).stdout.trim();
const ok = (p: Promise<unknown>) => p.then(() => true, () => false);

export const workspacesDir = () => process.env.MUSTARD_WORKSPACES_DIR || join(homedir(), "mustard", "workspaces"); // ~/mustard/workspaces/<레포>/<이름>
// 설정에서 고른 위치에 만든 작업공간 목록 — 에이전트 신뢰(electron/agent-trust.cjs)와 머지 뒤 정리가 "Mustard가 만든 것"을 알아보게.
// 위치 전체가 아니라 만든 폴더만 적음(홈 폴더를 골라도 남이 만든 worktree까지 믿지 않게)
const madeFile = () => process.env.MUSTARD_WORKSPACES_FILE || join(homedir(), ".nunopi", "workspaces.json");
const readMade = (): string[] => { try { const j: unknown = JSON.parse(readFileSync(madeFile(), "utf8")); return Array.isArray(j) ? j.filter((x): x is string => typeof x === "string") : []; } catch { return []; } };
function noteMade(dir: string) {
  // 앱 밖에서 지운 것(윗폴더는 있는데 그 폴더만 없음)은 뺌. 윗폴더도 없으면 뺀 외장 디스크일 수 있어 둠
  const f = madeFile(), list = [...new Set([...readMade().filter((d) => existsSync(d) || !existsSync(join(d, ".."))), real(dir)])].slice(-500);
  mkdirSync(join(f, ".."), { recursive: true });
  writeFileSync(`${f}.tmp`, JSON.stringify(list), { mode: 0o600 }); renameSync(`${f}.tmp`, f);
}
// 지운 작업공간은 목록에서도 뺌 — 나중에 사람이 같은 자리에 만든 worktree를 우리 것으로 믿지 않게(리뷰). at = 지우기 전의 실제 경로
function forgetMade(at: string) {
  const l = readMade(); if (!l.includes(at)) return;
  const f = madeFile(); writeFileSync(`${f}.tmp`, JSON.stringify(l.filter((d) => d !== at)), { mode: 0o600 }); renameSync(`${f}.tmp`, f);
}
const madeHere = (dir: string) => isUnder(real(workspacesDir()), real(dir)) || readMade().includes(real(dir));
// 고른 위치 → 절대 경로. 레포 안은 안 됨(그 레포에 새 파일로 보임)
export function placeFor(root: string, where = ""): string {
  const w = where.trim();
  if (!w) return workspacesDir();
  const p = w === "~" || w.startsWith("~/") ? join(homedir(), w.slice(1)) : w;
  if (!isAbsolute(p)) throw new Error("bad place");
  let up = resolve(p); while (!existsSync(up) && up !== join(up, "..")) up = join(up, ".."); // 아직 없는 폴더면 있는 데까지 올라가 봄
  if (!statSync(up).isDirectory()) throw new Error("bad place");
  const full = join(real(up), relative(up, resolve(p))), main = real(root);
  if (full === main || isUnder(main, full)) throw new Error("place in repo");
  return resolve(p);
}
const crewDir = () => process.env.MUSTARD_WORKTREE_DIR || join(homedir(), ".nunopi", "worktrees"); // Crew worktree — Crew가 관리, 여기서 안 지움

async function validBranch(root: string, b: string): Promise<boolean> {
  return !!b && !b.startsWith("-") && ok(git(root, ["check-ref-format", "--branch", b]));
}

// 시작점 → 커밋 SHA: refs/면 그대로, 원격 추적 ref → 로컬 브랜치 → 그 밖(SHA·태그)
export async function resolveBase(root: string, base: string): Promise<{ sha: string; ref: string }> {
  const b = base.trim();
  if (!b || b.startsWith("-")) throw new Error("bad base");
  const cands = b.startsWith("refs/") ? [b] : [`refs/remotes/${b}`, `refs/heads/${b}`, b];
  for (const ref of cands) {
    const sha = await git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).catch(() => "");
    if (sha) return { sha, ref };
  }
  throw new Error(`base not found: ${b}`);
}

export interface PrStart { number: number; headRefName: string; headRefOid?: string; cross: boolean }
export interface CreateOpts { name: string; base?: string; prefix?: string; pr?: PrStart; autoName?: boolean; where?: string }
export interface Created { dir: string; branch: string; base: string; bootstrap: MaterializeReport }

// PR을 받을 원격 — upstream(포크해서 작업할 때 원본) → origin → 첫 원격
const remoteOf = async (root: string) => { const rs = (await git(root, ["remote"]).catch(() => "")).split("\n").filter(Boolean); return ["upstream", "origin"].find((r) => rs.includes(r)) ?? rs[0] ?? ""; };

// PR head를 받아 SHA로(메인 체크아웃은 안 건드림). 같은 레포 = 그 브랜치를 원격 추적 ref로, fork = refs/pull/N/head를 전용 ref로.
// 받은 SHA가 GitHub가 알려 준 headRefOid와 다르면 거부(그 사이 push됐거나 다른 걸 받음).
async function fetchPr(root: string, pr: PrStart): Promise<{ sha: string; remote: string }> {
  const remote = await remoteOf(root);
  if (!remote) throw new Error("no remote");
  if (!Number.isInteger(pr.number) || pr.number <= 0 || !(await validBranch(root, pr.headRefName))) throw new Error("bad pr");
  const ref = pr.cross ? `refs/mustard/pull/${pr.number}` : `refs/remotes/${remote}/${pr.headRefName}`;
  const src = pr.cross ? `refs/pull/${pr.number}/head` : `refs/heads/${pr.headRefName}`;
  await git(root, ["fetch", "--no-tags", remote, `+${src}:${ref}`]);
  const sha = await git(root, ["rev-parse", "--verify", `${ref}^{commit}`]);
  if (pr.headRefOid && !sha.startsWith(pr.headRefOid) && !pr.headRefOid.startsWith(sha)) throw new Error("pr head moved");
  return { sha, remote };
}

const branchExists = async (root: string, b: string, withRemote: boolean) => {
  if (await ok(git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${b}`]))) return true;
  if (!withRemote) return false;
  const remotes = (await git(root, ["remote"]).catch(() => "")).split("\n").filter(Boolean);
  for (const r of remotes) if (await ok(git(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/${r}/${b}`]))) return true; // 원격에 같은 이름
  return false;
};

// 새 작업공간 — 이름이 겹치면 -2…-100. 브랜치 = [접두/]이름, PR이면 그 PR 브랜치 이름.
export async function createWorkspace(root: string, o: CreateOpts): Promise<Created> {
  const repo = sanitizeSegment(basename(root)) || "repo";
  const name = slugName(o.name) || (o.pr ? `pr-${o.pr.number}` : "workspace");
  const place = placeFor(root, o.where);
  let start: { sha: string; ref: string }, upstream: string | null = null;
  if (o.pr) {
    const { sha, remote } = await fetchPr(root, o.pr);
    start = { sha, ref: o.pr.cross ? `refs/mustard/pull/${o.pr.number}` : `refs/remotes/${remote}/${o.pr.headRefName}` };
    if (!o.pr.cross) upstream = `${remote}/${o.pr.headRefName}`;
  } else {
    start = await resolveBase(root, o.base || "HEAD");
  }
  await git(root, ["worktree", "prune"]).catch(() => {}); // 지워진 폴더의 옛 등록 정리
  for (let i = 1; i <= 100; i++) {
    const n = i === 1 ? name : `${name}-${i}`;
    const branch = o.pr ? (i === 1 ? o.pr.headRefName : `${o.pr.headRefName}-${i}`) : branchFor(o.prefix ?? "", n);
    const dir = join(place, repo, n);
    if (isUnder(real(root), join(real(place), repo, n))) throw new Error("place in repo"); // 위치가 레포의 윗폴더면 <위치>/<레포>가 곧 그 레포(리뷰)
    if (!isUnder(place, dir)) throw new Error("bad path");
    if (existsSync(dir) || !(await validBranch(root, branch)) || (await branchExists(root, branch, !o.pr))) continue;
    if (i > 1 && upstream) upstream = null; // 이름이 바뀌었으면 PR 브랜치를 바로 추적하지 않음(겹친 로컬 브랜치와 헷갈리지 않게)
    mkdirSync(join(dir, ".."), { recursive: true });
    await git(root, ["worktree", "add", "--no-track", "-b", branch, dir, start.sha]);
    await git(root, ["config", "--local", `branch.${branch}.base`, start.ref]).catch(() => {}); // 나중 비교 기준
    if (o.autoName && !o.pr && !slugName(o.name)) await git(root, ["config", "--local", `branch.${branch}.${AUTO}`, "true"]).catch(() => {}); // #1307 첫 지시로 이름을 바꿔도 되는 브랜치
    if (upstream) await git(root, ["branch", `--set-upstream-to=${upstream}`, branch]).catch(() => {});
    if (place !== workspacesDir()) { try { noteMade(dir); } catch { /* 못 적으면 신뢰·정리만 안 됨 */ } }
    clearSetupState(root, dir);
    const bootstrap = await materialize(root, dir).catch((e): MaterializeReport => ({ shared: [], copied: [], skipped: [{ path: "*", reason: String((e as Error)?.message ?? e).slice(0, 200) }] }));
    return { dir, branch, base: start.ref, bootstrap };
  }
  throw new Error("name taken");
}

// 자동 이름 브랜치를 첫 지시로 이름 바꾸기(#1307) — 이름을 안 넣고 만든 것만(mustardAuto 표시). 폴더 이름은 그대로(열린 터미널·에이전트가 그 폴더에 있음).
// 안 바꿈: 표시 없음, upstream 있음, 원격에 같은 이름이 있음(이미 밀어 올림), rebase 중 등 브랜치 위가 아님
const AUTO = "mustardAuto";
export async function autoNamable(dir: string): Promise<string | null> {
  const branch = await git(dir, ["branch", "--show-current"]).catch(() => "");
  if (!branch || (await git(dir, ["config", "--local", "--get", `branch.${branch}.${AUTO}`]).catch(() => "")) !== "true") return null;
  if (await ok(git(dir, ["rev-parse", "--verify", "--quiet", `${branch}@{upstream}`]))) return null;
  const remotes = (await git(dir, ["remote"]).catch(() => "")).split("\n").filter(Boolean);
  for (const r of remotes) if (await ok(git(dir, ["rev-parse", "--verify", "--quiet", `refs/remotes/${r}/${branch}`]))) return null;
  return branch;
}
let renaming: Promise<unknown> = Promise.resolve(); // 한 번에 하나 — 두 작업공간이 같은 이름을 동시에 고르지 않게
export function autoRename(dir: string, name: string): Promise<string | null> {
  const run = renaming.then(async () => {
    const old = await autoNamable(dir), slug = slugName(name); // 이름을 짓는 사이 푸시했거나 사람이 바꿨을 수 있어 다시 확인
    if (!old || !slug) return null;
    const head = old.includes("/") ? old.slice(0, old.lastIndexOf("/") + 1) : "";
    for (let i = 1; i <= 100; i++) {
      const next = `${head}${slug}${i === 1 ? "" : `-${i}`}`;
      if (!(await validBranch(dir, next)) || (await branchExists(dir, next, true))) continue;
      if ((await autoNamable(dir)) !== old) return null; // 이름을 고르는 사이 푸시·이름 바꿈 — 직전에 한 번 더(리뷰)
      await git(dir, ["branch", "-m", old, next]); // branch.<이름>.* 설정(비교 기준·표시)도 git이 같이 옮김
      await git(dir, ["config", "--local", "--unset", `branch.${next}.${AUTO}`]).catch(() => {});
      return next;
    }
    return null;
  });
  renaming = run.catch(() => {});
  return run;
}

// 레포 탭 경로(메인이든 그 레포의 worktree든) → 메인 worktree 경로
export async function mainRoot(path: string): Promise<string> {
  const first = (await git(path, ["worktree", "list", "--porcelain"], 15_000)).split("\n").find((l) => l.startsWith("worktree "));
  if (!first) throw new Error("not a git repo");
  return first.slice(9);
}

function isUnder(base: string, p: string) { const r = relative(resolve(base), resolve(p)); return !!r && !r.startsWith("..") && !isAbsolute(r); }
const real = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } };

// 이 레포에 등록된 worktree인지 + 지워도 되는 것인지(메인·Crew·잠긴 것 거부)
export async function findWorktree(root: string, dir: string): Promise<{ branch: string | null; locked: boolean }> {
  const out = await git(root, ["worktree", "list", "--porcelain"]);
  const blocks = out.split("\n\n").map((b) => b.split("\n"));
  const target = real(dir);
  for (const [k, lines] of blocks.entries()) {
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!path || real(path) !== target) continue;
    if (k === 0) throw new Error("main worktree");
    if (isUnder(crewDir(), path)) throw new Error("crew worktree");
    const b = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    return { branch: b, locked: lines.some((l) => l.startsWith("locked")) };
  }
  throw new Error("not a worktree of this repo");
}

// 지우기 전 점검 — 미커밋(git status)·미푸시(upstream 있으면 앞선 수, 없으면 어느 원격에도 없는 커밋 수). 경고용.
export interface Check { branch: string | null; dirty: number; ignored: string[]; ignoredCount: number; unpushed: number | null; archive: { script: string; trusted: boolean; tooLong: boolean } | null }
export async function checkWorkspace(root: string, dir: string): Promise<Check> {
  const { branch } = await findWorktree(root, dir);
  // 점검이 실패하면 0개로 치지 않고 에러 — 모른 채 지우지 않게(리뷰)
  const st = existsSync(dir) ? await git(dir, ["status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"]) : "";
  const dirty = st ? st.split("\n").filter(Boolean).length : 0;
  // gitignore된 것도 같이 지워짐(worktree remove는 ignored를 깨끗하다고 봄, 리뷰) — 메인에서 복사·공유해 온 것(.worktreeinclude·sharedDirectories)은 메인에 원본이 있으니 뺌
  // 정말 메인에 원본이 있을 때만: 공유 폴더는 여기 것이 링크일 때, 복사한 것은 메인에 아직 있을 때(만들 때 메인에 없었으면 여기 것이 하나뿐인 원본)
  const link = (p: string) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } }, bare = (p: string) => p.replace(/\/+$/, "");
  const fromMain = new Set([...readInclude(root).filter((p) => existsSync(join(root, p))), ...readConfig(root).sharedDirectories.filter((p) => link(join(dir, bare(p))))].map(bare));
  // ls-files --directory = 통째로 무시된 폴더(node_modules 등)는 한 줄로, 안까지 안 훑음(큰 레포에서 느려지지 않게, 리뷰)
  const ign = existsSync(dir) ? await git(dir, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory"]) : "";
  const all = ign.split("\n").filter(Boolean).map((l) => l.replace(/\/+$/, "")).filter((p) => !fromMain.has(p));
  const ignored = all.slice(0, 50), ignoredCount = all.length; // 화면엔 50개까지, 비교는 전체 수로(리뷰)
  let unpushed: number | null = null;
  if (existsSync(dir)) {
    const hasUp = await ok(git(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]));
    unpushed = Number(await git(dir, hasUp ? ["rev-list", "--count", "@{u}..HEAD"] : ["rev-list", "--count", "HEAD", "--not", "--remotes"]).catch(() => "NaN"));
    if (!Number.isFinite(unpushed)) unpushed = null; // 모름(원격 없음 등)
  }
  const { archive } = readConfig(root);
  return { branch, dirty, ignored, ignoredCount, unpushed, archive: archive ? { script: archive, trusted: isTrusted(root, archive), tooLong: archive.length > MAX_REVIEW } : null };
}

export type RemoveResult =
  | { status: "dirty"; dirty: number }                           // force 없이 미커밋 있음
  | { status: "archive-untrusted"; script: string }              // archive 승인 먼저
  | { status: "archive-failed"; result: ScriptResult }           // archive 실패 — 지우지 않음, allowFailedArchive면 계속
  | { status: "removed"; branch: string | null; branchKept: boolean };

export interface RemoveOpts { force?: boolean; expectDirty?: number; expectIgnored?: number; deleteBranch?: boolean; skipArchive?: boolean; allowFailedArchive?: boolean }
// 지우기 — 잠김 거부 → (force 아니면) 미커밋 막음 → archive(승인 필요) → worktree remove → (선택) 로컬 브랜치 -d, 실패면 남김 → prune
export async function removeWorkspace(root: string, dir: string, o: RemoveOpts = {}): Promise<RemoveResult> {
  const { branch, locked } = await findWorktree(root, dir);
  if (locked) throw new Error("locked");
  const present = existsSync(dir), at = real(dir);
  // 사람이 본 것보다 늘었으면 멈추고 다시 보여 줌 — 미커밋은 force여도 본 개수까지만, gitignore된 것도 본 개수까지만(리뷰).
  // archive 앞에서만 셈: archive는 사람이 승인한 정리 스크립트라 그게 만든 건 스크립트 몫(뒤에서 세면 매번 늘어 끝없이 다시 묻게 됨, 리뷰)
  if (present) {
    const c = await checkWorkspace(root, dir);
    if ((c.dirty && (!o.force || c.dirty > (o.expectDirty ?? 0))) || c.ignoredCount > (o.expectIgnored ?? 0)) return { status: "dirty", dirty: c.dirty };
  }
  if (present && !o.skipArchive) {
    const { archive } = readConfig(root);
    if (archive && (archive.length > MAX_REVIEW || !isTrusted(root, archive))) return { status: "archive-untrusted", script: archive };
    const r = await runArchive(root, dir, undefined, "state");
    if (r && !r.ok && !o.allowFailedArchive) return { status: "archive-failed", result: r };
  }
  if (present) {
    // force 아닌데 git이 거부(archive가 untracked를 남김 등) → 다시 점검해 보여 줌(일반 실패 안내로 끝나지 않게, 리뷰)
    try { await git(root, ["worktree", "remove", ...(o.force ? ["--force"] : []), dir]); }
    catch (e) { if (o.force) throw e; const n = await checkWorkspace(root, dir).then((c) => c.dirty, () => 0); if (!n) throw e; return { status: "dirty", dirty: n }; } // 변경 때문이 아니면(잠금·권한 등) 진짜 오류를 보여 줌(리뷰)
  }
  await git(root, ["worktree", "prune"]).catch(() => {});
  try { forgetMade(at); } catch { /* 다음에 만들 때 정리됨 */ }
  let branchKept = !!branch;
  if (branch && o.deleteBranch) branchKept = !(await ok(git(root, ["branch", "-d", "--", branch]))); // 머지 안 된 커밋이 있으면 git이 거부 → 남김
  if (branch && o.deleteBranch && branchKept) keptBranches.add(`${root}\0${branch}`);
  return { status: "removed", branch, branchKept };
}

// 머지된 PR의 작업공간을 정리해도 되나(#1343) — 하나라도 걸리면 이유. 화면이 준 PR 정보는 GitHub에서 온 것(gh).
// 지금 커밋 = PR의 마지막 커밋일 때만: 머지 뒤 더 커밋했거나, 같은 이름으로 새로 시작한 브랜치면 안 지움. squash 머지도 이걸로 앎(main에는 원래 커밋이 없음).
export type KeepWhy = "not-ours" | "locked" | "moved" | "dirty" | "ignored" | "env";
const REMAKE = /^(node_modules|\.next|\.turbo|\.cache|\.parcel-cache|\.vite|__pycache__|\.pytest_cache|\.venv|venv|\.DS_Store|next-env\.d\.ts|.*\.tsbuildinfo)$/; // 다시 만들 수 있는 것
// 흔한 이름(build·dist…)은 손으로 넣은 자료일 수도 있어, 옆에 빌드 설정이 있을 때만(리뷰)
const BUILT = /^(dist|build|coverage|target)$/, MANIFEST = ["package.json", "Cargo.toml", "pyproject.toml", "setup.py", "go.mod", "pom.xml", "build.gradle", "build.gradle.kts", "CMakeLists.txt", "Makefile"];
const remakable = (dir: string, p: string) => REMAKE.test(basename(p)) || (BUILT.test(basename(p)) && MANIFEST.some((m) => existsSync(join(dirname(join(dir, p)), m))));
export async function mergedCheck(root: string, dir: string, pr: { headRefName: string; headRefOid: string }): Promise<{ why?: KeepWhy; branch: string; ignoredCount: number }> {
  const { branch, locked } = await findWorktree(root, dir);
  const keep = (why?: KeepWhy, ignoredCount = 0) => ({ ...(why ? { why } : {}), branch: branch ?? "", ignoredCount });
  if (!madeHere(dir) || !existsSync(dir)) return keep("not-ours");
  if (locked) return keep("locked");
  if (!branch || !/^[0-9a-f]{40,64}$/.test(pr.headRefOid) || (await git(dir, ["rev-parse", "HEAD"])) !== pr.headRefOid) return keep("moved");
  const c = await checkWorkspace(root, dir);
  if (c.dirty) return keep("dirty");
  if (c.ignoredCount > c.ignored.length || c.ignored.some((p) => !remakable(dir, p))) return keep("ignored");
  // 메인에서 복사해 온 것(.env 등)을 여기서 고쳤으면 원본에 없는 값이라 남김
  for (const p of readInclude(root)) {
    const a = join(root, p), b = join(dir, p);
    if (existsSync(b) && !(await ok(git(dir, ["diff", "--no-index", "--quiet", "--", a, b])))) return keep("env");
  }
  return keep(undefined, c.ignoredCount);
}
// 이 폴더 안에서 도는 프로그램이 있나(셸은 뺌 — 노는 터미널) — 터미널 목록은 띄운 폴더만 알아 cd로 들어온 것·앱 밖 터미널을 못 봄
// LC_ALL = Dock에서 켠 앱에는 언어 값이 없어 lsof가 한글 경로를 \xed…로 바꿔 냄(못 알아보면 쓰는 중인 것을 지움)
// 모르면(시간 초과, lsof를 못 돌림) 도는 것으로 침 — 지우지 않게. 끝난 코드 1은 "없음"이거나 일부를 못 읽은 것이라 나온 것만 봄
const SHELLS = /^-?(zsh|bash|sh|fish|dash|ksh|tcsh|nu|pwsh|login)$/;
export async function runsIn(dir: string): Promise<boolean> {
  const out = await new Promise<string>((res) => execFile(process.platform === "darwin" ? "/usr/sbin/lsof" : "lsof", ["-w", "-d", "cwd", "-Fcn"], { timeout: 15_000, maxBuffer: 20_000_000, env: { ...process.env, LC_ALL: process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8" } }, (e, o) => res(e && typeof (e as { code?: unknown }).code !== "number" ? "\0" : String(o))));
  if (out === "\0") return true;
  const at = real(dir); let cmd = "";
  for (const l of out.split("\n")) { if (l[0] === "c") cmd = l.slice(1); else if (l[0] === "n" && (l.slice(1) === at || l.startsWith(`${at}/`, 1)) && !SHELLS.test(cmd)) return true; }
  return false;
}
export async function removeMerged(root: string, dir: string, pr: { headRefName: string; headRefOid: string }): Promise<{ removed: boolean; why?: string; branch: string }> {
  const c = await mergedCheck(root, dir, pr); // 지우기 직전에 다시
  if (c.why) return { removed: false, why: c.why, branch: c.branch };
  const r = await removeWorkspace(root, dir, { expectIgnored: c.ignoredCount });
  if (r.status !== "removed") return { removed: false, why: r.status, branch: c.branch };
  // 브랜치도 — 그 커밋을 가리킬 때만(update-ref가 옛 값을 확인). 커밋은 머지된 PR에 남아 있음
  if (await ok(git(root, ["update-ref", "-d", `refs/heads/${c.branch}`, pr.headRefOid]))) await git(root, ["config", "--local", "--remove-section", `branch.${c.branch}`]).catch(() => {});
  return { removed: true, branch: c.branch };
}

// 남긴 브랜치를 사람이 강제로 — 방금 작업공간을 지우며 -d가 거부해 남긴 브랜치만(아무 브랜치나 -D 하지 않게, 리뷰), 어느 worktree에서도 안 쓰는 것만
const keptBranches = new Set<string>(); // 한계: 서버 메모리 — 재시작하면 잊음(그땐 터미널에서 git branch -D)
export async function forceDeleteBranch(root: string, branch: string): Promise<void> {
  if (!keptBranches.has(`${root}\0${branch}`)) throw new Error("not a kept branch");
  if (!(await validBranch(root, branch))) throw new Error("bad branch");
  const used = (await git(root, ["worktree", "list", "--porcelain"])).split("\n").some((l) => l === `branch refs/heads/${branch}`);
  if (used) throw new Error("branch in use");
  await git(root, ["branch", "-D", "--", branch]);
  keptBranches.delete(`${root}\0${branch}`);
}

