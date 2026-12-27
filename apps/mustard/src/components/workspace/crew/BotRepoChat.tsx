"use client";
// 레포 패널의 봇 1:1(#1420 H8) — 봇 홈 Home Chat과 같은 봇(정체성·기억 그대로), 일하는 폴더만 이 레포.
// 대화는 봇 폴더에 저장(origin repo) → 봇 홈 [대화] 탭에 "레포 대화"로 보임. 이 레포의 열린 레포 대화를 다시 쓰고, 없으면 새로(서버가 찾음).
// /new = 이 레포 대화를 기록으로 보내고 새로 시작.
import { Skeleton, within } from "@/components/bots/botRead";
import { useCallback, useEffect, useState } from "react";
import { IconChevronLeft } from "@tabler/icons-react";
import { getSetting, useT, CHATKEYS, CHAT_DEFAULTS } from "@mustard/core";
import ChatSession from "@/components/workspace/ChatSession";
import { PROVIDERS, post, type AppCommand, type Meta } from "@/components/workspace/ChatComposer";
import { botName, type Bot } from "@/components/bots/useBots";
import BotWorkers from "./BotWorkers";

const norm = (p: string) => p.replace(/\/+$/, "");
// 이 봇·이 레포의 열린 레포 대화 또는 새로 — 서버가 실경로로 찾고 없으면 만듦(두 번 불러도 하나, 리뷰). fresh면 새로.
// 같은 순간 겹친 부름은 한 요청을 같이 기다림(StrictMode 두 번 실행·빠른 왕복)
const opening = new Map<string, Promise<Meta | null>>();
function openRepoChat(bot: Bot, repo: string, fresh: boolean): Promise<Meta | null> {
  const key = `${bot.id}\0${norm(repo)}\0${fresh}`;
  let p = opening.get(key);
  if (!p) {
    const body = { root: bot.home, provider: bot.provider, ...(bot.model ? { model: bot.model } : {}), mode: getSetting(CHATKEYS.newChatMode, CHAT_DEFAULTS.newChatMode) };
    p = within(fresh ? post("/api/chat/sessions", { ...body, op: "create", origin: "repo", cwd: repo }) : post("/api/chat/sessions", { ...body, op: "repo-open", cwd: repo }))
      .then((c) => (c?.ok ? (c.chat as Meta) : null), () => null).finally(() => opening.delete(key));
    opening.set(key, p);
  }
  return p;
}

export default function BotRepoChat({ bot, repo, onBack }: { bot: Bot; repo: string; onBack: () => void }) {
  const t = useT();
  const [chat, setChat] = useState<Meta | null>(null);
  const [failed, setFailed] = useState(false);
  const open = useCallback((fresh: boolean) => {
    setFailed(false);
    return openRepoChat(bot, repo, fresh).then((m) => { if (m) setChat(m); else setFailed(true); return m; });
  }, [bot, repo]);
  useEffect(() => {
    let alive = true;
    void openRepoChat(bot, repo, false).then((m) => { if (!alive) return; if (m) setChat(m); else setFailed(true); });
    return () => { alive = false; };
  }, [bot.home, repo]); // eslint-disable-line react-hooks/exhaustive-deps -- 봇·레포가 바뀔 때만
  const appCommand = (c: AppCommand) => {
    if (c !== "new" || !chat) return;
    const old = chat;
    setChat(null);
    void open(true).then((m) => { if (m) void post("/api/chat/sessions", { root: bot.home, op: "close", id: old.id }); else setChat(old); });
  };
  const name = botName(t, bot), repoName = norm(repo).split("/").pop() || repo;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-zinc-200 px-2 dark:border-zinc-800">
        <button type="button" onClick={onBack} aria-label={t("bots.repoChat.back")} title={t("bots.repoChat.back")}
          className="inline-flex shrink-0 items-center rounded-md p-0.5 text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200">
          <IconChevronLeft size={15} stroke={2} aria-hidden />
        </button>
        <span className="min-w-0 truncate text-[12.5px] font-medium text-zinc-800 dark:text-zinc-100">{name}</span>
        <span className="min-w-0 shrink truncate text-[11.5px] text-zinc-400 dark:text-zinc-500">· {repoName}</span>
      </div>
      <BotWorkers repo={repo} botId={bot.id} />
      {failed && !chat ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <p className="text-[12.5px] text-zinc-500 dark:text-zinc-400">{t("bots.chat.failed")}</p>
          <button type="button" onClick={() => void open(false)} className="rounded-lg px-2.5 py-1 text-[12.5px] font-medium text-mustard-700 hover:bg-mustard-500/10 dark:text-mustard-300">{t("bots.retry")}</button>
        </div>
      ) : chat ? (
        <div className="relative min-h-0 flex-1">
          <ChatSession key={chat.id} root={bot.home} meta={chat} providers={PROVIDERS} onMeta={(m) => setChat((c) => (c && c.id === chat.id ? { ...c, ...m } : c))} onAppCommand={appCommand}
            emptyText={{ title: t("bots.chat.emptyTitle", { name }), sub: t("bots.repoChat.emptySub", { repo: repoName }) }} />
        </div>
      ) : <Skeleton rows={5} className="px-4 py-6" />}
    </div>
  );
}
