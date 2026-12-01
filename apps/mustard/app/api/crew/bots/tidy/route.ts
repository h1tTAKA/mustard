// 봇 기억 정리(#1412) — GET ?bot= 상태(주기·마지막·되돌릴 수 있는지) / POST {bot, op: "set"(mode)|"undo"(at)|"run"}.
// run = 지금 정리(끝날 때까지 기다림, 최대 10분). 기록의 정리 전·후 글은 보내지 않음(크고, 화면엔 필요 없음).
import { listBots } from "@/lib/crew/crewBots";
import { readMemory, readTidy, setTidyMode, undoTidy, type TidyState } from "@/lib/crew/crewBotTidy";
import { runTidy } from "@/lib/crew/crewBotTidyRun";
import { crossSite } from "@/lib/crew/crewPolicy";

export const runtime = "nodejs";
const err = (e: unknown) => Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 });
const running = ((globalThis as unknown as { __mustardTidyNow?: Set<string> }).__mustardTidyNow ??= new Set());

function view(bot: string, s: TidyState) {
  const last = s.history.at(-1);
  return {
    mode: s.mode, lastAt: s.lastAt || null, error: s.error ?? null, running: running.has(bot),
    last: last ? { at: last.at, merged: last.merged, retired: last.retired, undone: !!last.undone, canUndo: !last.undone && readMemory(bot) === last.after } : null,
  };
}

export async function GET(request: Request): Promise<Response> {
  const bot = new URL(request.url).searchParams.get("bot") ?? "";
  try { return Response.json({ ok: true, tidy: view(bot, readTidy(bot)) }); } catch (e) { return err(e); }
}

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  const bot = typeof b.bot === "string" ? b.bot : "";
  try {
    if (b.op === "set") return Response.json({ ok: true, tidy: view(bot, setTidyMode(bot, b.mode)) });
    if (b.op === "undo") return Response.json({ ok: true, tidy: view(bot, undoTidy(bot, Number(b.at))) });
    if (b.op !== "run") throw new Error("unknown op");
    const row = listBots().find((x) => x.id === bot);
    if (!row) throw new Error("not a bot");
    if (running.has(bot)) throw new Error("already running");
    running.add(bot);
    try {
      const r = await runTidy(row, readTidy(bot));
      if ("error" in r) throw new Error(r.error);
      return Response.json({ ok: true, result: r, tidy: view(bot, readTidy(bot)) });
    } finally { running.delete(bot); }
  } catch (e) { return err(e); }
}
