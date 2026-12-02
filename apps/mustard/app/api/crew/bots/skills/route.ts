// 봇 스킬(#1428) — GET ?bot=<id> 목록(이름·설명)과 못 읽은 수. 고치기는 봇에게 말로, 또는 [파일] 탭·편집기에서.
import { botHome, listBots } from "@/lib/crew/crewBots";
import { listSkills } from "@/lib/crew/crewBotSkills";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  const bot = new URL(request.url).searchParams.get("bot") ?? "";
  if (!listBots().some((b) => b.id === bot)) return Response.json({ ok: false, error: "not a bot" }, { status: 400 });
  const { skills, skipped } = listSkills(botHome(bot));
  return Response.json({ ok: true, skills: skills.map(({ name, description }) => ({ name, description })), skipped });
}
