import { existsSync, statSync } from "node:fs";
import { spawn } from "node:child_process";
import { parseGrepLine, ignoreCase, type ContentHit } from "@/lib/repo/fileSearch";

// #1459 파일 내용 검색 — git grep(무시 파일 제외, 안 올린 새 파일 포함, 바이너리 제외). 서버 전용.
// 결과가 많으면 HIT_MAX에서 멈춤(capped), 파일당 PER_FILE개. git 레포가 아니면 notGit(이름 검색만 됨).
export const runtime = "nodejs";
const HIT_MAX = 300, PER_FILE = 20, TIME_MAX = 10_000;

export async function POST(request: Request): Promise<Response> {
  let path: unknown, q: unknown;
  try { ({ path, q } = await request.json()); } catch { return Response.json({ ok: false, error: "invalid body" }, { status: 400 }); }
  if (typeof path !== "string" || !path.trim() || !existsSync(path) || !statSync(path).isDirectory()) return Response.json({ ok: false, error: "not a directory" }, { status: 400 });
  if (typeof q !== "string" || !q.trim() || q.length > 200) return Response.json({ ok: false, error: "bad query" }, { status: 400 });
  const args = ["grep", "-z", "-n", "-I", "-F", "--untracked", `--max-count=${PER_FILE}`, ...(ignoreCase(q) ? ["-i"] : []), "-e", q, "--"];
  return new Promise<Response>((res) => {
    const hits: ContentHit[] = [];
    let buf = "", capped = false, done = false, err = "";
    const child = spawn("git", args, { cwd: path, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, LC_ALL: "C" } }); // 오류 글을 영어로(한국어·일본어로 번역되면 "레포 아님"을 못 알아봄, 리뷰)
    request.signal.addEventListener("abort", () => { child.kill(); finish(Response.json({ ok: false, error: "aborted" })); }); // 화면이 다음 글자로 취소하면 git도 멈춤(리뷰)
    const finish = (r: Response) => { if (done) return; done = true; clearTimeout(timer); res(r); };
    const timer = setTimeout(() => { capped = true; child.kill(); finish(Response.json({ ok: true, hits, capped })); }, TIME_MAX);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d: string) => {
      buf += d;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const h = parseGrepLine(buf.slice(0, nl), q); buf = buf.slice(nl + 1);
        if (h) hits.push(h);
        if (hits.length >= HIT_MAX) { capped = true; child.kill(); finish(Response.json({ ok: true, hits, capped })); return; }
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d: string) => { err += d; });
    child.on("error", () => finish(Response.json({ ok: false, error: "git not found" })));
    child.on("close", (code) => {
      if (code === 0 || code === 1) finish(Response.json({ ok: true, hits, capped })); // 1 = 없음
      else if (/not a git repository/i.test(err)) finish(Response.json({ ok: true, hits: [], notGit: true }));
      else finish(Response.json({ ok: false, error: err.trim().slice(0, 300) || `git grep ${code}` }));
    });
  });
}
