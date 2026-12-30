"use client";
// 설정 > 봇(#1507) — 봇을 고르면 그 봇의 설정·기억 정리·둘러보기·연결. 칸은 봇 화면 정보 탭과 같은 부품.
import { useEffect, useState } from "react";
import { useT } from "@mustard/core";
import { PROVIDER_LABEL } from "@/components/workspace/crew/crewUi";
import BotAvatar from "@/components/bots/BotAvatar";
import BotConnections from "@/components/bots/BotConnections";
import BotDialog from "@/components/bots/BotDialog";
import BotLook from "@/components/bots/BotLook";
import BotTidy from "@/components/bots/BotTidy";
import { BOTS_CHANGED, Pending } from "@/components/bots/botRead";
import { botDesc, botName, useBots } from "@/components/bots/useBots";

const CARD = "rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800";
export default function BotSettings() {
  const t = useT();
  const { bots, error, reload, op } = useBots(true);
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => () => { window.dispatchEvent(new Event(BOTS_CHANGED)); }, []); // 나갈 때 뒤의 봇 화면을 새로
  if (!bots) return <div className={CARD}><Pending error={error} text={t("bots.loadFailed")} onRetry={reload} rows={3} className="py-1" /></div>;
  const bot = bots.find((b) => b.id === picked) ?? bots[0];
  if (!bot) return <p className={`${CARD} text-sm text-zinc-500 dark:text-zinc-400`}>{t("settings.botsEmpty")}</p>;
  const line = (title: string, body: React.ReactNode) => (
    <div className="space-y-1.5"><h3 className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{title}</h3>{body}</div>
  );
  return (
    <section id="set-bots" className="space-y-4">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("settings.botsSection")}>
        {bots.map((b) => (
          <button key={b.id} type="button" role="radio" aria-checked={b.id === bot.id} onClick={() => setPicked(b.id)}
            className={`inline-flex max-w-full items-center gap-2 rounded-xl border py-1.5 pl-2 pr-3 text-[13px] font-medium transition ${b.id === bot.id ? "border-zinc-300 bg-zinc-100 text-zinc-900 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-50" : "border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800"}`}>
            <BotAvatar name={botName(t, b)} color={b.color} size={20} /><span className="min-w-0 truncate">{botName(t, b)}</span>
          </button>
        ))}
      </div>
      <div className={`${CARD} flex flex-wrap items-center justify-between gap-3`}>
        <span className="min-w-0 flex-1 basis-52">
          <span className="line-clamp-2 text-sm text-zinc-700 dark:text-zinc-300">{botDesc(t, bot)}</span>
          <span className="block truncate text-xs text-zinc-400 dark:text-zinc-500" title={bot.repo || undefined}>{PROVIDER_LABEL[bot.provider] ?? bot.provider}{bot.model ? ` · ${bot.model}` : ""} · {t("bots.repo.label")}: {bot.repo?.split("/").pop() || t("bots.repo.none")}</span>
        </span>
        <button type="button" onClick={() => setEditing(true)} className="shrink-0 rounded-lg border border-zinc-200 px-3 py-1.5 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800">{t("bots.settings.title")}</button>
      </div>
      <div key={bot.id} className={`${CARD} space-y-5`}>
        {line(t("bots.tidy.title"), <BotTidy botId={bot.id} />)}
        {line(t("bots.look.title"), <BotLook botId={bot.id} />)}
        {line(t("bots.conn.title"), <BotConnections provider={PROVIDER_LABEL[bot.provider] ?? bot.provider} botId={bot.id} />)}
      </div>
      {editing && <BotDialog key={bot.id} bot={bot} nameHint={botName(t, bot)} onClose={() => setEditing(false)} submit={async (f) => { const r = await op({ op: "update", id: bot.id, ...f }); return typeof r === "object" ? "ok" : r; }} />}
    </section>
  );
}
