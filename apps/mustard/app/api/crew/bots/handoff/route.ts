// 터미널 작업 넘기기(#1442) — POST {root, bot, goal?, tab?, agent?}(앱 창만) → 인계 메모 → H10 handoff 요청(보낸이 = 터미널 레포).
// 봇은 받은 요청 대화에서 이어 함. 터미널은 그대로(옮기거나 멈추지 않음).
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { readRecent } from "@/lib/catchupStore";
import { handoffText, recentNotes } from "@/lib/crew/crewBotHandoff";
import { sendAndStart } from "@/lib/crew/crewBotRequestRun";
import { startBotScheduler } from "@/lib/crew/crewBotScheduler";
import { crossSite } from "@/lib/crew/crewPolicy";

export const runtime = "nodejs";
const run = promisify(execFile);
const inRepo = (dir: string) => { for (let d = dir; ; d = dirname(d)) { if (existsSync(join(d, ".git"))) return true; if (dirname(d) === d) return false; } }; // 위로 올라가며 .git(모노레포 하위 앱 폴더도)
const err = (e: unknown) => Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 });

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  const root = typeof b.root === "string" ? b.root : "";
  if (!isAbsolute(root) || !existsSync(root) || !statSync(root).isDirectory() || !inRepo(root)) return err(new Error("root must be inside a git repository")); // 레포(또는 그 하위 폴더)만 — 아무 폴더의 캐치업을 읽지 않게(리뷰)
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
  let branch = "";
  try { branch = (await run("git", ["-C", root, "rev-parse", "--abbrev-ref", "HEAD"], { timeout: 3000 })).stdout.trim(); } catch { /* git 아님·느림 — 없이 */ }
  const now = Date.now();
  let notes: ReturnType<typeof recentNotes> = [];
  try { notes = recentNotes(readRecent(root, 60), now); } catch { /* 캐치업 없음 */ }
  const text = handoffText({ root, branch: branch === "HEAD" ? "" : branch, goal: str(b.goal, 4000), tab: str(b.tab, 80), agent: str(b.agent, 40), notes });
  startBotScheduler();
  try {
    const { request: r, to } = await sendAndStart({ to: b.bot, from: { term: root }, kind: "handoff", text }, now);
    return Response.json({ ok: true, id: r.id, to: to.name });
  } catch (e) { return err(e); }
}
