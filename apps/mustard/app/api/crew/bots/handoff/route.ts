// 터미널 작업 넘기기(#1442) — POST {root, bot, goal?, tab?, agent?, item?: {kind, number, title}}(앱 창만) → 인계 메모 → H10 handoff 요청(보낸이 = 터미널 레포).
// 봇은 받은 요청 대화에서 이어 함. 터미널은 그대로(옮기거나 멈추지 않음).
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { readRecent } from "@/lib/catchupStore";
import { handoffText, itemFileText, itemHandoffText, recentNotes, type GhItem, type HandItem } from "@/lib/crew/crewBotHandoff";
import { botHome, listBots } from "@/lib/crew/crewBots";
import { sendAndStart } from "@/lib/crew/crewBotRequestRun";
import { startBotScheduler } from "@/lib/crew/crewBotScheduler";
import { crossSite } from "@/lib/crew/crewPolicy";
import { tooBroad } from "@/lib/chat/chatSessions";

export const runtime = "nodejs";
const run = promisify(execFile);
// 위로 올라가며 .git(모노레포 하위 앱 폴더도). 홈에서 멈춤 — 홈 자체가 git(dotfiles)이면 ~/Downloads 같은 아무 폴더가 통과하므로(리뷰)
const inRepo = (dir: string) => { const home = realpathSync.native(homedir()); for (let d = realpathSync.native(dir); ; d = dirname(d)) { if (d === home) return false; if (existsSync(join(d, ".git"))) return true; if (dirname(d) === d) return false; } };
// #1492 이슈·PR을 읽어 봇 폴더 handoffs/에 저장 — 봇이 권한 없이 읽게. 돌려줌 = 봇 폴더 기준 경로. 못 읽으면 던짐(봇이 빈손으로 시작하지 않게, 화면에 이유가 뜸)
// 한계: PATH의 gh만 씀(설정에서 gh 경로를 따로 지정한 경우는 못 봄 — 연결 확인과 같음).
const KEEP = 30;
async function saveItem(root: string, bot: string, kind: HandItem["kind"], n: number): Promise<string> {
  const gh = (args: string[]) => run("gh", args, { cwd: root, timeout: 20_000, maxBuffer: 30_000_000, env: { ...process.env, GH_PROMPT_DISABLED: "1" } }).then((r) => r.stdout);
  const fields = `number,title,state,author,url,labels,body,comments${kind === "pr" ? ",reviews,baseRefName,headRefName" : ""}`;
  const [json, diff] = await Promise.all([
    gh([kind, "view", String(n), "--json", fields]).catch((e) => { throw new Error(String((e as { stderr?: string })?.stderr || (e as Error)?.message || e).trim().split("\n")[0].slice(0, 200)); }),
    kind === "pr" ? gh(["pr", "diff", String(n)]).catch(() => null) : null, // 너무 큰 diff는 GitHub이 거절 — 본문만이라도
  ]);
  const home = realpathSync.native(botHome(bot)), dir = join(home, "handoffs");
  mkdirSync(dir, { recursive: true });
  if (realpathSync.native(dir) !== dir) throw new Error("the bot's handoffs folder is a link"); // 봇이 링크로 바꿔 두면 폴더 밖에 쓰게 됨
  const real = realpathSync.native(root), id = createHash("sha256").update(real).digest("hex").slice(0, 8); // 폴더 이름이 같은 레포끼리 안 덮게
  const name = `${basename(real).replace(/[^\w.-]+/g, "_").slice(0, 60)}-${id}-${kind}-${n}.md`, tmp = join(dir, `${randomUUID()}.tmp`);
  const body = itemFileText(kind, JSON.parse(json) as GhItem, diff);
  try { writeFileSync(tmp, body, { flag: "wx" }); renameSync(tmp, join(dir, name)); } // wx = 미리 만들어 둔 링크를 따라가지 않음
  catch (e) { rmSync(tmp, { force: true }); throw e; }
  // 앱이 만든 것만 최근 KEEP개 남김(계속 쌓이면 파일 탭 300개 상한을 다 씀)
  try {
    const old = readdirSync(dir).filter((f) => /-[0-9a-f]{8}-(issue|pr)-\d+\.md$/.test(f)).map((f) => ({ f, st: lstatSync(join(dir, f)) })).filter((x) => x.st.isFile()).sort((x, y) => y.st.mtimeMs - x.st.mtimeMs).slice(KEEP);
    for (const { f } of old) rmSync(join(dir, f), { force: true });
  } catch { /* 정리 실패는 넘기기를 막지 않음 */ }
  return `handoffs/${name}`;
}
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
  let file = "";
  if (it) {
    if (!listBots().some((x) => x.id === b.bot)) return err(new Error("not a bot")); // 멈춘 봇은 아래 sendAndStart가 이유와 함께 거절
    try { file = await saveItem(root, b.bot as string, it.kind!, it.number!); } catch (e) { return err(e); }
  }
  const text = it ? itemHandoffText({ root, file, item: { kind: it.kind!, number: it.number!, title: str(it.title, 400) }, goal: str(b.goal, 4000) }) : handoffText({ root, branch: branch === "HEAD" ? "" : branch, goal: str(b.goal, 4000), tab: str(b.tab, 80), agent: str(b.agent, 40), notes });
  startBotScheduler();
  try {
    const { request: r, to } = await sendAndStart({ to: b.bot, from: { term: root }, kind: "handoff", text }, now);
    return Response.json({ ok: true, id: r.id, to: to.name });
  } catch (e) { return err(e); }
}
