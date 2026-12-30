"use client";
// 설정 > 알림(#928)
import { useSetting, setSetting, notifSound, NKEYS, NOTIF_DEFAULTS, useT, useToast } from "@mustard/core";
import Changed from "./Changed";
import { Switch } from "./settingsControls";
import NotifySoundRow from "./NotifySoundRow";

export const canDockBadge = () => typeof window !== "undefined" && !!(window as unknown as { nunopiDesktop?: { setDockBadge?: unknown } }).nunopiDesktop?.setDockBadge; // #1345

export default function NotificationsSection() {
  const t = useT();
  const toast = useToast();
  const nAgentDone = useSetting<boolean>(NKEYS.agentDone, NOTIF_DEFAULTS.agentDone);
  const nAgentAskRaw = useSetting<unknown>(NKEYS.agentAsk, undefined); // #1217 정한 적 없으면 완료 스위치를 따름
  const nAgentAsk = typeof nAgentAskRaw === "boolean" ? nAgentAskRaw : nAgentDone;
  const nSuppress = useSetting<boolean>(NKEYS.suppressWhileWatching, NOTIF_DEFAULTS.suppressWhileWatching);
  const nMaster = useSetting<boolean>(NKEYS.master, NOTIF_DEFAULTS.master);   // #939
  const nBadge = useSetting<boolean>(NKEYS.dockBadge, NOTIF_DEFAULTS.dockBadge); // #1345
  // 테스트 알림(#928) — 결과를 토스트로 피드백(OS가 조용히 드롭해도 전송 여부/사유 확인).
  const sendTestNotif = async () => {
    const nd = typeof window !== "undefined" ? window.nunopiDesktop : undefined;
    if (!nd?.notify) { toast(t("settings.notifTestNoDesktop"), "error"); return; }
    try {
      const { sound, volume } = notifSound(); // #1217 고른 소리로 시험
      const r = await nd.notify({ title: t("settings.notifTestTitle"), body: t("settings.notifTestBody"), suppressWhileFocused: false, silent: sound === "none", sound, volume });
      if (r?.ok) toast(t("settings.notifTestSent"), "success");
      else toast(t("settings.notifTestFailed") + (r?.reason ? ` (${r.reason})` : ""), "error");
    } catch { toast(t("settings.notifTestFailed"), "error"); }
  };
  return (
    <section id="set-notifications" className="scroll-mt-4 space-y-4 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      {([
        { key: NKEYS.master, on: nMaster, label: t("settings.notifMaster"), desc: t("settings.notifMasterDesc") },
        { key: NKEYS.agentDone, on: nAgentDone, label: t("settings.notifAgentDone"), desc: t("settings.notifAgentDoneDesc") },
        { key: NKEYS.agentAsk, on: nAgentAsk, label: t("settings.notifAgentAsk"), desc: t("settings.notifAgentAskDesc") },
        { key: NKEYS.suppressWhileWatching, on: nSuppress, label: t("settings.notifSuppress"), desc: t("settings.notifSuppressDesc") },
        ...(canDockBadge() ? [{ key: NKEYS.dockBadge, on: nBadge, label: t("settings.dockBadge"), desc: t("settings.dockBadgeDesc") }] : []),
      ]).map((row) => (
        <div key={row.key} className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{row.label}<Changed name={row.key} /></span>
            <p className="text-xs text-zinc-400 dark:text-zinc-500">{row.desc}</p>
          </div>
          <Switch on={row.on} label={row.label} onChange={() => setSetting(row.key, !row.on)} />
        </div>
      ))}
      <NotifySoundRow />{/* #1217 소리 고르기·크기(옛 무음 스위치 대신) */}
      <button type="button" onClick={() => void sendTestNotif()}
        className="rounded-lg border border-zinc-200 px-3 py-1.5 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800">
        {t("settings.notifTest")}
      </button>
    </section>
  );
}
