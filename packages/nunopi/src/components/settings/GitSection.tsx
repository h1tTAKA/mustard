"use client";
// 설정 > Git(#954) — PR 기본값·자동 fetch·브랜치 앞말
import { useSetting, setSetting, GKEYS, GIT_DEFAULTS, useT } from "@mustard/core";
import Changed from "./Changed";
import { Switch } from "./settingsControls";

export default function GitSection() {
  const t = useT();
  const gPrBase = useSetting<string>(GKEYS.prBaseDefault, GIT_DEFAULTS.prBaseDefault);
  const gPrDraft = useSetting<boolean>(GKEYS.prDraftDefault, GIT_DEFAULTS.prDraftDefault);
  const gAutoFetch = useSetting<boolean>(GKEYS.autoFetch, GIT_DEFAULTS.autoFetch);
  const gAutoExplain = useSetting<boolean>(GKEYS.autoExplainCommits, GIT_DEFAULTS.autoExplainCommits); // #1054
  const gBranchPrefix = useSetting<string>(GKEYS.branchPrefix, GIT_DEFAULTS.branchPrefix);
  return (
    <section id="set-git" className="scroll-mt-4 space-y-4 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      {/* PR base 기본값 */}
      <div className="space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.gitPrBase")}<Changed name="settings.gitPrBase" /></span>
        <input type="text" value={gPrBase} onChange={(e) => setSetting(GKEYS.prBaseDefault, e.target.value)} placeholder={t("settings.gitPrBasePlaceholder")}
          className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-[13px] text-zinc-900 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50" />
      </div>
      {/* branch prefix */}
      <div className="space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.gitBranchPrefix")}<Changed name="settings.gitBranchPrefix" /></span>
        <input type="text" value={gBranchPrefix} onChange={(e) => setSetting(GKEYS.branchPrefix, e.target.value)} placeholder={t("settings.gitBranchPrefixPlaceholder")}
          className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-[13px] text-zinc-900 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50" />
      </div>
      {/* 토글: PR 초안 기본 / 자동 fetch */}
      {([
        { key: GKEYS.prDraftDefault, on: gPrDraft, label: t("settings.gitPrDraft"), desc: t("settings.gitPrDraftDesc") },
        { key: GKEYS.autoFetch, on: gAutoFetch, label: t("settings.gitAutoFetch"), desc: t("settings.gitAutoFetchDesc") },
        { key: GKEYS.autoExplainCommits, on: gAutoExplain, label: t("settings.gitAutoExplain"), desc: t("settings.gitAutoExplainDesc") },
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
