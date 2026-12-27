"use client";
// 봇 머리줄(#1488) — 오른쪽 칸 맨 위: 아바타·이름·지금 상태(다음 자동화) + 설정·메뉴. 위 막대(BotTitle)는 오른쪽을 접어도 누구와 말하는지 보이게.
import { IconDots, IconPlayerPauseFilled, IconSettings } from "@tabler/icons-react";
import { useT } from "@mustard/core";
import { fmtDateTime } from "@/lib/relTime";
import type { BotAct } from "@/lib/crew/crewBotActivity";
import BotAvatar from "./BotAvatar";
import type { MenuAt } from "./BotMenu";
import { needsOf, tierOf } from "./botLine";

type T = ReturnType<typeof useT>;
export const HEAD_BTN = "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";
const TONE = { needs: "text-amber-700 dark:text-amber-400", busy: "text-emerald-700 dark:text-emerald-400", quiet: "text-zinc-500 dark:text-zinc-400" };

export function stateOf(t: T, a: BotAct | undefined): { text: string; tone: keyof typeof TONE } {
  if (!a) return { text: t("bots.loading"), tone: "quiet" };
  const n = needsOf(a);
  if (a.running) return { text: t("bots.line.running", { name: a.running }), tone: "busy" };
  if (n) return { text: t("bots.needsCount", { n }), tone: "needs" };
  if (a.busy) return { text: t("bots.tier.busy"), tone: "busy" };
  if (a.paused) return { text: t("bots.paused"), tone: "quiet" };
  return { text: a.next ? t("bots.line.next", { when: fmtDateTime(new Date(a.next.at).toISOString()), name: a.next.name }) : t("bots.idle"), tone: "quiet" };
}

export default function BotHead({ name, color, act, onEdit, onMenu }: { name: string; color: string; act?: BotAct; onEdit: () => void; onMenu: (at: MenuAt) => void }) {
  const t = useT(), s = stateOf(t, act), tier = tierOf(act, false);
  return (
    <div className="flex shrink-0 items-center gap-2.5 px-3 pb-2 pt-3">
      <BotAvatar name={name} color={color} size={36} status={tier} ring="ring-white dark:ring-[var(--s-pane)]" />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[13.5px] font-semibold leading-tight text-zinc-900 dark:text-zinc-50" title={name}>{name}</h2>
        <p className={`truncate text-[11.5px] leading-tight ${TONE[s.tone]}`} title={s.text}>{s.text}</p>
      </div>
      <div className="flex shrink-0 items-center">
        <button type="button" onClick={onEdit} title={t("bots.settings.title")} aria-label={t("bots.settings.title")} className={HEAD_BTN}><IconSettings size={15} stroke={2} aria-hidden /></button>
        <button type="button" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMenu({ x: r.right - 184, y: r.bottom + 4 }); }} title={t("bots.menu")} aria-label={t("bots.menu")} aria-haspopup="menu" className={HEAD_BTN}><IconDots size={15} stroke={2} aria-hidden /></button>
      </div>
    </div>
  );
}

export function BotTitle({ name, color, act }: { name: string; color: string; act?: BotAct }) {
  const t = useT(), s = stateOf(t, act);
  return (
    <div className="flex min-w-0 items-center gap-2 pl-1">
      <BotAvatar name={name} color={color} size={20} />
      <span className="min-w-0 truncate text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">{name}</span>
      {act && <span className={`hidden min-w-0 truncate text-[12px] sm:block ${TONE[s.tone]}`}>{s.text}</span>}
    </div>
  );
}

export function PausedBanner({ onResume }: { onResume: () => void }) {
  const t = useT();
  return (
    <div role="status" className="flex shrink-0 items-center gap-2 border-b border-zinc-200 bg-zinc-50 px-4 py-2 text-[12.5px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300">
      <IconPlayerPauseFilled size={13} className="shrink-0 text-zinc-400" aria-hidden />
      <span className="min-w-0 flex-1 leading-snug">{t("bots.pausedLong")}</span>
      <button type="button" onClick={onResume} className="shrink-0 rounded-md px-2 py-0.5 font-medium text-mustard-700 transition hover:bg-mustard-500/10 dark:text-mustard-300">{t("bots.resume")}</button>
    </div>
  );
}
