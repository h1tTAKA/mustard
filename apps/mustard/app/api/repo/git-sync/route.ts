import { existsSync, statSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pausedOp } from "@/lib/repo/gitPausedOp";

// 로컬 최신화(#946) — fetch(원격 참조만) / pull(--ff-only, fast-forward만 안전). 서버 전용.
export const runtime = "nodejs";
const pexecFile = promisify(execFile);

export async function POST(request: Request): Promise<Response> {
  let path: unknown, action: unknown, sure: unknown;
  try { ({ path, action, sure } = await request.json()); } catch { return Response.json({ ok: false, error: "invalid body" }, { status: 400 }); }
  if (typeof path !== "string" || !path.trim()) return Response.json({ ok: false, error: "path required" }, { status: 400 });
  if (!existsSync(path) || !statSync(path).isDirectory()) return Response.json({ ok: false, error: "not a directory" }, { status: 400 });
  if (action === "continue" || action === "abort" || action === "skip") { // #1455 멈춘 작업 계속·건너뛰기·중단 — 되돌리는 둘은 화면에서 물은 뒤에만(리뷰)
    if (action !== "continue" && sure !== true) return Response.json({ ok: false, error: "not confirmed" }, { status: 400 });
    return opStep(path, action);
  }
  if (action !== "pull" && action !== "fetch") return Response.json({ ok: false, error: "invalid action" }, { status: 400 });

  // pull은 --ff-only(fast-forward만) — 충돌·머지 커밋 방지. non-ff면 git이 실패.
  const args = action === "pull" ? ["pull", "--ff-only"] : ["fetch"];
  try {
    const { stdout, stderr } = await pexecFile("git", args, { cwd: path, maxBuffer: 20_000_000, timeout: 30000 });
    return Response.json({ ok: true, stdout: (stdout || stderr || "").trim() });
  } catch (e) {
    // non-ff pull, 네트워크 오류 등 — stderr에 사유. 앱 에러 아님(사용자 안내용).
    const err = e as { stderr?: string; message?: string };
    return Response.json({ ok: false, error: (err.stderr || err.message || "git failed").trim().slice(0, 500) });
  }
}

// #1455 멈춘 rebase·merge·cherry-pick·revert·am — 무슨 작업인지는 서버가 git 폴더를 보고 정함(화면 값 안 믿음).
// 계속할 때 편집기를 열지 않게 GIT_EDITOR=true(기본 커밋 메시지 그대로).
// 시간 상한은 길게 — 커밋 훅·서명이 느릴 때 도중에 끊으면 index.lock이 남음(리뷰). 끝없이 매달리지만 않게 5분.
async function opStep(path: string, action: "continue" | "abort" | "skip"): Promise<Response> {
  const opts = { cwd: path, maxBuffer: 20_000_000, timeout: 300_000 } as const;
  try {
    const gitDir = (await pexecFile("git", ["rev-parse", "--absolute-git-dir"], opts)).stdout.trim();
    const op = pausedOp(gitDir);
    if (!op) return Response.json({ ok: false, error: "nothing paused" });
    if (action === "skip" && op === "merge") return Response.json({ ok: false, error: "merge has no skip" });
    const { stdout, stderr } = await pexecFile("git", [op, `--${action}`], { ...opts, env: { ...process.env, GIT_EDITOR: "true" } });
    return Response.json({ ok: true, stdout: (stdout || stderr || "").trim().slice(0, 500) });
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string; message?: string };
    return Response.json({ ok: false, error: (err.stderr || err.stdout || err.message || "git failed").trim().slice(0, 500) });
  }
}
