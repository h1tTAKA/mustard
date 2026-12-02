// 새 봇 제안(#1426) — GET ?bot=<id> 제안 목록 / POST {bot, op:"add", name, purpose, watches?, does?, reports?} 봇이 제안(main crew-control이 봇 판정)
// POST {bot, op:"create"|"dismiss", id} 주인이 카드에서 결정(한 번만). add면 제안한 봇 Home Chat에 카드 노트.
import { addNote, listChats } from "@/lib/chat/chatSessions";
import { addOffer, decideOffer, listOffers } from "@/lib/crew/crewBotOffers";
import { botHome } from "@/lib/crew/crewBots";
import { crossSite } from "@/lib/crew/crewPolicy";

export const runtime = "nodejs";
const err = (e: unknown) => Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 });

export async function GET(request: Request): Promise<Response> {
  try { return Response.json({ ok: true, offers: listOffers(new URL(request.url).searchParams.get("bot") ?? "") }); }
  catch (e) { return err(e); }
}

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  const bot = typeof b.bot === "string" ? b.bot : "";
  try {
    if (b.op === "add") {
      // 카드 = Home Chat 노트(id만 — 상태는 카드가 읽음). Home Chat이 없으면 받지 않음(카드 없이 쌓이지 않게, 리뷰)
      const home = listChats(botHome(bot)).filter((c) => !c.origin).sort((x, y) => y.updatedAt - x.updatedAt)[0];
      if (!home) throw new Error("offers work only in your Home Chat");
      const offer = addOffer(bot, b);
      addNote(botHome(bot), home.id, { title: offer.name, text: offer.id, at: offer.at, code: "offer" });
      return Response.json({ ok: true, offer });
    }
    if (b.op === "create" || b.op === "dismiss") return Response.json({ ok: true, offer: decideOffer(bot, String(b.id ?? ""), b.op) });
    throw new Error("op must be add, create or dismiss");
  } catch (e) { return err(e); }
}
