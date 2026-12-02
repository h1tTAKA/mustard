// 봇별 도구(MCP) 허용 목록(#1440) — GET ?bot= → {mcp: "all"|이름[], installed: 설치된 서버 이름} / POST {bot, mcp}(앱 창만)
import { installedServers, readMcp, writeMcp } from "@/lib/crew/crewBotTools";
import { crossSite } from "@/lib/crew/crewPolicy";
import { listBots } from "@/lib/crew/crewBots";

export const runtime = "nodejs";
const err = (e: unknown) => Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 });

export async function GET(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 }); // 설치된 서버 이름도 앱 창에만
  const bot = new URL(request.url).searchParams.get("bot") ?? "";
  if (!listBots().some((b) => b.id === bot)) return err(new Error("not a bot")); // 봇 폴더 밖 경로 막기(리뷰)
  try { return Response.json({ ok: true, mcp: readMcp(bot), installed: installedServers() }); } catch (e) { return err(e); }
}

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  try { return Response.json({ ok: true, mcp: writeMcp(String(b.bot ?? ""), b.mcp) }); } catch (e) { return err(e); }
}
