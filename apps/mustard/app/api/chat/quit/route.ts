// 완전히 종료 직전(#1535) — main이 채팅 서버를 끄기 전에 부름. 답하던 채팅의 쓰던 글과 "멈춤"을 저장.
import { settleForQuit } from "@/lib/chat/chatSessions";
import { crossSite } from "@/lib/crew/crewPolicy";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  return Response.json({ ok: true, settled: settleForQuit() });
}
