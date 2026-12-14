// #1470 봇 활동 — 봇 목록 줄 상태 점·활동순 정렬·알림용. GET → { act: { [봇 id]: { busy, ask, needs, at } } }
// busy = 그 봇 대화 중 하나라도 일하는 중, ask = 사람 답을 기다리는 권한 카드, needs = '나 필요' 할 일 수, at = 주인 대화(Home Chat)가 마지막으로 바뀐 때.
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
      let needs = 0;
      try { needs = listItems(b.id).filter((i) => i.status === "needs-you").length; } catch { /* 할 일 파일 못 읽음 — 0 */ }
      act[b.id] = {
        busy: chats.some((c) => c.busy),
        ask: chats.some((c) => chatState(home, c.id)?.items.some((it) => it.k === "perm" && it.state === "pending")),
        needs,
        at: Math.max(0, ...chats.filter((c) => !c.origin).map((c) => c.updatedAt)),
        ...(b.name ? { name: b.name } : {}), ...(b.builtin ? { builtin: true } : {}),
      };
    }
    return Response.json({ ok: true, act });
  } catch (e) { return Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 500 }); }
}
