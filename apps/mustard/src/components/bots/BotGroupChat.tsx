"use client";
// 봇 홈 그룹 방 가운데(#1432 H13) — 글 목록(주인 오른쪽, 봇 왼쪽) + 답하는 중 + 입력. 답은 봇마다 따로 된 요청 대화에서 돌고 끝나면 여기 붙음.
// 보이는 동안 몇 초마다 다시 읽음(답하는 중이면 3초, 아니면 10초). 보내기 키는 채팅 설정을 따름(한글 조합 중엔 안 보냄). `@`를 치면 멤버 고르기.
import { useCallback, useEffect, useRef, useState } from "react";
import { IconArrowUp } from "@tabler/icons-react";
import { CHATKEYS, CHAT_DEFAULTS, Markdown, useSetting, useT, useToast } from "@mustard/core";
import BotAvatar, { BotStack } from "./BotAvatar";
import { insertMention, mentionAt } from "./groupMention";
import { botName, type Bot } from "./useBots";

import { Pending, readJson } from "./botRead";
export type GroupMsg = { id: string; from: string; text: string; at: number; tone?: "warn" };
export type Group = { id: string; name: string; bots: string[]; reply: "mention" | "all"; msgs: GroupMsg[] };
const post = (body: Record<string, unknown>) => fetch("/api/crew/bots/groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

export default function BotGroupChat({ groupId, bots }: { groupId: string; bots: Bot[] }) {
  const t = useT();
  const toast = useToast();
  const [g, setG] = useState<Group | null>(null);
  const [answering, setAnswering] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0), [hi, setHi] = useState(0), [shut, setShut] = useState(false); // `@` 고르기 — 커서·고른 줄·Esc로 닫음
  const taRef = useRef<HTMLTextAreaElement>(null);
  const spell = useSetting<boolean>(CHATKEYS.spellcheck, CHAT_DEFAULTS.spellcheck);
  const sendKey = useSetting<"enter" | "mod">(CHATKEYS.sendKey, CHAT_DEFAULTS.sendKey);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const seq = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const load = useCallback(() => {
    const n = ++seq.current;
    readJson(`/api/crew/bots/groups?id=${encodeURIComponent(groupId)}`).then((j) => {
      if (n !== seq.current) return; // 늦게 온 옛 응답은 버림
      setG(j.group); setAnswering(j.answering ?? []); setError(false);
    }).catch(() => { if (n === seq.current) setError(true); });
  }, [groupId]);
  useEffect(() => {
    load();
    const id = setInterval(() => { if (document.visibilityState === "visible") load(); }, answering.length ? 3000 : 10_000);
    return () => clearInterval(id);
  }, [load, answering.length]);
  const count = g?.msgs.length ?? 0;
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [count, answering.length]);
  const nameOf = (id: string) => { const b = bots.find((x) => x.id === id); return b ? botName(t, b) : id; };
  const send = async () => {
    const v = text.trim();
    if (!v || sending) return;
    setSending(true);
    try {
      const j = await post({ op: "post", id: groupId, text: v });
      if (!j?.ok) throw new Error(j?.error);
      setText("");
      if (j.noTarget) toast(t("bots.group.noTarget"), "error");
      if (j.busy?.length) toast(t("bots.group.busy", { names: j.busy.map(nameOf).join(", ") }), "error");
      if (j.failed?.length) toast(t("bots.group.failed", { names: j.failed.map(nameOf).join(", ") }), "error");
      load();
    } catch { toast(t("bots.group.sendFailed"), "error"); }
    finally { setSending(false); }
  };
  const members = (g?.bots ?? []).flatMap((id) => { const b = bots.find((x) => x.id === id); return b ? [{ id, name: botName(t, b), color: b.color }] : []; });
  const menu = shut ? null : mentionAt(text, caret, members);
  const choose = (name: string) => {
    if (!menu) return;
    const v = insertMention(text, menu.from, caret, name);
    setText(v.text); setCaret(v.caret);
    requestAnimationFrame(() => { taRef.current?.focus(); taRef.current?.setSelectionRange(v.caret, v.caret); });
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const mod = e.metaKey || e.ctrlKey;
    if (menu && !mod) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setHi((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + menu.list.length) % menu.list.length); return; }
      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") { e.preventDefault(); choose(menu.list[Math.min(hi, menu.list.length - 1)].name); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setShut(true); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && (sendKey === "enter" || mod)) { e.preventDefault(); void send(); }
  };
  if (!g) return <Pending error={error} text={t("bots.chat.failed")} onRetry={load} className="mx-auto w-full max-w-xl px-6 py-10" />;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white dark:bg-[var(--s-pane)]">
      <div className="nunopi-scroll min-h-0 flex-1 overflow-y-auto py-5">
        <div className={`mx-auto flex w-full max-w-[var(--chat-width,46rem)] flex-col gap-4 px-3 sm:px-4 ${g.msgs.length ? "" : "h-full"}`}>
          {!g.msgs.length && (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <BotStack bots={members} size={44} />
              <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">{g.name}</p>
              <p className="max-w-sm text-balance text-xs text-zinc-500 dark:text-zinc-400">{t(g.reply === "all" ? "bots.group.emptyAll" : "bots.group.emptyMention")}</p>
            </div>
          )}
          {g.msgs.map((m) => m.from === "owner" ? (
            <div key={m.id} className="ml-auto max-w-[80%] whitespace-pre-wrap rounded-2xl bg-mustard-500/15 px-3.5 py-2 chat-text text-[13.5px] text-zinc-800 [overflow-wrap:anywhere] dark:text-zinc-100">{m.text}</div>
          ) : (
            <div key={m.id} className="flex max-w-[90%] items-start gap-2.5">
              <BotAvatar name={nameOf(m.from)} color={bots.find((b) => b.id === m.from)?.color ?? "#d4d4d8"} size={26} />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-semibold text-zinc-600 dark:text-zinc-300">{nameOf(m.from)}</div>
                <div className={`chat-text text-[13.5px] [overflow-wrap:anywhere] ${m.tone === "warn" ? "text-amber-700 dark:text-amber-300" : "text-zinc-800 dark:text-zinc-100"}`}>
                  {m.tone === "warn" ? t("bots.group.replyFailed", { why: m.text }) : <Markdown>{m.text}</Markdown>}
                </div>
              </div>
            </div>
          ))}
          {answering.length > 0 && (
            <div className="flex items-center gap-1.5 text-[12px] text-zinc-400 dark:text-zinc-500">
              <span className="size-1.5 animate-pulse rounded-full bg-mustard-500" aria-hidden />
              {t("bots.group.answering", { names: answering.map(nameOf).join(", ") })}
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>
      <div className="mx-auto w-full max-w-[var(--chat-width,46rem)] shrink-0 px-3 pb-3 sm:px-4">
        <div className="relative flex items-end gap-2 rounded-2xl border border-zinc-200 bg-white p-1.5 pl-3.5 shadow-sm transition focus-within:border-mustard-400/70 focus-within:ring-4 focus-within:ring-mustard-400/10 dark:border-zinc-700/80 dark:bg-zinc-900/60 dark:focus-within:border-mustard-400/50">
          {menu && (
            <ul id="bot-mention" role="listbox" aria-label={t("bots.group.members")} className="nunopi-scroll absolute inset-x-0 bottom-full z-10 mb-1.5 max-h-56 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
              {menu.list.map((b, i) => (
                <li key={b.id} id={`bot-mention-${i}`} role="option" aria-selected={i === hi} onMouseDown={(e) => { e.preventDefault(); choose(b.name); }} onMouseEnter={() => setHi(i)}
                  className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] text-zinc-700 dark:text-zinc-200 ${i === hi ? "bg-zinc-100 dark:bg-zinc-800" : ""}`}>
                  <BotAvatar name={b.name} color={b.color} size={20} /><span className="min-w-0 truncate">{b.name}</span>
                </li>
              ))}
            </ul>
          )}
          <textarea ref={taRef} spellCheck={spell} value={text} onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setHi(0); setShut(false); }} onSelect={(e) => setCaret(e.currentTarget.selectionStart)} onBlur={() => setShut(true)}
            rows={1} placeholder={t("bots.group.placeholder")} aria-label={t("bots.group.placeholder")} aria-controls={menu ? "bot-mention" : undefined} aria-activedescendant={menu ? `bot-mention-${hi}` : undefined} onKeyDown={onKey}
            className="my-1.5 max-h-40 min-h-[22px] flex-1 resize-none bg-transparent [zoom:var(--chat-zoom,1)] text-sm leading-[1.6] text-zinc-800 outline-none placeholder:text-zinc-400 [field-sizing:content] dark:text-zinc-100" />
          <button type="button" onClick={() => void send()} disabled={!text.trim() || sending} aria-label={t("bots.group.send")} title={t("bots.group.send")}
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-mustard-500 text-white transition hover:bg-mustard-600 active:opacity-70 disabled:bg-black/[.08] disabled:text-zinc-400 dark:disabled:bg-white/[.1] dark:disabled:text-zinc-500">
            <IconArrowUp size={16} stroke={2.5} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
