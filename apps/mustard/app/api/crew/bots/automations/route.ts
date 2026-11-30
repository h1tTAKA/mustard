// 봇 자동화(#1406) — GET ?bot=<id> 목록(+다음 시각) / POST {bot, op: "add"|"set"|"remove"|"run", ...} 후 바뀐 자동화.
// run = 지금 실행(슬롯·한 번 소모 안 함). 실행 중이면 거절(겹침 방지).
import { applyAutomationOp, listAutomations, nextRun, type AutomationOp } from "@/lib/crew/crewBotAutomations";
import { listBots } from "@/lib/crew/crewBots";
import { crossSite } from "@/lib/crew/crewPolicy";
import { launch, startBotScheduler } from "@/lib/crew/crewBotScheduler";

export const runtime = "nodejs";
const err = (e: unknown) => Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 });

export async function GET(request: Request): Promise<Response> {
  startBotScheduler(); // instrumentation이 못 띄웠어도(개발 서버 새로 고침 등) 화면을 열면 돎
  const bot = new URL(request.url).searchParams.get("bot") ?? "";
  try {
    const now = Date.now();
    return Response.json({ ok: true, now, automations: listAutomations(bot).map((a) => ({ ...a, nextAt: nextRun(a, now) })) });
  } catch (e) { return err(e); }
}

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  const bot = typeof b.bot === "string" ? b.bot : "";
  try {
    if (b.op === "run") {
      const botRow = listBots().find((x) => x.id === bot);
      const a = botRow && listAutomations(bot).find((x) => x.id === b.id);
      if (!botRow || !a) throw new Error(`no automation ${String(b.id)}`);
      if (a.runs.some((r) => r.status === "running")) throw new Error("already running");
      const r = await launch(botRow, a, null);
      if (!r.ok) throw new Error(r.error || "could not start");
      return Response.json({ ok: true, automation: listAutomations(bot).find((x) => x.id === a.id) });
    }
    return Response.json({ ok: true, automation: applyAutomationOp(bot, b as unknown as AutomationOp) });
  } catch (e) { return err(e); }
}
