"use client";
// 봇 Home Chat(#1401) — 봇 홈 가운데 칸. 채팅 모드의 대화 화면(ChatSession)을 그대로, 대화 폴더(root) = 봇 폴더.
// root가 봇 폴더라 레포 채팅 탭과 안 섞이고, 서버는 시작 때 봇 지시문(정체성·기억·규칙)을 덧붙임.
// Home Chat = 봇 폴더의 열린 대화 중 최근 것. 없으면 봇 설정(실행 AI·모델)으로 하나 만듦. /new = 지금 대화는 기록으로, 새 Home Chat.
// view = 자동화 탭에서 연 실행 대화(#1406) — Home Chat 대신 보여 주고 [← Home Chat]으로 돌아감(Home Chat 상태는 그대로).
import { useCallback, useEffect, useState, useRef } from "react";
import { IconChevronLeft, IconFolder } from "@tabler/icons-react";
import { getSetting, useConfirm, useT, CHATKEYS, CHAT_DEFAULTS } from "@mustard/core";
import ChatSession from "@/components/workspace/ChatSession";
import { PROVIDERS, post, type AppCommand, type Meta } from "@/components/workspace/ChatComposer";
import BotAvatar from "./BotAvatar";
import { botDesc, botName, type Bot } from "./useBots";
import { readJson, ReadFailed, Skeleton, within } from "./botRead";

// 같은 봇 폴더를 동시에 열면(개발 모드 이펙트 두 번·빠른 봇 전환) 대화가 둘 생기지 않게 진행 중인 열기를 같이 씀
const opening = new Map<string, Promise<Meta | null>>();
async function openHome(bot: Bot, fresh: boolean): Promise<Meta | null> {
  const root = bot.home;
  if (!fresh) {
    const r = await readJson(`/api/chat/sessions?root=${encodeURIComponent(root)}`).catch(() => null); // 시간 제한 — 안 끝나는 요청을 opening이 계속 물고 있지 않게(#1486)
    if (!r) return null;
    const open = (r.chats as (Meta & { origin?: string })[]).filter((c) => !c.origin).sort((a, b) => b.updatedAt - a.updatedAt)[0]; // 자동화 실행 대화(#1406)는 Home Chat 아님
    if (open) return open;
  }
  const c = await within(post("/api/chat/sessions", { root, op: "create", provider: bot.provider, ...(bot.model ? { model: bot.model } : {}), mode: getSetting(CHATKEYS.newChatMode, CHAT_DEFAULTS.newChatMode) }));
  return c?.ok ? (c.chat as Meta) : null;
}
const openOnce = (bot: Bot, fresh = false) => {
  if (fresh) return openHome(bot, true); // 새 대화는 같이 쓰지 않음 — 진행 중인 "기존 열기"를 받아 그걸 닫아 버리면 안 됨(리뷰)
  let p = opening.get(bot.home);
  if (!p) { p = openHome(bot, false).finally(() => opening.delete(bot.home)); opening.set(bot.home, p); }
  return p;
};

export default function BotChat({ bot, view, onCloseView, prefill, onPrefillTaken, fresh = 0, onOpenRepo }: { bot: Bot; view: string | null; onCloseView: () => void; prefill?: { text: string; seq: number; send?: boolean }; onPrefillTaken?: () => void; fresh?: number; onOpenRepo?: (path: string) => void }) { // fresh = 늘어날 때마다 새 대화(#1492 [대화] 탭의 +)
  const t = useT();
  const [chat, setChat] = useState<Meta | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback((fresh = false) => {
    setFailed(false);
    return openOnce(bot, fresh).then((m) => { if (m) setChat(m); else setFailed(true); });
  }, [bot]);
  useEffect(() => {
    let alive = true;
    void openOnce(bot).then((m) => { if (!alive) return; if (m) setChat(m); else setFailed(true); });
    return () => { alive = false; };
  }, [bot.home]); // eslint-disable-line react-hooks/exhaustive-deps -- 봇이 바뀔 때만(목록 다시 읽기로 bot 객체가 새로 와도 다시 열지 않음)

  const confirm = useConfirm();
  const appCommand = async (c: AppCommand) => {
    if (c !== "new" || !chat || !chat.count) return; // 아직 빈 대화면 그게 새 대화.
    if (chat.busy && !(await confirm({ title: t("bots.chats.new"), message: t("bots.chats.newBusy"), confirmText: t("bots.chats.new") }))) return; // 옛 대화를 닫으면 답하던 일이 끊김(리뷰) // 기록·터미널은 봇 홈에 없음(대화 기록 탭은 H7)
    const old = chat;
    setChat(null);
    // 새로 만든 뒤 옛 대화를 닫음(보관 = 기록에 남음) — 먼저 닫으면 실패했을 때 빈 화면만 남음
    void openOnce(bot, true).then((m) => { if (m) { setChat(m); void post("/api/chat/sessions", { root: bot.home, op: "close", id: old.id }); } else { setChat(old); setFailed(true); } });
  };

  const freshRef = useRef(fresh), cmdRef = useRef(appCommand);
  useEffect(() => { cmdRef.current = appCommand; });
  useEffect(() => {
    if (freshRef.current === fresh) return; // 처음 그릴 때는 만들지 않음
    freshRef.current = fresh;
    void cmdRef.current("new");
  }, [fresh]);

  if (view) return <RunChat key={view} bot={bot} id={view} onBack={onCloseView} onOpenRepo={onOpenRepo} />;
  if (failed && !chat) return (
    <div className="flex flex-1 items-center justify-center p-8"><ReadFailed text={t("bots.chat.failed")} onRetry={() => void load()} className="max-w-sm" /></div>
  );
  if (!chat) return <Skeleton rows={6} className="mx-auto w-full max-w-xl px-6 py-10" />;
  return (
    <div className="relative min-h-0 flex-1 bg-white dark:bg-[var(--s-pane)]">
      <ChatSession key={chat.id} root={bot.home} meta={chat} providers={PROVIDERS} onMeta={(m) => setChat((c) => (c && c.id === chat.id ? { ...c, ...m } : c))} onAppCommand={(c) => void appCommand(c)} prefill={prefill} onPrefillTaken={onPrefillTaken}
        place={botName(t, bot)} emptyText={{ title: t("bots.chat.emptyTitle", { name: botName(t, bot) }), sub: botDesc(t, bot) || t("bots.chat.emptySub"), icon: <BotAvatar name={botName(t, bot)} color={bot.color} size={52} /> }} />
    </div>
  );
}

// 자동화 실행 대화 보기 — 기록(닫힌 것 포함)에서 찾아 같은 대화 화면으로. 실행 중이면 권한 요청도 여기서 답함.
function RunChat({ bot, id, onBack, onOpenRepo }: { bot: Bot; id: string; onBack: () => void; onOpenRepo?: (path: string) => void }) {
  const t = useT();
  const [meta, setMeta] = useState<(Meta & { repo?: string }) | null | false>(null); // false = 못 찾음
  const [failed, setFailed] = useState(false), [again, setAgain] = useState(0);
  useEffect(() => {
    let alive = true;
    readJson(`/api/chat/sessions?root=${encodeURIComponent(bot.home)}&history=1`)
      .then((r) => { if (alive) setMeta((r.chats as Meta[]).find((c) => c.id === id) ?? false); })
      .catch(() => { if (alive) setFailed(true); }); // 못 읽음 ≠ 없어짐
    return () => { alive = false; };
  }, [bot.home, id, again]);
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white dark:bg-[var(--s-pane)]">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-zinc-200 px-2 dark:border-zinc-800">
        <button type="button" onClick={onBack}
          className="inline-flex shrink-0 items-center gap-0.5 rounded-md py-0.5 pr-1.5 text-[11.5px] text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200">
          <IconChevronLeft size={14} stroke={2} aria-hidden /> {t("bots.auto.backHome")}
        </button>
        {meta && <span className="min-w-0 truncate text-[12px] text-zinc-500 dark:text-zinc-400">{meta.title}</span>}
        {/* #1505 이 대화가 다루는 레포로(넘겨받은 요청·레포 대화) */}
        {meta && meta.repo && onOpenRepo && (
          <button type="button" onClick={() => onOpenRepo(meta.repo!)} title={t("bots.repo.open", { name: meta.repo })}
            className="ml-auto inline-flex min-w-0 max-w-[50%] shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">
            <IconFolder size={13} stroke={1.8} className="shrink-0" aria-hidden /><span className="min-w-0 truncate">{t("bots.repo.continue", { name: meta.repo.split("/").pop() ?? "" })}</span>
          </button>
        )}
      </div>
      {meta === null && (failed ? <ReadFailed text={t("bots.chat.failed")} onRetry={() => { setFailed(false); setAgain((n) => n + 1); }} className="mx-auto max-w-sm p-8" /> : <Skeleton rows={6} className="mx-auto w-full max-w-xl px-6 py-10" />)}
      {meta === false && <p className="p-8 text-center text-[13px] text-zinc-500 dark:text-zinc-400">{t("bots.auto.chatGone")}</p>}
      {meta && (
        <div className="relative min-h-0 flex-1">
          <ChatSession key={meta.id} root={bot.home} meta={meta} providers={PROVIDERS} onMeta={(m) => setMeta((c) => (c ? { ...c, ...m } : c))} onAppCommand={() => {}} />
        </div>
      )}
    </div>
  );
}
