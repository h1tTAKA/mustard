// 할 일 묶음 규칙(#1490) — 나를 기다림 → 하는 중 → 기다리는 중 → 할 일 → 미룸 → 끝남. 화면과 따로 둬 점검할 수 있게.
import type { BotItem, ItemStatus } from "@/lib/crew/crewBotItems";

export const ITEM_STATUS_LIST: ItemStatus[] = ["open", "in-progress", "waiting", "needs-you", "done", "canceled"];

export const GROUPS = ["needs", "doing", "waiting", "open", "snoozed", "closed"] as const;
export type Group = (typeof GROUPS)[number];
export const FOLDED: Group[] = ["snoozed", "closed"]; // 처음부터 접힌 묶음
export const isClosed = (i: Pick<BotItem, "status">) => i.status === "done" || i.status === "canceled";

export function groupOf(i: BotItem, now: number): Group {
  if (isClosed(i)) return "closed"; // 끝난 티켓은 미뤘어도 끝남
  if ((i.snoozedUntil ?? 0) > now) return "snoozed";
  return i.status === "needs-you" ? "needs" : i.status === "in-progress" ? "doing" : i.status === "waiting" ? "waiting" : "open";
}

// 검색 — "#12"는 그 번호로 시작하는 티켓, 그 밖은 제목·완료 조건·글에 낱말이 모두 있는 것
export function matches(i: BotItem, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  if (/^#\d+$/.test(s)) return `#${i.n}`.startsWith(s);
  const hay = `#${i.n} ${i.title} ${i.doneMeans ?? ""} ${i.activity.map((a) => a.text ?? "").join(" ")}`.toLowerCase();
  return s.split(/\s+/).every((w) => hay.includes(w));
}

// 묶음마다 최근 바뀐 순. 미룸은 먼저 돌아올 것부터
export function groupItems(items: BotItem[], now: number, q = ""): Record<Group, BotItem[]> {
  const out: Record<Group, BotItem[]> = { needs: [], doing: [], waiting: [], open: [], snoozed: [], closed: [] };
  for (const i of items) if (matches(i, q)) out[groupOf(i, now)].push(i);
  for (const g of GROUPS) out[g].sort((a, b) => (g === "snoozed" ? (a.snoozedUntil ?? 0) - (b.snoozedUntil ?? 0) : 0) || b.updatedAt - a.updatedAt || b.n - a.n);
  return out;
}

// 미루기 고를 때 — 3시간 뒤 · 내일 아침 9시 · 다음 월요일 9시(내일이 월요일이면 겹치니 뺌)
export function snoozeTimes(now: number): { key: "later" | "tomorrow" | "monday"; at: number }[] {
  const nine = (days: number) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(9, 0, 0, 0); return d.getTime(); };
  const toMon = ((8 - new Date(now).getDay()) % 7) || 7;
  return [{ key: "later", at: now + 3 * 3_600_000 }, { key: "tomorrow", at: nine(1) }, ...(toMon > 1 ? [{ key: "monday" as const, at: nine(toMon) }] : [])];
}
