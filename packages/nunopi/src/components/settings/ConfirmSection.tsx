"use client";
// 설정 > 확인(#929) — 되돌리기 어려운 일을 하기 전에 물을지
import { useSetting, setSetting, CKEYS, CONFIRM_DEFAULTS, useT } from "@mustard/core";
import Changed from "./Changed";
import { Switch } from "./settingsControls";

export default function ConfirmSection({ workspace }: { workspace: boolean }) {
  const t = useT();
  const cSkipDelete = useSetting<boolean>(CKEYS.skipDelete, CONFIRM_DEFAULTS.skipDelete);
  const skipChat = useSetting<boolean>(CKEYS.skipDeleteChat, CONFIRM_DEFAULTS.skipDeleteChat), skipAuto = useSetting<boolean>(CKEYS.skipDeleteAuto, CONFIRM_DEFAULTS.skipDeleteAuto); // #1509
  const cSkipCloseTab = useSetting<boolean>(CKEYS.skipCloseTab, CONFIRM_DEFAULTS.skipCloseTab);
  const cConfirmCloseTerminal = useSetting<boolean>(CKEYS.confirmCloseTerminal, CONFIRM_DEFAULTS.confirmCloseTerminal);
  return (
    <section id="set-confirm" className="scroll-mt-4 space-y-4 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      {([
        { key: CKEYS.skipDelete, on: cSkipDelete, label: t("settings.confirmSkipDelete"), desc: t("settings.confirmSkipDeleteDesc") },
        ...(workspace ? [
          { key: CKEYS.skipDeleteChat, on: skipChat, label: t("settings.confirmSkipDeleteChat"), desc: t("settings.confirmSkipDeleteChatDesc") },
          { key: CKEYS.skipDeleteAuto, on: skipAuto, label: t("settings.confirmSkipDeleteAuto"), desc: t("settings.confirmSkipDeleteAutoDesc") },
        ] : []),
        { key: CKEYS.skipCloseTab, on: cSkipCloseTab, label: t("settings.confirmSkipCloseTab"), desc: t("settings.confirmSkipCloseTabDesc") },
        { key: CKEYS.confirmCloseTerminal, on: cConfirmCloseTerminal, label: t("settings.confirmCloseTerminal"), desc: t("settings.confirmCloseTerminalDesc") },
      ]).map((row) => (
        <div key={row.key} className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{row.label}<Changed name={row.key} /></span>
            <p className="text-xs text-zinc-400 dark:text-zinc-500">{row.desc}</p>
          </div>
          <Switch on={row.on} label={row.label} onChange={() => setSetting(row.key, !row.on)} />
        </div>
      ))}
    </section>
  );
}
