"use client";
// 할 일 상세(#1404 H5 → #1490) — 제목·상태·완료 조건 + 활동 시간순(아래가 최신)·댓글. 위에서 이전/다음 티켓으로 넘김.
// 글은 마크다운으로 그림(봇이 목록·코드를 섞어 씀). 주인 댓글은 봇 대화로도 감(서버).
import { useEffect, useRef, useState } from "react";
import { IconArrowUp, IconCheck, IconChevronDown, IconChevronLeft, IconChevronUp, IconDots } from "@tabler/icons-react";
import { Markdown, useT } from "@mustard/core";
import type { BotItem } from "@/lib/crew/crewBotItems";
import BotMenu, { type MenuAt } from "./BotMenu";
import { isClosed, ITEM_STATUS_LIST } from "./itemGroups";
import { Dot, itemMenu, when, type Post } from "./itemUi";

const BTN = "flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-30 disabled:hover:bg-transparent dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";

export default function BotItemDetail({ item, now, draft, onDraft, botName, prev, next, onGo, onBack, post }: { item: BotItem; now: number; draft: string; onDraft: (v: string) => void; botName: string; prev?: number; next?: number; onGo: (n: number) => void; onBack: () => void; post: Post }) {
  const t = useT();
  const [sending, setSending] = useState(false);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const busy = useRef(false); // 다시 그리기 전에 Enter를 두 번 눌러도 한 번만 보냄(state는 그 사이 옛 값, 리뷰)
  const endRef = useRef<HTMLDivElement>(null);
  const lastAt = item.activity.at(-1)?.at;
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [item.n, lastAt]); // 새 활동이 오면 맨 아래(최신)로 — 개수는 500개에서 멈춰 마지막 시각으로 봄
  const send = async () => {
    const text = draft.trim();
    if (!text || busy.current) return;
    busy.current = true; setSending(true);
    if (await post({ op: "comment", n: item.n, text })) onDraft("");
    busy.current = false; setSending(false);
  };
  const setStatus = (status: string) => { if (status !== item.status) void post({ op: "set", n: item.n, status }); };
  const snoozing = !isClosed(item) && (item.snoozedUntil ?? 0) > now;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-2 border-b border-zinc-200 px-3 py-2.5 dark:border-zinc-800">
        <div className="flex items-center gap-0.5">
          <button type="button" onClick={onBack}
            className="inline-flex items-center gap-0.5 rounded-md py-0.5 pr-1.5 text-[11.5px] text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200">
            <IconChevronLeft size={14} stroke={2} aria-hidden /> {t("bots.tab.items")}
          </button>
          <span className="flex-1" />
          <button type="button" className={BTN} disabled={prev === undefined} onClick={() => prev !== undefined && onGo(prev)} title={t("bots.items.prev")} aria-label={t("bots.items.prev")}><IconChevronUp size={14} stroke={2} aria-hidden /></button>
          <button type="button" className={BTN} disabled={next === undefined} onClick={() => next !== undefined && onGo(next)} title={t("bots.items.next")} aria-label={t("bots.items.next")}><IconChevronDown size={14} stroke={2} aria-hidden /></button>
          {!isClosed(item) && <button type="button" className={BTN} onClick={() => setStatus("done")} title={t("bots.items.markDone")} aria-label={t("bots.items.markDone")}><IconCheck size={14} stroke={2} aria-hidden /></button>}
          <button type="button" className={BTN} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right - 200, y: r.bottom + 4 }); }} title={t("bots.items.more")} aria-label={t("bots.items.more")} aria-haspopup="menu"><IconDots size={14} stroke={2} aria-hidden /></button>
        </div>
        <h3 className="text-[13.5px] font-semibold leading-snug text-zinc-900 [overflow-wrap:anywhere] dark:text-zinc-50">
          <span className="mr-1.5 font-mono text-[12px] font-normal text-zinc-400 dark:text-zinc-500">#{item.n}</span>{item.title}
        </h3>
        <div className="flex items-center gap-2">
          <Dot s={item.status} />
          <select value={item.status} onChange={(e) => setStatus(e.target.value)} aria-label={t("bots.items.statusLabel")}
            className="h-7 w-32 shrink-0 rounded-md border border-zinc-200 bg-white px-1.5 text-[12px] text-zinc-700 outline-none focus:border-mustard-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200">
            {ITEM_STATUS_LIST.map((s) => <option key={s} value={s}>{t(`bots.items.status.${s}`)}</option>)}
          </select>
          <span className="min-w-0 truncate text-[11px] text-zinc-400 dark:text-zinc-500">{snoozing ? t("bots.items.snoozedUntil", { when: when(item.snoozedUntil!) }) : when(item.updatedAt)}</span>
        </div>
        {item.doneMeans && (
          <div className="text-[11.5px] leading-relaxed text-zinc-500 [overflow-wrap:anywhere] dark:text-zinc-400">
            <span className="font-medium">{t("bots.items.doneMeans")}</span><Markdown>{item.doneMeans}</Markdown>
          </div>
        )}
      </div>
      <ol className="nunopi-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
        {item.activity.map((a, i) => (
          <li key={i} className={`flex flex-col gap-0.5 border-l-2 pl-2.5 ${a.by === "owner" ? "border-mustard-400/70" : "border-zinc-200 dark:border-zinc-700"}`}>
            <div className="flex items-baseline gap-1.5 text-[11px] text-zinc-400 dark:text-zinc-500">
              <span className="min-w-0 truncate font-medium text-zinc-500 dark:text-zinc-400">{a.by === "owner" ? t("bots.items.me") : botName}</span>
              <span className="shrink-0">{when(a.at)}</span>
            </div>
            {a.kind === "created" && <p className="text-[12px] text-zinc-500 dark:text-zinc-400">{t("bots.items.created")}</p>}
            {a.kind === "status" && a.status && <p className="text-[12px] text-zinc-500 dark:text-zinc-400">{t("bots.items.statusTo", { status: t(`bots.items.status.${a.status}`) })}</p>}
            {a.kind === "edit" && (
              <p className="text-[12px] text-zinc-500 [overflow-wrap:anywhere] dark:text-zinc-400">
                {a.title !== undefined && t("bots.items.editTitle", { title: a.title })}
                {a.title !== undefined && a.doneMeans !== undefined && " · "}
                {a.doneMeans !== undefined && (a.doneMeans ? t("bots.items.editDone", { done: a.doneMeans }) : t("bots.items.editDoneCleared"))}
              </p>
            )}
            {a.text && <div className="text-[12.5px] leading-relaxed text-zinc-700 [overflow-wrap:anywhere] dark:text-zinc-200">{a.by === "owner" ? <p className="whitespace-pre-wrap">{a.text}</p> : <Markdown>{a.text}</Markdown>}</div>}
          </li>
        ))}
        <div ref={endRef} />
      </ol>
      <div className="flex items-end gap-1.5 border-t border-zinc-200 p-2 dark:border-zinc-800">
        <textarea value={draft} onChange={(e) => onDraft(e.target.value)} rows={2} placeholder={t("bots.items.commentPh")} aria-label={t("bots.items.commentPh")}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} // 한글 조합 중 Enter는 글자 확정
          className="min-w-0 flex-1 resize-none rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[12.5px] text-zinc-800 outline-none placeholder:text-zinc-400 focus:border-mustard-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100" />
        <button type="button" onClick={() => void send()} disabled={!draft.trim() || sending} title={t("bots.items.send")} aria-label={t("bots.items.send")}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-mustard-500 text-brown-900 transition hover:bg-mustard-400 disabled:opacity-40">
          <IconArrowUp size={15} stroke={2.4} aria-hidden />
        </button>
      </div>
      {menu && <BotMenu at={menu} label={`#${item.n}`} items={itemMenu(t, item, post)} onClose={() => setMenu(null)} />}
    </div>
  );
}
