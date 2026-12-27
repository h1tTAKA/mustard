// 봇 지금 상태 한 장(#1470 → #1488) — 왼쪽 목록·오른쪽 머리줄·할 일 맨 위가 모두 이 값을 씀(따로 세면 숫자가 어긋남). 서버 전용(타입만 화면이 씀).
import type { ChatItem } from "../chat/chatTimeline.ts";

export type BotAsk = { chatId: string; title: string; tool: string; kind?: "question" | "plan"; origin?: string }; // 사람 답을 기다리는 카드(어느 대화인지)
export type BotAct = {
  busy: boolean; ask: boolean; needs: number; at: number; // needs = '나 필요' 할 일 수(-1 = 못 읽음), at = 주인 대화가 마지막으로 바뀐 때
  name?: string; builtin?: boolean; // 알림 제목(봇 화면을 안 열어도)
  asks: BotAsk[]; needItems: { n: number; title: string }[];
  last?: { text: string; me: boolean }; next?: { name: string; at: number }; running?: string; paused?: number;
};

// 마지막 말 한 줄 — 앱이 넣은 머리말 글("[Mustard: …")과 도구 줄은 건너뜀. 마크다운 표시는 지움.
const SCAN = 4000; // 긴 글은 앞만 봄 — 몇 초마다 도는 자리라(리뷰)
export function lastLine(items: ChatItem[], max = 140): { text: string; me: boolean } | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.k !== "user" && it.k !== "text") continue;
    if (it.k === "user" && it.text.trimStart().startsWith("[Mustard:")) continue;
    const text = it.text.slice(0, SCAN).replace(/```[\s\S]*?(```|$)/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(#{1,6}|[-*+]|\d+\.|>)\s+/gm, "").replace(/`+|~~|(?<!\s)\*+|\*+(?!\s)|(?<!\w)_+(?=\S)|(?<=[^\s_])_+(?!\w)/g, "").replace(/\s+/g, " ").trim();
    if (text) return { text: text.length > max ? `${text.slice(0, max)}…` : text, me: it.k === "user" };
  }
  return undefined;
}
export const pendingAsks = (chatId: string, title: string, origin: string | undefined, items: ChatItem[]): BotAsk[] =>
  items.flatMap((it) => (it.k === "perm" && it.state === "pending" ? [{ chatId, title, tool: it.tool, ...(it.kind ? { kind: it.kind } : {}), ...(origin ? { origin } : {}) }] : []));
