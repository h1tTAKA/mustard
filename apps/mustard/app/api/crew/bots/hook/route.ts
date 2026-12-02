// 로컬 웹훅(#1438) — POST ?bot=<id>&id=<자동화 id>, 머리 "Authorization: Bearer <key>", 본문 = 글(JSON이면 그대로 문자열로).
// 같은 컴퓨터 스크립트용(한계: 개발 모드엔 앱 창 쿠키 검사가 없어 자동화 목록의 key가 curl에도 보임 — 배포 앱은 아님): 앱 서버는 127.0.0.1에만 붙고, 다른 출처 브라우저 요청은 앱 전체 가드(proxy guardApi)가 막음. 앱 창 쿠키 검사(crossSite)는 안 씀(스크립트엔 쿠키가 없음).
// 실행 중이 아니면 바로 시작, 실행 중이면 대기함(끝나면 스케줄러가 묶어서). 응답: {ok, state: "started"|"queued"}
import { hookIn, HOOK_TEXT, listAutomations } from "@/lib/crew/crewBotAutomations";
import { hookEvents, launchWait, startBotScheduler } from "@/lib/crew/crewBotScheduler";
import { listBots } from "@/lib/crew/crewBots";

export const runtime = "nodejs";
const no = (status: number, error: string) => Response.json({ ok: false, error }, { status });
async function readCapped(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null;
  const reader = req.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (done || !value) break;
    n += value.byteLength;
    if (n > max) { void reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

export async function POST(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const bot = q.get("bot") ?? "", id = q.get("id") ?? "";
  const key = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!key) return no(401, "missing key");
  // 본문은 바이트를 세며 읽음 — 길이 머리가 없거나(chunked) 틀려도 상한에서 멈춤(리뷰)
  const raw = await readCapped(request, HOOK_TEXT * 16);
  if (raw === null) return no(413, "body too large");
  let text = raw.trim();
  try { const j = JSON.parse(raw); text = typeof j === "string" ? j : typeof j?.text === "string" ? j.text : JSON.stringify(j); } catch { /* 그냥 글 */ }
  text = text.slice(0, HOOK_TEXT) || "(empty)";
  startBotScheduler();
  let state: "start" | "queued";
  try { state = hookIn(bot, id, key, text); }
  catch (e) {
    const why = String((e as Error)?.message ?? e);
    return why === "not found" || why === "not a bot" ? no(404, "not found") : /too many|busy/.test(why) ? no(429, why) : no(409, why);
  }
  if (state === "queued") return Response.json({ ok: true, state: "queued" });
  const b = listBots().find((x) => x.id === bot), a = b && listAutomations(bot).find((x) => x.id === id);
  if (!b || !a) return no(404, "not found");
  const now = Date.now();
  const r = await launchWait(b, a, now, now, hookEvents([{ at: now, text }])); // 60초까지만 기다림(AI 시작이 멈춰도 응답은 돌려줌, 리뷰)
  if (!r) return Response.json({ ok: true, state: "starting" });
  return r.ok ? Response.json({ ok: true, state: "started" }) : no(500, r.error || "could not start");
}
