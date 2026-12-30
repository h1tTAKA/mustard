"use client";
// 설정 > Git(#954) — PR 기본값·자동 fetch·브랜치 앞말
import { useSetting, setSetting, GKEYS, GIT_DEFAULTS, useT } from "@mustard/core";
import type { ModeProviders } from "../../lib/modeProviders";
import AiPick from "./AiPick";
import Changed from "./Changed";
import { Switch } from "./settingsControls";

export default function GitSection({ modeProviders }: { modeProviders: ModeProviders }) {
  const t = useT();
  const gPrBase = useSetting<string>(GKEYS.prBaseDefault, GIT_DEFAULTS.prBaseDefault);
  const gPrDraft = useSetting<boolean>(GKEYS.prDraftDefault, GIT_DEFAULTS.prDraftDefault);
  const gAutoFetch = useSetting<boolean>(GKEYS.autoFetch, GIT_DEFAULTS.autoFetch);
  const gAutoExplain = useSetting<boolean>(GKEYS.autoExplainCommits, GIT_DEFAULTS.autoExplainCommits); // #1054
  const gAutoName = useSetting<boolean>(GKEYS.autoBranchName, GIT_DEFAULTS.autoBranchName); // #1307
  const gBranchPrefix = useSetting<string>(GKEYS.branchPrefix, GIT_DEFAULTS.branchPrefix);
  const commitRules = useSetting<string>(GKEYS.commitRules, GIT_DEFAULTS.commitRules), prRules = useSetting<string>(GKEYS.prRules, GIT_DEFAULTS.prRules); // #1344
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
        { key: GKEYS.autoBranchName, on: gAutoName, label: t("settings.autoBranchName"), desc: t("settings.autoBranchNameDesc") },
      ]).map((row) => (
        <div key={row.key} className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{row.label}<Changed name={row.key} /></span>
            <p className="text-xs text-zinc-400 dark:text-zinc-500">{row.desc}</p>
          </div>
          <Switch on={row.on} label={row.label} onChange={() => setSetting(row.key, !row.on)} />
        </div>
      ))}
      {/* #1344 [AI로 쓰기] — 커밋 메시지·PR 글 초안 */}
      <div className="border-t border-zinc-100 pt-4 dark:border-zinc-800">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.draftAi")}<Changed name="settings.draftAi" /></span>
        <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.draftAiDesc")}</p>
        <AiPick label={t("settings.draftAi")} pKey={GKEYS.draftProvider} mKey={GKEYS.draftModel} modeProviders={modeProviders} />
      </div>
      {([["commitRules", commitRules], ["prRules", prRules]] as const).map(([k, v]) => (
        <div key={k} className="space-y-1.5">
          <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t(`settings.${k}`)}<Changed name={`settings.${k}`} /></span>
          <p className="text-xs text-zinc-400 dark:text-zinc-500">{t(`settings.${k}Desc`)}</p>
          <textarea value={v} onChange={(e) => setSetting(GKEYS[k], e.target.value)} rows={3} maxLength={4000} aria-label={t(`settings.${k}`)} placeholder={t(`settings.${k}Placeholder`)}
            className="w-full resize-y rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-[13px] text-zinc-900 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50" />
        </div>
      ))}
    </section>
  );
}
