// #1470 봇 활동 — 봇 목록·오른쪽 머리줄·알림이 같이 쓰는 지금 상태. GET → { act: { [봇 id]: BotAct } } (모양은 crewBotActivity)
// busy = 그 봇 대화 중 하나라도 일하는 중, asks = 사람 답을 기다리는 카드(어느 대화인지), needs = '나 필요' 할 일 수(-1 = 못 읽음),
// at·last = 주인 대화(Home Chat)가 마지막으로 바뀐 때·마지막 말, next·running = 다음·지금 도는 자동화(#1488).
// 안 읽음·답 마침은 주인 대화만 봄(자동화 결과는 주인 대화에 노트로 들어와 거기서 잡힘).
// listChats가 처음 읽는 봇 폴더는 살아 있는 세션에 다시 붙음(#1358) — 일하는 중을 알려면 필요(의도).
// 한계: 봇마다 대화 목록·할 일·자동화 파일을 매번 읽음 — 봇이 수십 개로 늘면 파일 시각으로 캐시.
import { listBots, botHome } from "@/lib/crew/crewBots";
import { listItems, snoozed } from "@/lib/crew/crewBotItems";
import { listAutomations, nextRun } from "@/lib/crew/crewBotAutomations";
import { lastLine, pendingAsks, type BotAct } from "@/lib/crew/crewBotActivity";
import { listChats, historyChats, chatState } from "@/lib/chat/chatSessions";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  try {
    const act: Record<string, BotAct> = {}, now = Date.now();
    for (const b of listBots()) {
      const home = botHome(b.id), chats = listChats(home);
      const items = (id: string) => chatState(home, id)?.items ?? [];
      const asks = chats.flatMap((c) => pendingAsks(c.id, c.title, c.origin, items(c.id))); // 일하는 중 표시와 따로 봄(권한 대기를 쉬는 것으로 볼 수 있어, 리뷰)
      const mine = historyChats(home).filter((c) => !c.origin); // 최근 순. 빈 대화는 빼고(봇을 열기만 해도 하나 생겨 '방금'·새 답이 됐음) 지난 대화는 넣음(새 대화를 열어도 마지막 활동이 안 사라지게)
      let needs = -1, needItems: BotAct["needItems"] = [];
      try { const n = listItems(b.id).filter((i) => i.status === "needs-you" && !snoozed(i, now)).sort((x, y) => y.updatedAt - x.updatedAt); needs = n.length; needItems = n.slice(0, 5).map((i) => ({ n: i.n, title: i.title })); }
      catch { /* 못 읽음 — 다음에 다시 읽혀도 '늘었다'로 알리지 않게 -1 */ }
      let next: BotAct["next"], running: string | undefined;
      try {
        for (const a of listAutomations(b.id)) {
          if (a.runs.some((r) => r.status === "running")) running ??= a.name;
          const at = b.paused ? null : nextRun(a, now);
          if (at !== null && (!next || at < next.at)) next = { name: a.name, at };
        }
      } catch { /* 깨진 파일 — 자동화 탭이 알림 */ }
      const last = mine[0] && lastLine(items(mine[0].id));
      act[b.id] = {
        busy: chats.some((c) => c.busy), ask: asks.length > 0, asks, needs, needItems,
        at: mine[0]?.updatedAt ?? 0,
        ...(last ? { last } : {}), ...(next ? { next } : {}), ...(running ? { running } : {}), ...(b.paused ? { paused: b.paused } : {}),
        ...(b.name ? { name: b.name } : {}), ...(b.builtin ? { builtin: true } : {}),
      };
    }
    return Response.json({ ok: true, act });
  } catch (e) { return Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 500 }); }
}
