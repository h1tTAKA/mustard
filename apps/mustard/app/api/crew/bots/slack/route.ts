// Slack 연결(#1434) — main(electron/slack.cjs)과 화면이 부름. 토큰은 여기 없음.
// GET → 설정(기본 봇) / GET ?out=1 → 보낼 함(main이 가져가 스레드에 답글)
// POST {op:"in", channel, thread, user, text} 받은 글 → 봇 고르기 → H10 요청(보낸이 = Slack 채널/사용자). 같은 스레드에서 돌고 있으면 줄 세웠다 차례로, 끝난 앞 문답은 같이 실음(#1475)
// POST {op:"sent", ids, failed} 보낸 것 지움·실패 셈 / POST {op:"config", defaultBot?, allow?}(allow = 물을 수 있는 사람 id, #1477)
import { listBots } from "@/lib/crew/crewBots";
import { markOut, pendingOut, pickBot, queueOut, setAllow, setDefaultBot, slackAllowed, slackConfig } from "@/lib/crew/crewBotSlack";
import { sendAndStart, slackBusy, slackEarlier, slackKick, slackQueue, slackWaiting } from "@/lib/crew/crewBotRequestRun";
import { startBotScheduler } from "@/lib/crew/crewBotScheduler";
import { crossSite } from "@/lib/crew/crewPolicy";

export const runtime = "nodejs";
const err = (e: unknown) => Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 });
const deniedAt = new Map<string, number>(); // 목록 밖 사람에게 알린 때 — 시간당 한 번만 답함(글마다 봇이 답하지 않게, 리뷰). 한계: 메모리
const ID = /^[A-Z0-9]{1,30}$/, TS = /^\d{1,12}\.\d{1,8}$/; // Slack 채널·사용자 id, 메시지 ts

export async function GET(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 }); // 보낼 함엔 봇 답이 있음(리뷰)
  if (new URL(request.url).searchParams.get("out")) return Response.json({ ok: true, items: pendingOut() });
  return Response.json({ ok: true, ...slackConfig() });
}

export async function POST(request: Request): Promise<Response> {
  if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  try {
    if (b.op === "in") {
      const channel = String(b.channel ?? ""), user = String(b.user ?? ""), thread = String(b.thread ?? ""), text = typeof b.text === "string" ? b.text : "";
      if (!ID.test(channel) || !ID.test(user) || !TS.test(thread) || !text.trim()) throw new Error("bad slack message");
      if (!slackAllowed(user)) { // #1477 서버에서 막음
        if (Date.now() - (deniedAt.get(user) ?? 0) < 3_600_000) return Response.json({ ok: true, ignored: true });
        if (deniedAt.size > 500) deniedAt.clear();
        deniedAt.set(user, Date.now());
        throw new Error("you're not on this Mustard's list of people who can ask its bots — ask its owner to add you");
      }
      const pick = pickBot(text, listBots().map((x) => ({ id: x.id, name: x.name || x.id })), slackConfig().defaultBot);
      if (!pick) throw new Error("no bot named at the start and no default bot — start with a bot name, or pick a default bot in Mustard");
      // 읽기 제한은 Claude 권한 훅(ask)으로만 걸림 — 다른 AI는 도구를 안 묻고 쓸 수 있어 Slack에선 Claude Code 봇만(리뷰)
      const target = listBots().find((x) => x.id === pick.bot);
      if (target && target.provider !== "claude-code") throw new Error("Slack works only with bots that run on Claude Code (so Mustard can keep them read-only)");
      if (target?.paused) throw new Error(`${target.name || target.id} is paused by its owner right now`); // #1488 돌던 스레드도 줄 세우지 않음(다시 시작할 때 묵은 질문이 쏟아지지 않게, 리뷰)
      startBotScheduler(); // 끝 판정은 스케줄러 tick
      if (slackBusy(pick.bot, channel, thread)) { // #1475 같은 스레드에서 돌고 있으면 줄 세움 — 끝나면 앞 문답과 같이 차례로
        if (!slackQueue({ bot: pick.bot, channel, thread, user, text: pick.text })) throw new Error("too many questions waiting in this thread — wait for the answers");
        slackKick(pick.bot, channel, thread); // 쉬고 있으면 맨 앞(남은 줄일 수 있음)부터 바로 시작
        if (slackWaiting(pick.bot, channel, thread)) queueOut(channel, thread, `(${target?.name || pick.bot} will answer this after the current question)`); // 이 글이 아직 줄에 있을 때만(리뷰)
        return Response.json({ ok: true, queued: true, to: target?.name || pick.bot });
      }
      const { request: r, to } = await sendAndStart({ to: pick.bot, from: { slack: { key: `${channel}/${user}`, name: `Slack ${user}`, channel, thread } }, kind: "question", text: pick.text }, Date.now(), slackEarlier(pick.bot, channel, thread));
      return Response.json({ ok: true, id: r.id, to: to.name });
    }
    if (b.op === "sent") {
      const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
      markOut(ids(b.ids), ids(b.failed));
      return Response.json({ ok: true });
    }
    if (b.op === "config") {
      if ("allow" in b) setAllow(b.allow);
      if ("defaultBot" in b) setDefaultBot(b.defaultBot ?? null);
      return Response.json({ ok: true, ...slackConfig() });
    }
    throw new Error("op must be in, sent or config");
  } catch (e) { return err(e); }
}
