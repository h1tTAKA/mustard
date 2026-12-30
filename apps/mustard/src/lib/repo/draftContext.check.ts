// draftContext 점검 — node src/lib/repo/draftContext.check.ts (임시 레포로 진짜 git을 돌림)
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { draftContext, fairCut, isSecretPath } from "./draftContext.ts";

for (const p of [".env", "a/.env.local", "k/server.pem", "id_rsa", ".npmrc", ".envrc", "config/prod.env", "secrets.yml", "k8s/app-secret.yaml", "prod.tfvars", "infra/terraform.tfstate", "credentials.yml", "AuthKey.p8", ".pgpass", ".my.cnf", ".s3cfg", "a.kdbx", ".env-prod", ".env_local", "x/.docker/config.json", "app/google-services.json", "prod.env.local", "app.env.production", "id_ed25519_work", "id_rsa_github", "db.credentials.json", "kubeconfig", "kubeconfig.yaml", "prod.kubeconfig", "kube-config-prod.yaml"]) assert.ok(isSecretPath(p), p);
for (const p of [".env.example", ".env-sample", "id_rsa.pub", "src/env.ts", "config.json", "src/env.ts", "src/secrets.ts", "secretary.json", "keyboard.ts", "a/keys.md"]) assert.ok(!isSecretPath(p), p);

const cut = fairCut(`diff --git a/big b/big\n${"x".repeat(5000)}\ndiff --git a/small b/small\n+hello\n`, 1000);
assert.ok(cut.includes("+hello") && cut.includes("[… cut]") && cut.length < 1100, "큰 파일만 자르고 작은 파일은 그대로");

const dir = mkdtempSync(join(tmpdir(), "draft-"));
const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: dir, encoding: "utf8" });
try {
  g("init", "-q", "-b", "main"); mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "a.txt"), "one\n"); g("add", "."); 
  assert.ok((await draftContext(dir, "commit")).patch.includes("+one"), "첫 커밋 전에도 됨");
  g("commit", "-qm", "feat: 첫 커밋");
  await assert.rejects(draftContext(dir, "commit"), /no-changes/);
  writeFileSync(join(dir, "a.txt"), "two\n"); writeFileSync(join(dir, ".env"), "TOKEN=abc123\n"); g("add", ".");
  writeFileSync(join(dir, "a.txt"), "three\n"); // 고르지 않은 변경
  const c = await draftContext(join(dir, "sub"), "commit"); // 아래 폴더를 열었어도 레포 전체
  assert.ok(c.patch.includes("+two") && !c.patch.includes("three"), "고른 변경만");
  assert.ok(!c.patch.includes("abc123") && c.files.includes(".env"), "비밀 파일은 이름만");
  assert.deepStrictEqual(c.hidden, [".env"]); assert.equal(c.log, "feat: 첫 커밋"); assert.equal(c.branch, "main");
  g("commit", "-qm", "chore: env"); g("mv", ".env", "settings.txt");
  assert.ok(!(await draftContext(dir, "commit")).patch.includes("-TOKEN"), "비밀 파일의 지운 줄도 안 보냄");
  g("reset", "-q", "--hard"); g("switch", "-qc", "feat/x");
  await assert.rejects(draftContext(dir, "pr"), /no-changes/);
  writeFileSync(join(dir, "b.txt"), "bee\n"); g("add", "."); g("commit", "-qm", "feat: bee");
  mkdirSync(join(dir, ".github")); writeFileSync(join(dir, ".github/pull_request_template.md"), "## 요약\n");
  const p = await draftContext(dir, "pr");
  assert.ok(p.patch.includes("+bee") && p.commits === "- feat: bee" && p.template.includes("## 요약") && p.branch === "feat/x");
  assert.equal((await draftContext(dir, "pr", { base: "main", head: "feat/x" })).commits, "- feat: bee");
  g("update-ref", "refs/remotes/origin/main", "main"); g("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"); // 원격이 있는 보통 레포
  assert.equal((await draftContext(dir, "pr")).commits, "- feat: bee", "머리는 지금 브랜치(origin/HEAD 아님)");
  assert.equal((await draftContext(dir, "pr", { base: "main" })).commits, "- feat: bee");
  await assert.rejects(draftContext(dir, "pr", { base: "--output=/tmp/x" }), /no-base/);
  await assert.rejects(draftContext(dir, "pr", { head: "nope" }), /no-head/);
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log("draftContext ok");
