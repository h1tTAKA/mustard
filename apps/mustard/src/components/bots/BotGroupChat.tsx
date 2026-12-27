"use client";
// 봇 홈 그룹 방 가운데(#1432 H13) — 글 목록(주인 오른쪽, 봇 왼쪽) + 답하는 중 + 입력. 답은 봇마다 따로 된 요청 대화에서 돌고 끝나면 여기 붙음.
// 보이는 동안 몇 초마다 다시 읽음(답하는 중이면 3초, 아니면 10초). Enter 보내기, Shift+Enter 줄바꿈(한글 조합 중엔 안 보냄).
import { useCallback, useEffect, useRef, useState } from "react";
import { IconSend } from "@tabler/icons-react";
import { Markdown, useT, useToast } from "@mustard/core";
import BotAvatar from "./BotAvatar";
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
  if (!g) return <Pending error={error} text={t("bots.chat.failed")} onRetry={load} className="mx-auto w-full max-w-xl px-6 py-10" />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-zinc-200 px-4 dark:border-zinc-800">
        <span className="min-w-0 truncate text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">{g.name}</span>
        <span className="min-w-0 truncate text-[12px] text-zinc-400 dark:text-zinc-500">{g.bots.map(nameOf).join(", ")}</span>
      </div>
      <div className="nunopi-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto flex max-w-3xl flex-col gap-3">
          {!g.msgs.length && <p className="py-10 text-center text-[13px] text-zinc-400 dark:text-zinc-500">{t(g.reply === "all" ? "bots.group.emptyAll" : "bots.group.emptyMention")}</p>}
          {g.msgs.map((m) => m.from === "owner" ? (
            <div key={m.id} className="ml-auto max-w-[80%] whitespace-pre-wrap rounded-2xl bg-mustard-500/15 px-3.5 py-2 text-[13.5px] leading-relaxed text-zinc-800 [overflow-wrap:anywhere] dark:text-zinc-100">{m.text}</div>
          ) : (
            <div key={m.id} className="flex max-w-[90%] items-start gap-2.5">
              <BotAvatar name={nameOf(m.from)} color={bots.find((b) => b.id === m.from)?.color ?? "#d4d4d8"} size={26} />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-semibold text-zinc-600 dark:text-zinc-300">{nameOf(m.from)}</div>
                <div className={`text-[13.5px] leading-relaxed [overflow-wrap:anywhere] ${m.tone === "warn" ? "text-amber-700 dark:text-amber-300" : "text-zinc-800 dark:text-zinc-100"}`}>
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
      <div className="shrink-0 border-t border-zinc-200 p-3 dark:border-zinc-800">
        <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} placeholder={t("bots.group.placeholder")} aria-label={t("bots.group.placeholder")}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
            className="max-h-40 min-h-[22px] flex-1 resize-none bg-transparent text-[13.5px] text-zinc-800 outline-none placeholder:text-zinc-400 [field-sizing:content] dark:text-zinc-100" />
          <button type="button" onClick={() => void send()} disabled={!text.trim() || sending} aria-label={t("bots.group.send")} title={t("bots.group.send")}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-mustard-500 text-brown-900 transition hover:bg-mustard-400 disabled:opacity-40">
            <IconSend size={15} stroke={2} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
