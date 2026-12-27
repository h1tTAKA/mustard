"use client";
// 봇 홈 오른쪽 칸(#1397) — 고른 봇의 설명·실행 AI·권한·봇 폴더·만든 때·알림, 스킬·기억 정리·둘러보기·연결. 이름과 [설정]은 머리줄(BotHead, #1488).
// 삭제 = 직접 만든 봇은 역할까지, 기본 역할 봇은 목록에서만 — 봇 폴더는 휴지통으로(#1399).
import { IconFileExport, IconFolderOpen, IconTrash } from "@tabler/icons-react";
import { useT, useToast } from "@mustard/core";
import { PROVIDER_LABEL } from "@/components/workspace/crew/crewUi";
import { fmtDateTime } from "@/lib/relTime";
import BotTidy from "./BotTidy";
import BotLook from "./BotLook";
import BotConnections from "./BotConnections";
import BotSkills from "./BotSkills";
import { botDesc, type Bot } from "./useBots";

const LINE = "border-t border-zinc-200 dark:border-zinc-800"; // 구역 나눔(#1492)
export default function BotInfo({ bot, onDelete, onExport, muted, onMute }: { bot: Bot; onDelete: () => void; onExport?: () => void; muted?: boolean; onMute?: () => void }) {
  const t = useT();
  const toast = useToast();
  const canOpen = typeof window !== "undefined" && !!window.nunopiDesktop?.openIn;
  const openFolder = () => void window.nunopiDesktop?.openIn?.("finder", bot.home).then((r) => { if (!r?.ok) toast(t("openIn.failed", { app: "Finder" }), "error"); }, () => toast(t("openIn.failed", { app: "Finder" }), "error"));
  const row = (label: string, value: React.ReactNode) => (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[11.5px] font-medium text-zinc-400 dark:text-zinc-500">{label}</dt>
      <dd className="min-w-0 text-[12.5px] text-zinc-700 dark:text-zinc-200">{value}</dd>
    </div>
  );
  return (
    <div className="nunopi-scroll flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-5">
      <p className="text-[12.5px] leading-relaxed text-zinc-600 dark:text-zinc-300">{botDesc(t, bot)}</p>
      <dl className="flex flex-col gap-3">
        {row(t("bots.info.provider"), PROVIDER_LABEL[bot.provider] ?? bot.provider)}
        {row(t("bots.info.access"), t(`crew.access.${bot.access}`))}
        {row(t("bots.info.folder"), (
          <div className="flex items-center gap-1.5">
            <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-zinc-500 dark:text-zinc-400" title={bot.home}>{bot.home.replace(/^\/Users\/[^/]+/, "~")}</code>
            {canOpen && (
              <button type="button" onClick={openFolder} title={t("bots.info.openFolder")} aria-label={t("bots.info.openFolder")}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200">
                <IconFolderOpen size={14} stroke={2} aria-hidden />
              </button>
            )}
          </div>
        ))}
        {onMute && (
          <div className="flex items-center justify-between gap-2">
            <dt className="text-[12.5px] text-zinc-700 dark:text-zinc-200">{t("bots.notify.label")}</dt>
            <dd className="flex"><button type="button" role="switch" aria-checked={!muted} aria-label={t("bots.notify.label")} onClick={onMute}
              className={`relative h-5 w-9 shrink-0 rounded-full transition ${muted ? "bg-zinc-400 dark:bg-zinc-700" : "bg-mustard-600 dark:bg-mustard-400"}`}>
              <span className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-all ${muted ? "left-0.5" : "left-[18px]"}`} aria-hidden />
            </button></dd>
          </div>
        )}
        {row(t("bots.info.createdLabel"), fmtDateTime(new Date(bot.createdAt).toISOString()))}
        <div className={LINE} aria-hidden />{/* 봇이 배우고 스스로 하는 일 */}
        {row(t("bots.skills.title"), <BotSkills key={bot.id} botId={bot.id} />)}
        {row(t("bots.tidy.title"), <BotTidy key={bot.id} botId={bot.id} />)}
        {row(t("bots.look.title"), <BotLook key={bot.id} botId={bot.id} />)}
        <div className={LINE} aria-hidden />
        {row(t("bots.conn.title"), <BotConnections provider={PROVIDER_LABEL[bot.provider] ?? bot.provider} botId={bot.id} />)}
      </dl>
      <div className={LINE} aria-hidden />
      <div className="-ml-2.5 -mt-3 flex flex-wrap gap-1">
      {onExport && ( /* #1422 봇 파일로 내보내기 */
        <button type="button" onClick={onExport}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200">
          <IconFileExport size={14} stroke={2} aria-hidden /> {t("bots.pack.export")}
        </button>
      )}
      <button type="button" onClick={onDelete}
        className="inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-zinc-500 transition hover:bg-rose-500/10 hover:text-rose-600 dark:text-zinc-400 dark:hover:text-rose-400">
        <IconTrash size={14} stroke={2} aria-hidden /> {t("bots.delete")}
      </button>
      </div>
    </div>
  );
}
