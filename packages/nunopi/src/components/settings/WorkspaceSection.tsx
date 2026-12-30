"use client";
// 설정 > 워크스페이스(#939) — 기본 폴더
import { useSetting, setSetting, WKEYS, WORKSPACE_DEFAULTS, useT, type StartMode } from "@mustard/core";
import Changed from "./Changed";
import { SettingRow, Segmented } from "./settingsControls";

export default function WorkspaceSection() {
  const t = useT();
  const wDefaultFolder = useSetting<string>(WKEYS.defaultFolder, WORKSPACE_DEFAULTS.defaultFolder); // #939
  const start = useSetting<StartMode>(WKEYS.startMode, WORKSPACE_DEFAULTS.startMode); // #1509
  // 워크스페이스 기본 폴더 선택(#939) — OS 폴더 창서 고른 경로 저장.
  const pickDefaultFolder = async () => {
    const nd = typeof window !== "undefined" ? window.nunopiDesktop : undefined;
    if (!nd?.pickRepoFolder) return;
    const r = await nd.pickRepoFolder({ defaultPath: wDefaultFolder || undefined });
    if (!r.canceled && r.path) setSetting(WKEYS.defaultFolder, r.path);
  };
  return (
    <section id="set-workspace" className="scroll-mt-4 space-y-4 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      <SettingRow name="settings.startMode" title={t("settings.startMode")} desc={t("settings.startModeDesc")}>
        <Segmented options={["last", "repo", "bots"] as const} value={start} label={t("settings.startMode")} render={(o) => t(o === "last" ? "settings.startMode.last" : o === "repo" ? "bots.modeRepo" : "bots.modeBots")} onChange={(o) => setSetting(WKEYS.startMode, o)} />
      </SettingRow>
      <div className="space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.defaultFolder")}<Changed name="settings.defaultFolder" /></span>
        <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.defaultFolderDesc")}</p>
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate rounded-lg border border-zinc-200 px-3 py-1.5 text-[13px] text-zinc-600 dark:border-zinc-700 dark:text-zinc-300" title={wDefaultFolder || undefined}>
            {wDefaultFolder || t("settings.defaultFolderNone")}
          </span>
          <button type="button" onClick={() => void pickDefaultFolder()}
            className="shrink-0 rounded-lg border border-zinc-200 px-3 py-1.5 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800">{t("settings.chooseFolder")}</button>
          {wDefaultFolder ? (
            <button type="button" onClick={() => setSetting(WKEYS.defaultFolder, "")}
              className="shrink-0 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-[13px] text-zinc-500 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800">{t("settings.clear")}</button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
