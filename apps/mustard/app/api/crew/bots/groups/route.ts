// 봇 홈 그룹 방(#1432) — GET 목록(+답하는 중인 봇) / GET ?id= 글 전체
// POST {op:"create"|"update"|"delete", ...} / POST {op:"post", id, text} 주인 글 → 답할 봇마다 H10 요청(question, 보낸이 = 그룹)
import { applyGroupOp, getGroup, listGroups, postOwner, type Group, type GroupMsg, type GroupOp } from "@/lib/crew/crewBotGroups";
import { listRequests, TEXT_MAX } from "@/lib/crew/crewBotRequests";
import { sendAndStart } from "@/lib/crew/crewBotRequestRun";
import { startBotScheduler } from "@/lib/crew/crewBotScheduler";
import { listBots } from "@/lib/crew/crewBots";
import { crossSite } from "@/lib/crew/crewPolicy";

export const runtime = "nodejs";
const err = (e: unknown) => Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 });
// 지금 이 방 글에 답하는 중인 봇
const answering = (g: Group) => g.bots.filter((b) => { try { return listRequests(b).some((r) => r.status === "running" && "group" in r.from && r.from.group === g.id); } catch { return false; } });

export async function GET(request: Request): Promise<Response> {
  startBotScheduler(); // 답 끝 판정은 스케줄러 tick
  const id = new URL(request.url).searchParams.get("id");
  try {
    if (id) { const g = getGroup(id); if (!g) throw new Error("no group"); return Response.json({ ok: true, group: g, answering: answering(g) }); }
    return Response.json({ ok: true, groups: listGroups().map((g) => ({ id: g.id, name: g.name, bots: g.bots, reply: g.reply, updatedAt: g.updatedAt, last: g.msgs.at(-1) ?? null, answering: answering(g) })) });
  } catch (e) { return err(e); }
}

// 요청 글 = 최근 글 + 주인 글을 JSON 한 줄씩(남이 쓴 글 울타리). 요청 상한(4000자) 안에 들도록 앞 글은 짧게·오래된 것부터 뺌.
function requestText(context: GroupMsg[], msg: GroupMsg): string {
  const names = new Map(listBots().map((b) => [b.id, b.name || b.id]));
  // 봇 줄은 "bot:이름" — 이름이 owner인 봇이 주인 글처럼 보이지 않게(리뷰)
  const line = (m: GroupMsg, max: number) => { const t = m.text.replace(/\s+/g, " "); return JSON.stringify({ from: m.from === "owner" ? "owner" : `bot:${names.get(m.from) ?? m.from}`, text: t.length > max ? `${t.slice(0, max)}…(cut)` : t }); };
  // 실제 줄 길이(따옴표·역슬래시 이스케이프 포함)로 재서 상한 안까지 줄임(리뷰)
  let max = TEXT_MAX;
  let last = line(msg, max);
  while (last.length > TEXT_MAX && max > 100) { max = Math.floor(max * 0.85); last = line(msg, max); }
  const out: string[] = [];
  let left = TEXT_MAX - last.length - 1;
  for (const m of [...context].reverse()) { const l = line(m, 300); if (l.length + 1 > left) break; out.unshift(l); left -= l.length + 1; }
  return [...out, last].join("\n");
}

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  try {
    if (b.op === "post") {
      startBotScheduler();
      const { msg, targets, context, group } = postOwner(String(b.id ?? ""), b.text);
      const text = requestText(context, msg);
      const started: string[] = [], busy: string[] = [], failed: string[] = [];
      for (const to of targets) {
        try { await sendAndStart({ to, from: { group: group.id, groupName: group.name }, kind: "question", text }); started.push(to); }
        catch (e) { (/still running/.test(String((e as Error)?.message)) ? busy : failed).push(to); } // 앞 답이 안 끝난 봇은 건너뜀
      }
      return Response.json({ ok: true, msg, started, busy, failed, noTarget: !targets.length });
    }
    const g = applyGroupOp(b as unknown as GroupOp);
    return Response.json({ ok: true, group: g });
  } catch (e) { return err(e); }
}
