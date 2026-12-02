"use client";
// 레포 패널의 봇 1:1(#1420 H8) — 봇 홈 Home Chat과 같은 봇(정체성·기억 그대로), 일하는 폴더만 이 레포.
// 대화는 봇 폴더에 저장(origin repo) → 봇 홈 [대화] 탭에 "레포 대화"로 보임. 이 레포의 열린 레포 대화를 다시 쓰고, 없으면 새로.
// /new = 이 레포 대화를 기록으로 보내고 새로 시작.
import { useCallback, useEffect, useState } from "react";
import { IconChevronLeft } from "@tabler/icons-react";
import { getSetting, useT, CHATKEYS, CHAT_DEFAULTS } from "@mustard/core";
import ChatSession from "@/components/workspace/ChatSession";
import { PROVIDERS, post, type AppCommand, type Meta } from "@/components/workspace/ChatComposer";
import { botName, type Bot } from "@/components/bots/useBots";

const norm = (p: string) => p.replace(/\/+$/, "");
const KEY = (bot: string, repo: string) => `mustard:bot-repo-chat:${bot}:${norm(repo)}`;
const remember = (bot: string, repo: string, id: string | null) => { try { if (id) localStorage.setItem(KEY(bot, repo), id); else localStorage.removeItem(KEY(bot, repo)); } catch { /* 기기 편의 값 */ } };

// 이 봇·이 레포의 열린 레포 대화(기억한 id → 같은 cwd) — 없거나 fresh면 새로
async function openRepoChat(bot: Bot, repo: string, fresh: boolean): Promise<Meta | null> {
  if (!fresh) {
    const r = await fetch(`/api/chat/sessions?root=${encodeURIComponent(bot.home)}`).then((x) => x.json()).catch(() => null);
    if (!r?.ok) return null;
    const mine = (r.chats as (Meta & { origin?: string; cwd?: string })[]).filter((c) => c.origin === "repo");
    let saved: string | null = null;
    try { saved = localStorage.getItem(KEY(bot.id, repo)); } catch { /* 없음 */ }
    const hit = mine.find((c) => c.id === saved) ?? mine.filter((c) => c.cwd && norm(c.cwd) === norm(repo)).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (hit) return hit;
  }
  const c = await post("/api/chat/sessions", { root: bot.home, op: "create", origin: "repo", cwd: repo, provider: bot.provider, ...(bot.model ? { model: bot.model } : {}), mode: getSetting(CHATKEYS.newChatMode, CHAT_DEFAULTS.newChatMode) });
  return c?.ok ? (c.chat as Meta) : null;
}

export default function BotRepoChat({ bot, repo, onBack }: { bot: Bot; repo: string; onBack: () => void }) {
  const t = useT();
  const [chat, setChat] = useState<Meta | null>(null);
  const [failed, setFailed] = useState(false);
  const open = useCallback((fresh: boolean) => {
    setFailed(false);
    return openRepoChat(bot, repo, fresh).then((m) => { if (m) { remember(bot.id, repo, m.id); setChat(m); } else setFailed(true); return m; });
  }, [bot, repo]);
  useEffect(() => {
    let alive = true;
    void openRepoChat(bot, repo, false).then((m) => { if (!alive) return; if (m) { remember(bot.id, repo, m.id); setChat(m); } else setFailed(true); });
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
      ) : <div className="flex-1" />}
    </div>
  );
}
