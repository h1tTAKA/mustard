// 봇 목록 줄 규칙(#1488) — 둘째 줄에 무엇을 보일지·정렬·고정. 화면 없이 점검할 수 있게 따로.
// 나를 기다리는 것 > 일하는 중 > 멈춤 > 마지막 말 > 다음 자동화 > 소개. (왼쪽 목록·오른쪽 머리줄·호버 카드가 같은 값을 씀)
import type { BotAct } from "../../lib/crew/crewBotActivity.ts";

export type BotTier = "needs" | "unread" | "busy" | "paused" | "idle";
type T = (k: string, v?: Record<string, string | number>) => string;

export const needsOf = (a: BotAct | undefined) => (a ? a.asks.length + Math.max(0, a.needs) : 0);
// 줄 상태 — 나 필요 > 안 읽음 > 일하는 중 > 멈춤 > 조용
export const tierOf = (a: BotAct | undefined, unread: boolean): BotTier => (!a ? "idle" : needsOf(a) > 0 ? "needs" : unread ? "unread" : a.busy ? "busy" : a.paused ? "paused" : "idle");
export const TIER_RANK: Record<BotTier, number> = { needs: 0, unread: 1, busy: 2, paused: 4, idle: 3 };

export type Line = { text: string; tone: "needs" | "busy" | "quiet" };
export function lineOf(t: T, a: BotAct | undefined, desc: string, when: (at: number) => string): Line {
  if (!a) return { text: desc, tone: "quiet" };
  const ask = a.asks[0];
  if (ask) return { text: t(`bots.line.${ask.kind ?? "perm"}`), tone: "needs" };
  if (a.needs > 0) return { text: a.needItems[0] ? `#${a.needItems[0].n} ${a.needItems[0].title}` : t("bots.tier.needs"), tone: "needs" };
  if (a.running) return { text: t("bots.line.running", { name: a.running }), tone: "busy" };
  if (a.busy) return { text: t("bots.tier.busy"), tone: "busy" };
  if (a.paused) return { text: t("bots.paused"), tone: "quiet" };
  if (a.last) return { text: a.last.me ? t("bots.line.me", { text: a.last.text }) : a.last.text, tone: "quiet" };
  if (a.next) return { text: t("bots.line.next", { when: when(a.next.at), name: a.next.name }), tone: "quiet" };
  return { text: desc, tone: "quiet" };
}

export const SORTS = ["active", "recent", "created", "name"] as const;
export type Sort = (typeof SORTS)[number];
export type Row = { id: string; name: string; tier: BotTier; at: number; createdAt: number };
// 고정한 봇은 늘 위(고정한 순서). active = 나를 기다리는 봇부터, recent = 마지막 대화순. 아직 대화가 없으면 만든 때로 봄(새 봇이 맨 아래로 안 가게).
export function sortRows<R extends Row>(rows: R[], sort: Sort, pinned: string[]): R[] {
  const pin = (r: R) => { const i = pinned.indexOf(r.id); return i < 0 ? Infinity : i; };
  const by = (a: R, z: R) => sort === "name" ? a.name.localeCompare(z.name)
    : sort === "created" ? z.createdAt - a.createdAt
    : (sort === "active" ? TIER_RANK[a.tier] - TIER_RANK[z.tier] : 0) || (z.at || z.createdAt) - (a.at || a.createdAt);
  return [...rows].sort((a, z) => { const p = pin(a), q = pin(z); return p !== q ? (p < q ? -1 : 1) : by(a, z); });
}
