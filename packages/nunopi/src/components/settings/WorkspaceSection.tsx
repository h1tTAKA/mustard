"use client";
// 설정 > 워크스페이스(#939) — 시작 화면·기본 폴더·작업공간 위치와 정리
import { useSetting, setSetting, WKEYS, WORKSPACE_DEFAULTS, useT, type StartMode, type MergedCleanup } from "@mustard/core";
import Changed from "./Changed";
import { SettingRow, Segmented } from "./settingsControls";

function FolderRow({ name, skey, none }: { name: string; skey: string; none: string }) {
  const t = useT();
  const val = useSetting<string>(skey, "");
  // OS 폴더 창에서 고른 경로 저장(#939)
  const pick = async () => {
    const nd = typeof window !== "undefined" ? window.nunopiDesktop : undefined;
    if (!nd?.pickRepoFolder) return;
    const r = await nd.pickRepoFolder({ defaultPath: val || undefined });
    if (!r.canceled && r.path) setSetting(skey, r.path);
  };
  return (
    <div className="space-y-1.5">
      <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t(name)}<Changed name={name} /></span>
      <p className="text-xs text-zinc-400 dark:text-zinc-500">{t(`${name}Desc`)}</p>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate rounded-lg border border-zinc-200 px-3 py-1.5 text-[13px] text-zinc-600 dark:border-zinc-700 dark:text-zinc-300" title={val || undefined}>
          {val || none}
        </span>
        <button type="button" onClick={() => void pick()}
          className="shrink-0 rounded-lg border border-zinc-200 px-3 py-1.5 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800">{t("settings.chooseFolder")}</button>
        {val ? (
          <button type="button" onClick={() => setSetting(skey, "")}
            className="shrink-0 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-[13px] text-zinc-500 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800">{t("settings.clear")}</button>
        ) : null}
      </div>
    </div>
  );
}

export default function WorkspaceSection() {
  const t = useT();
  const start = useSetting<StartMode>(WKEYS.startMode, WORKSPACE_DEFAULTS.startMode); // #1509
  const cleanup = useSetting<MergedCleanup>(WKEYS.mergedCleanup, WORKSPACE_DEFAULTS.mergedCleanup); // #1343
  return (
    <section id="set-workspace" className="scroll-mt-4 space-y-4 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      <SettingRow name="settings.startMode" title={t("settings.startMode")} desc={t("settings.startModeDesc")}>
        <Segmented options={["last", "repo", "bots"] as const} value={start} label={t("settings.startMode")} render={(o) => t(o === "last" ? "settings.startMode.last" : o === "repo" ? "bots.modeRepo" : "bots.modeBots")} onChange={(o) => setSetting(WKEYS.startMode, o)} />
      </SettingRow>
      <FolderRow name="settings.defaultFolder" skey={WKEYS.defaultFolder} none={t("settings.defaultFolderNone")} />
      <FolderRow name="settings.worktreeRoot" skey={WKEYS.worktreeRoot} none="~/mustard/workspaces" />
      <SettingRow name="settings.mergedCleanup" title={t("settings.mergedCleanup")} desc={t("settings.mergedCleanupDesc")}>
        <Segmented options={["off", "ask", "auto"] as const} value={cleanup} label={t("settings.mergedCleanup")} render={(o) => t(`settings.mergedCleanup.${o}`)} onChange={(v) => setSetting(WKEYS.mergedCleanup, v)} />
      </SettingRow>
    </section>
  );
}
