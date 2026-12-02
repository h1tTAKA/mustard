// 봇 파일(#1422) — GET ?bot=&memory=1 내보내기(파일 내용·빼낸 비밀 줄 수) /
// POST {op:"preview", pack} 검토(요약·플래그·버린 칸) / POST {op:"import", pack, provider, model?, name?} 가져오기(새 봇 id, 못 넣은 자동화 수).
import { importPack, makePack, readPack, scanPack } from "@/lib/crew/crewBotPack";
import { crossSite } from "@/lib/crew/crewPolicy";

export const runtime = "nodejs";
const err = (e: unknown) => Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 });

export async function GET(request: Request): Promise<Response> {
  const sp = new URL(request.url).searchParams;
  try {
    const { pack, removed, skillsLeft } = makePack(sp.get("bot") ?? "", { memory: sp.get("memory") === "1" });
    const file = `${pack.bot.name.replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "") || "bot"}.mustard-bot.json`;
    return Response.json({ ok: true, pack, removed, skillsLeft, file });
  } catch (e) { return err(e); }
}

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  const len = request.headers.get("content-length"); // 앱 화면은 늘 보냄 — 없으면(조각 전송) 다 읽기 전에 크기를 알 수 없어 거절(리뷰)
  if (len === null || Number(len) > 2_200_000) return Response.json({ ok: false, error: "file is larger than 1 MB" }, { status: 413 }); // 다 읽기 전에(리뷰)
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  try {
    const { pack, dropped } = readPack(b.pack);
    if (b.op === "preview") {
      return Response.json({ ok: true, dropped, flags: scanPack(pack), summary: {
        name: pack.bot.name, mission: pack.bot.mission, color: pack.bot.color ?? null, aboutLines: pack.about ? pack.about.split("\n").length : 0,
        automations: pack.automations.map((a) => a.name), skills: (pack.skills ?? []).map((k) => k.name), memoryLines: pack.memory ? pack.memory.main.split("\n").filter((l) => l.trim()).length : 0, topics: pack.memory?.topics.length ?? 0,
      } });
    }
    if (b.op !== "import") throw new Error("unknown op");
    const r = importPack(pack, { provider: typeof b.provider === "string" ? b.provider : undefined, model: typeof b.model === "string" ? b.model : undefined, name: typeof b.name === "string" ? b.name : undefined });
    return Response.json({ ok: true, ...r });
  } catch (e) { return err(e); }
}
