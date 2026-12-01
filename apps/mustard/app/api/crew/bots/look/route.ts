// 봇 둘러보기(#1414) — GET ?bot= 설정·다음 시각·열린 제안 / POST {bot, op: "set"(on·preset·focus)|"run"(지금 둘러보기)|"start"(id)|"dismiss"(id)}.
// start = 제안을 시작함으로 표시하고 부탁 글을 돌려줌(화면이 Home Chat 입력창에 넣음 — 보내기는 사람이).
import { listBots } from "@/lib/crew/crewBots";
import { lookNext, readLook, readSuggestions, setLook, setSuggestion, type LookState } from "@/lib/crew/crewBotLook";
import { canLook, startLook } from "@/lib/crew/crewBotLookRun";
import { crossSite } from "@/lib/crew/crewPolicy";

export const runtime = "nodejs";
const err = (e: unknown) => Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 });
const botRow = (id: string) => { const b = listBots().find((x) => x.id === id); if (!b) throw new Error("not a bot"); return b; };

function view(bot: string, s: LookState) {
  const now = Date.now(), last = s.runs.at(-1);
  return {
    on: s.on, preset: s.preset, focus: s.focus, next: lookNext(s, now), error: s.error ?? null, canLook: canLook(botRow(bot)),
    running: s.runs.some((r) => r.status === "running"), last: last ? { at: last.at, status: last.status, n: last.n ?? 0 } : null,
  };
}
const open = (bot: string) => readSuggestions(bot).filter((x) => x.state === "open").sort((a, b) => b.at - a.at);

export async function GET(request: Request): Promise<Response> {
  const bot = new URL(request.url).searchParams.get("bot") ?? "";
  try { return Response.json({ ok: true, look: view(bot, readLook(bot)), suggestions: open(bot) }); } catch (e) { return err(e); }
}

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  const bot = typeof b.bot === "string" ? b.bot : "";
  try {
    if (b.op === "set") return Response.json({ ok: true, look: view(bot, setLook(bot, { on: b.on, preset: b.preset, focus: b.focus })) });
    if (b.op === "run") { const r = await startLook(botRow(bot), true); if (!r.ok) throw new Error(r.error || "could not start"); return Response.json({ ok: true, look: view(bot, readLook(bot)) }); }
    if (b.op === "start" || b.op === "dismiss") {
      const x = setSuggestion(bot, String(b.id), b.op === "start" ? "started" : "dismissed");
      return Response.json({ ok: true, ...(b.op === "start" ? { ask: x.ask } : {}), suggestions: open(bot) });
    }
    throw new Error("unknown op");
  } catch (e) { return err(e); }
}
