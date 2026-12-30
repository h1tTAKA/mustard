// AI 초안 재료(#1344) — 커밋(고른 변경만)·PR(기준 브랜치와 갈라진 뒤 전부)의 파일 목록·diff·최근 커밋 제목. 서버 전용, 읽기만.
// 한계: 비밀은 파일 이름으로만 거름 — 보통 코드 파일 안에 적힌 토큰은 못 거름(에이전트가 레포를 읽을 때와 같음).
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const pexec = promisify(execFile);
const git = async (cwd: string, args: string[]) => (await pexec("git", args, { cwd, timeout: 20_000, maxBuffer: 20_000_000 })).stdout;
const quiet = (p: Promise<string>) => p.then((s) => s.trim(), () => "");

export interface DraftContext { branch: string; files: string; patch: string; log: string; commits: string; template: string; hidden: string[] }

export const PATCH_MAX = 40_000;
const SECRET = /(^|\/)(\.docker\/config\.json|[^/]*\.env([._-][^/]*)?|google-services\.json|GoogleService-Info\.plist|\.envrc|\.npmrc|\.netrc|\.pgpass|\.my\.cnf|\.s3cfg|\.pypirc|\.htpasswd|\.git-credentials|([^/]*[._-])?kube-?config([._-][^/]*)?|[^/]*\.tfvars(\.json)?|([^/]*[._-])?secrets?([._-][^/]*)?\.(ya?ml|json|toml|ini|txt|properties)|id_(rsa|dsa|ecdsa|ed25519)([._-][^/]*)?|([^/]*[._-])?credentials(\.(json|ya?ml|toml|ini))?|auth\.json|\.docker(cfg|configjson)|[^/]*\.tfstate(\.backup)?|service-account[^/]*\.json|[^/]*\.(pem|key|p8|ppk|kdbx|p12|pfx|keystore|jks))$/i;
const SAMPLE = /[._-](example|sample|template|dist|pub)$/i; // .pub = 공개 키
export const isSecretPath = (p: string) => SECRET.test(p) && !SAMPLE.test(p);

// 길면 파일마다 고르게 자름 — 앞 파일 하나가 자리를 다 쓰지 않게. 작은 파일이 남긴 몫은 큰 파일이 나눠 씀
export function fairCut(patch: string, max = PATCH_MAX): string {
  if (patch.length <= max) return patch;
  const parts = patch.split(/^(?=diff --git )/m).filter(Boolean);
  const share = new Array<number>(parts.length).fill(0);
  let left = max, n = parts.length;
  for (const i of parts.map((_, k) => k).sort((a, b) => parts[a].length - parts[b].length)) { share[i] = Math.min(parts[i].length, Math.floor(left / n)); left -= share[i]; n--; }
  return parts.map((p, i) => (share[i] < p.length ? `${p.slice(0, share[i])}\n[… cut]\n` : p)).join("");
}

const TEMPLATES = [".github/pull_request_template.md", ".github/PULL_REQUEST_TEMPLATE.md", "pull_request_template.md", "PULL_REQUEST_TEMPLATE.md", "docs/pull_request_template.md"];

async function commitOf(cwd: string, ref: string): Promise<string> {
  if (!ref || ref.startsWith("-")) return "";
  for (const r of [`refs/remotes/origin/${ref}`, `refs/heads/${ref}`, ref]) { const s = await quiet(git(cwd, ["rev-parse", "--verify", "--quiet", `${r}^{commit}`])); if (s) return s; }
  return "";
}

export async function draftContext(cwd: string, kind: "commit" | "pr", o: { base?: string; head?: string } = {}): Promise<DraftContext> {
  let range = ["--cached"], commits = "", template = "", branch = await quiet(git(cwd, ["branch", "--show-current"]));
  if (kind === "pr") {
    const top = (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
    let base = "";
    for (const b of o.base ? [o.base] : ["HEAD", "main", "master"]) { base = await commitOf(cwd, b === "HEAD" ? "refs/remotes/origin/HEAD" : b); if (base) break; }
    if (!base) throw new Error("no-base");
    // 머리 = 적은 브랜치(로컬 먼저 — 아직 안 민 커밋까지), 없으면 지금 브랜치
    const head = o.head ? (await quiet(git(cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${o.head}^{commit}`]))) || (await commitOf(cwd, o.head)) : await quiet(git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])); // commitOf는 origin/HEAD(원격 기본 브랜치)를 먼저 잡음
    if (!head) throw new Error("no-head");
    if (o.head) branch = o.head;
    const from = await quiet(git(cwd, ["merge-base", base, head]));
    if (!from) throw new Error("no-base");
    range = [from, head];
    commits = (await quiet(git(cwd, ["log", "--no-merges", "-50", "--format=- %s", `${from}..${head}`]))).slice(0, 5000);
    const f = TEMPLATES.map((p) => join(top, p)).find((p) => existsSync(p));
    if (f) { try { template = readFileSync(f, "utf8").slice(0, 5000); } catch { /* 폴더 등 — 없는 셈 */ } }
  }
  // --no-renames: 비밀 파일을 다른 이름으로 옮긴 것도 두 이름 다 보이게(옛 이름으로 걸러짐)
  const names = (await git(cwd, ["diff", ...range, "--no-renames", "--name-only", "-z"])).split("\0").filter(Boolean);
  if (!names.length) throw new Error("no-changes");
  const hidden = names.filter(isSecretPath);
  const files = (await git(cwd, ["diff", ...range, "--no-renames", "--no-color", "--stat=160", "--stat-count=200"])).trim().slice(0, 12_000);
  const patch = hidden.length === names.length ? "" : await git(cwd, ["diff", ...range, "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv", "--", ":/", ...hidden.slice(0, 500).map((p) => `:(top,exclude,literal)${p}`)]).catch(() => ""); // 너무 큼 등 — 파일 목록만으로
  return { branch, files, patch: hidden.length > 500 ? "" : fairCut(patch), log: await quiet(git(cwd, ["log", "--no-merges", "-12", "--format=%s"])), commits, template, hidden };
}
