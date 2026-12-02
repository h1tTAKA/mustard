// 봇끼리 요청(#1424) — GET ?bot=<id> 받은 요청 / GET ?from=bot:<id>|term:<경로> 보낸 요청(최신 20)
// POST {to, from:{bot}|{term}, kind, text} 보내기(question·handoff면 요청 대화 시작). 보낸이는 main(crew-control)이 cwd로 정해 넣음.
import { listRequests, sentBy } from "@/lib/crew/crewBotRequests";
import { sendAndStart } from "@/lib/crew/crewBotRequestRun";
import { startBotScheduler } from "@/lib/crew/crewBotScheduler";
import { crossSite } from "@/lib/crew/crewPolicy";

export const runtime = "nodejs";
const err = (e: unknown) => Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 });

export async function GET(request: Request): Promise<Response> {
  startBotScheduler(); // 끝 판정은 스케줄러 tick
  const q = new URL(request.url).searchParams;
  try {
    const from = q.get("from") ?? "";
    if (from) {
      const [k, ...rest] = from.split(":"), v = rest.join(":");
      if (!v || (k !== "bot" && k !== "term")) throw new Error("from must be bot:<id> or term:<path>");
      return Response.json({ ok: true, requests: sentBy(k === "bot" ? { bot: v } : { term: v }) });
    }
    return Response.json({ ok: true, requests: listRequests(q.get("bot") ?? "") });
  } catch (e) { return err(e); }
}

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  startBotScheduler();
  const f = (b.from && typeof b.from === "object" ? b.from : {}) as Record<string, unknown>;
  const from = typeof f.bot === "string" && f.bot ? { bot: f.bot } : typeof f.term === "string" && f.term.startsWith("/") ? { term: f.term } : {};
  try {
    const { request: r, to } = await sendAndStart({ to: b.to, from, kind: b.kind, text: b.text });
    return Response.json({ ok: true, request: { id: r.id, kind: r.kind, status: r.status, to: to.id, toName: to.name } });
  } catch (e) { return err(e); }
}
