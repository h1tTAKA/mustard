import { existsSync, statSync } from "node:fs";
import { draftContext } from "@/lib/repo/draftContext";
import { crossSite } from "@/lib/crew/crewPolicy";

// AI 초안 재료(#1344) — 커밋·PR 글을 쓸 diff와 최근 커밋 제목. 읽기만. 서버 전용.
export const runtime = "nodejs";
const KNOWN = ["no-changes", "no-base", "no-head"];

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "invalid body" }, { status: 400 }); }
  const { path, kind } = b, str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  if (typeof path !== "string" || !path.trim() || !existsSync(path) || !statSync(path).isDirectory()) return Response.json({ ok: false, error: "not a directory" }, { status: 400 });
  if (kind !== "commit" && kind !== "pr") return Response.json({ ok: false, error: "bad kind" }, { status: 400 });
  try { return Response.json({ ok: true, ...(await draftContext(path, kind, { base: str(b.base), head: str(b.head) })) }); }
  catch (e) { const m = String((e as Error)?.message ?? e); return Response.json({ ok: false, error: KNOWN.includes(m) ? m : m.slice(0, 300) }); }
}
