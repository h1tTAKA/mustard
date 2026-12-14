// #1470 봇 활동 — 봇 목록 줄 상태 점·활동순 정렬·알림용. GET → { act: { [봇 id]: { busy, ask, needs, at } } }
// busy = 그 봇 대화 중 하나라도 일하는 중, ask = 사람 답을 기다리는 권한 카드, needs = '나 필요' 할 일 수(-1 = 못 읽음), at = 주인 대화(Home Chat)가 마지막으로 바뀐 때.
// 안 읽음·답 마침은 주인 대화만 봄(자동화 결과는 주인 대화에 노트로 들어와 거기서 잡힘).
// listChats가 처음 읽는 봇 폴더는 살아 있는 세션에 다시 붙음(#1358) — 일하는 중을 알려면 필요(의도).
// 한계: 봇마다 대화 목록·할 일 파일을 매번 읽음 — 봇이 수십 개로 늘면 파일 시각으로 캐시.
import { listBots, botHome } from "@/lib/crew/crewBots";
import { listItems } from "@/lib/crew/crewBotItems";
import { listChats, chatState } from "@/lib/chat/chatSessions";

export const runtime = "nodejs";
export type BotAct = { busy: boolean; ask: boolean; needs: number; at: number; name?: string; builtin?: boolean }; // name·builtin = 알림 제목(봇 화면을 안 열어도)

export async function GET(): Promise<Response> {
  try {
    const act: Record<string, BotAct> = {};
    for (const b of listBots()) {
      const home = botHome(b.id), chats = listChats(home);
      let needs = -1;
      try { needs = listItems(b.id).filter((i) => i.status === "needs-you").length; } catch { /* 못 읽음 — 다음에 다시 읽혀도 '늘었다'로 알리지 않게 -1 */ }
      act[b.id] = {
        busy: chats.some((c) => c.busy),
        ask: chats.some((c) => chatState(home, c.id)?.items.some((it) => it.k === "perm" && it.state === "pending")), // 일하는 중 표시와 따로 봄(권한 대기를 쉬는 것으로 볼 수 있어, 리뷰)
        needs,
        at: Math.max(0, ...chats.filter((c) => !c.origin).map((c) => c.updatedAt)),
        ...(b.name ? { name: b.name } : {}), ...(b.builtin ? { builtin: true } : {}),
      };
    }
    return Response.json({ ok: true, act });
  } catch (e) { return Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 500 }); }
}
