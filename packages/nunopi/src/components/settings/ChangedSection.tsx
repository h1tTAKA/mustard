"use client";
// 설정 > 바꾼 설정(#1507) — 기본값과 다른 것만 섹션별로. 이름을 누르면 그 줄로.
import { useRef } from "react";
import { IconArrowBackUp, IconDownload, IconUpload } from "@tabler/icons-react";
import { applySettings, applyStoredAppearance, isChanged, readSettings, useAllSettings, useConfirm, useT, useToast } from "@mustard/core";
import { useReset } from "./Changed";
import { exportSettings, FILE_MAX, readSettingsFile } from "./settingsFile";
import { changedAgents, KNOWN_SETTINGS } from "./settingsKeys";

export const changedSettings = (all: Record<string, unknown>, visible: (section: string) => boolean) => KNOWN_SETTINGS.filter((s) => visible(s.section) && s.keys.some((k) => isChanged(all, k)));

export default function ChangedSection({ sections, onOpen }: { sections: { id: string; label: string; show: boolean }[]; onOpen: (section: string, label: string) => void }) {
  const t = useT(), all = useAllSettings(), reset = useReset(), confirm = useConfirm(), toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const visible = (id: string) => !!sections.find((s) => s.id === id)?.show;
  const list = changedSettings(all, visible);
  const agents = changedAgents(all);
  const groups = sections.map((s) => ({ ...s, items: list.filter((x) => x.section === s.id) })).filter((g) => g.items.length);
  const btn = "inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800";
  const resetAll = async () => {
    if (!(await confirm({ title: t("settings.changedAll"), message: t("settings.changedAllConfirm", { n: list.length }), confirmText: t("settings.changedAll"), tone: "warn" }))) return;
    reset(list.flatMap((s) => s.keys), t("settings.changedAllDone", { n: list.length }));
  };
  const save = () => {
    const { text, n } = exportSettings(all, visible);
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" })), a = document.createElement("a");
    a.href = url; a.download = "mustard-settings.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(t("settings.fileSaved", { n }));
  };
  const load = async (f: File | undefined) => {
    if (fileRef.current) fileRef.current.value = ""; // 같은 파일을 다시 골라도 되게
    if (!f) return;
    const r = f.size > FILE_MAX ? null : readSettingsFile(await f.text(), readSettings(), visible);
    if (!r) { toast(t("settings.fileBad"), "error"); return; }
    const n = r.labels.length, skipped = r.skipped ? ` ${t("settings.fileSkipped", { n: r.skipped })}` : "";
    if (!n) { toast(t("settings.fileSame") + skipped); return; }
    if (!(await confirm({ title: t("settings.fileLoad"), message: `${t("settings.fileConfirm", { n })}${skipped}\n\n${r.labels.map((l) => t(l)).join(" · ")}`, confirmText: t("settings.fileLoad") }))) return;
    const undo = applySettings(r.values);
    applyStoredAppearance();
    toast(t("settings.fileLoaded", { n }), "success", { label: t("agents.undo"), onClick: () => { undo(); applyStoredAppearance(); } });
  };
  return (
    <section id="set-changed" className="scroll-mt-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-xs text-zinc-400 dark:text-zinc-500">{t(list.length || agents.length ? "settings.changedDesc" : "settings.changedNone")}</p>
        {list.length > 1 && <button type="button" onClick={() => void resetAll()} className={btn}><IconArrowBackUp size={13} stroke={2} aria-hidden />{t("settings.changedAll")}</button>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <span className="min-w-0 flex-1 basis-60"><span className="block text-sm text-zinc-700 dark:text-zinc-300">{t("settings.file")}</span><span className="block text-xs text-zinc-400 dark:text-zinc-500">{t("settings.fileDesc")}</span></span>
        <span className="flex gap-2">
          <button type="button" onClick={save} className={btn}><IconDownload size={13} stroke={2} aria-hidden />{t("settings.fileSave")}</button>
          <button type="button" onClick={() => fileRef.current?.click()} className={btn}><IconUpload size={13} stroke={2} aria-hidden />{t("settings.fileLoad")}</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => void load(e.target.files?.[0])} />
        </span>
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
