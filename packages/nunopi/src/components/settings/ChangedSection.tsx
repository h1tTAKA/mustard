"use client";
// 설정 > 바꾼 설정(#1507) — 기본값과 다른 것만 섹션별로. 이름을 누르면 그 줄로.
import { IconArrowBackUp } from "@tabler/icons-react";
import { isChanged, useAllSettings, useConfirm, useT } from "@mustard/core";
import { useReset } from "./Changed";
import { changedAgents, KNOWN_SETTINGS } from "./settingsKeys";

export const changedSettings = (all: Record<string, unknown>, visible: (section: string) => boolean) => KNOWN_SETTINGS.filter((s) => visible(s.section) && s.keys.some((k) => isChanged(all, k)));

export default function ChangedSection({ sections, onOpen }: { sections: { id: string; label: string; show: boolean }[]; onOpen: (section: string, label: string) => void }) {
  const t = useT(), all = useAllSettings(), reset = useReset(), confirm = useConfirm();
  const list = changedSettings(all, (id) => !!sections.find((s) => s.id === id)?.show);
  const agents = changedAgents(all);
  const groups = sections.map((s) => ({ ...s, items: list.filter((x) => x.section === s.id) })).filter((g) => g.items.length);
  const btn = "inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800";
  const resetAll = async () => {
    if (!(await confirm({ title: t("settings.changedAll"), message: t("settings.changedAllConfirm", { n: list.length }), confirmText: t("settings.changedAll"), tone: "warn" }))) return;
    reset(list.flatMap((s) => s.keys), t("settings.changedAllDone", { n: list.length }));
  };
  return (
    <section id="set-changed" className="scroll-mt-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-xs text-zinc-400 dark:text-zinc-500">{t(list.length || agents.length ? "settings.changedDesc" : "settings.changedNone")}</p>
        {list.length > 1 && <button type="button" onClick={() => void resetAll()} className={btn}><IconArrowBackUp size={13} stroke={2} aria-hidden />{t("settings.changedAll")}</button>}
      </div>
      {groups.map((g) => (
        <div key={g.id} className="space-y-1.5">
          <h3 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">{g.label}</h3>
          <ul className="divide-y divide-zinc-200 rounded-2xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {g.items.map((s) => (
              <li key={s.label} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <button type="button" onClick={() => onOpen(g.id, t(s.label))} className="min-w-0 truncate text-left text-sm text-zinc-700 hover:underline dark:text-zinc-300">{t(s.label)}</button>
                <button type="button" onClick={() => reset(s.keys, t("settings.changedDone", { name: t(s.label) }))} aria-label={t("settings.changedReset", { name: t(s.label) })} className={btn}>{t("settings.reset")}</button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {agents.length > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
          <span className="min-w-0"><span className="block text-sm text-zinc-700 dark:text-zinc-300">{t("settings.changedAgents")}</span><span className="block truncate text-xs text-zinc-400 dark:text-zinc-500">{agents.join(", ")}</span></span>
          <button type="button" onClick={() => onOpen("set-agents", t("agents.installed"))} className={btn}>{t("settings.changedOpen")}</button>
        </div>
      )}
    </section>
  );
}
