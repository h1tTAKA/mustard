// 채팅 권한 카드 답(#1341) — {root, id, permId, allow, why?(거절 이유 #1465), answers?(질문 답 #1469 — 서버가 질문에 맞춰 거름)}.
import { isAbsolute } from "node:path";
import { answerPermission } from "@/lib/chat/chatSessions";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  let b: { root?: unknown; id?: unknown; permId?: unknown; allow?: unknown; why?: unknown; answers?: unknown };
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  if (typeof b.root !== "string" || !isAbsolute(b.root) || typeof b.id !== "string" || typeof b.permId !== "string") return Response.json({ ok: false, error: "bad request" }, { status: 400 });
  return Response.json({ ok: answerPermission(b.root, b.id, b.permId, b.allow === true, typeof b.why === "string" ? b.why : undefined, b.answers) });
}
