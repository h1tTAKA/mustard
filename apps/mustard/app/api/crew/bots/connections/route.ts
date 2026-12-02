// 봇 연결 상태(#1418 H7) — GET. 봇이 밖과 닿는 통로가 살아 있는지: GitHub(gh 로그인 계정), Linear·Jira(앱이 배정 목록을 받는 중인지).
// 모든 봇이 같은 연결을 씀(사용자 로그인 그대로) — 봇별 설정 없음. gh 확인은 1분 동안 기억(정보 탭을 열 때마다 gh를 부르지 않게).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readTrackerAssigned } from "@/lib/trackerSync";

export const runtime = "nodejs";
const pexec = promisify(execFile);
type Gh = { state: "ok" | "signedOut" | "missing" | "unknown"; account?: string };
const g = ((globalThis as unknown as { __mustardGhStatus?: { at: number; v: Gh } }).__mustardGhStatus ??= { at: 0, v: { state: "unknown" } });

async function gh(): Promise<Gh> {
  if (Date.now() - g.at < 60_000) return g.v;
  let v: Gh;
  try {
    const r = await pexec("gh", ["auth", "status", "--hostname", "github.com"], { timeout: 8_000 });
    const out = `${r.stdout}\n${r.stderr}`;
    v = { state: "ok", ...(/account (\S+)/.exec(out)?.[1] ? { account: /account (\S+)/.exec(out)![1] } : {}) };
  } catch (e) {
    const x = e as { code?: string | number; stderr?: string; killed?: boolean };
    v = x.code === "ENOENT" ? { state: "missing" } : x.killed ? { state: "unknown" } : /not logged|auth login|no oauth token/i.test(String(x.stderr ?? "")) ? { state: "signedOut" } : { state: "unknown" };
  }
  g.at = Date.now(); g.v = v;
  return v;
}

export async function GET(): Promise<Response> {
  return Response.json({
    ok: true,
    github: await gh(),
    linear: readTrackerAssigned("linear") ? "receiving" : "idle", // 배정 목록이 10분 안에 왔으면 받는 중(이벤트 자동화가 있을 때만 받음)
    jira: readTrackerAssigned("jira") ? "receiving" : "idle",
  });
}
