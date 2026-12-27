// 터미널 작업 넘기기(#1442) — POST {root, bot, goal?, tab?, agent?, item?: {kind, number, title}}(앱 창만) → 인계 메모 → H10 handoff 요청(보낸이 = 터미널 레포).
// 봇은 받은 요청 대화에서 이어 함. 터미널은 그대로(옮기거나 멈추지 않음).
import { execFile } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { readRecent } from "@/lib/catchupStore";
import { handoffText, itemHandoffText, recentNotes, type HandItem } from "@/lib/crew/crewBotHandoff";
import { sendAndStart } from "@/lib/crew/crewBotRequestRun";
import { startBotScheduler } from "@/lib/crew/crewBotScheduler";
import { crossSite } from "@/lib/crew/crewPolicy";
import { tooBroad } from "@/lib/chat/chatSessions";

export const runtime = "nodejs";
const run = promisify(execFile);
// 위로 올라가며 .git(모노레포 하위 앱 폴더도). 홈에서 멈춤 — 홈 자체가 git(dotfiles)이면 ~/Downloads 같은 아무 폴더가 통과하므로(리뷰)
const inRepo = (dir: string) => { const home = realpathSync.native(homedir()); for (let d = realpathSync.native(dir); ; d = dirname(d)) { if (d === home) return false; if (existsSync(join(d, ".git"))) return true; if (dirname(d) === d) return false; } };
const err = (e: unknown) => Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 });

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  const root = typeof b.root === "string" ? b.root : "";
  if (!isAbsolute(root) || !existsSync(root) || !statSync(root).isDirectory() || tooBroad(realpathSync.native(root)) || !inRepo(root)) return err(new Error("root must be inside a git repository")); // 레포(또는 그 하위 폴더)만, 레포 대화(H8)와 같이 / ·홈과 그 위·시스템·~/Library·홈 숨김 폴더는 거절(홈 자체가 git인 경우 대비, 리뷰)
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
  const it = b.item as Partial<HandItem> | undefined; // #1492 이슈·PR
  if (it && !((it.kind === "issue" || it.kind === "pr") && Number.isInteger(it.number) && it.number! > 0)) return err(new Error("bad item"));
  let branch = "";
  if (!it) try { branch = (await run("git", ["-C", root, "rev-parse", "--abbrev-ref", "HEAD"], { timeout: 3000 })).stdout.trim(); } catch { /* git 아님·느림 — 없이 */ }
  const now = Date.now();
  let notes: ReturnType<typeof recentNotes> = [];
  if (!it) try { notes = recentNotes(readRecent(root, 60), now); } catch { /* 캐치업 없음 */ }
  const text = it ? itemHandoffText({ root, item: { kind: it.kind!, number: it.number!, title: str(it.title, 400) }, goal: str(b.goal, 4000) }) : handoffText({ root, branch: branch === "HEAD" ? "" : branch, goal: str(b.goal, 4000), tab: str(b.tab, 80), agent: str(b.agent, 40), notes });
  startBotScheduler();
  try {
    const { request: r, to } = await sendAndStart({ to: b.bot, from: { term: root }, kind: "handoff", text }, now);
    return Response.json({ ok: true, id: r.id, to: to.name });
  } catch (e) { return err(e); }
}
