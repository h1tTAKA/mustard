"use client";
// 할 일 목록·상세가 같이 쓰는 조각(#1490) — 상태 점, 티켓 하나에 할 수 있는 일(끝냄·미루기·취소) 메뉴.
import { IconAlarm, IconAlarmOff, IconArrowBackUp, IconCheck, IconX } from "@tabler/icons-react";
import { useT } from "@mustard/core";
import { fmtDateTime } from "@/lib/relTime";
import type { BotItem, ItemStatus } from "@/lib/crew/crewBotItems";
import type { MenuItem } from "./BotMenu";
import { isClosed, snoozeTimes } from "./itemGroups";

export type Post = (body: Record<string, unknown>) => Promise<boolean>;
export const when = (at: number) => fmtDateTime(new Date(at).toISOString());

// 상태 점 — 글자 없이도 구분되게 모양·색 둘 다(끝 = 체크, 할 일 = 빈 동그라미). 나를 기다림은 왼쪽 목록과 같은 주황.
const DOT: Record<ItemStatus, string> = {
  open: "border border-zinc-400 dark:border-zinc-500",
  "in-progress": "bg-emerald-500",
  waiting: "bg-sky-500",
  "needs-you": "bg-amber-500",
  done: "",
  canceled: "bg-zinc-300 dark:bg-zinc-600",
};
export const Dot = ({ s }: { s: ItemStatus }) => s === "done"
  ? <IconCheck size={12} stroke={2.6} className="shrink-0 text-emerald-500" aria-hidden />
  : <span className={`mx-[2px] h-2 w-2 shrink-0 rounded-full ${DOT[s]}`} aria-hidden />;

const I = { size: 14, stroke: 2 };
export function snoozeMenu(t: ReturnType<typeof useT>, i: BotItem, post: Post): MenuItem[] {
  const now = Date.now();
  return [
    ...snoozeTimes(now).map((s) => ({ key: s.key, label: `${t(`bots.items.snooze.${s.key}`)} · ${when(s.at)}`, icon: <IconAlarm {...I} />, run: () => void post({ op: "snooze", n: i.n, until: s.at }) })),
    ...((i.snoozedUntil ?? 0) > now ? [{ key: "off", gap: true, label: t("bots.items.snooze.off"), icon: <IconAlarmOff {...I} />, run: () => void post({ op: "snooze", n: i.n, until: null }) }] : []),
  ];
}
export function itemMenu(t: ReturnType<typeof useT>, i: BotItem, post: Post): MenuItem[] {
  const set = (status: ItemStatus) => () => void post({ op: "set", n: i.n, status });
  if (isClosed(i)) return [{ key: "reopen", label: t("bots.items.reopen"), icon: <IconArrowBackUp {...I} />, run: set("open") }];
  return [
    { key: "done", label: t("bots.items.markDone"), icon: <IconCheck {...I} />, run: set("done") },
    ...snoozeMenu(t, i, post).map((m, k) => (k === 0 ? { ...m, gap: true } : m)),
    { key: "cancel", gap: true, danger: true, label: t("bots.items.markCanceled"), icon: <IconX {...I} />, run: set("canceled") },
  ];
}
