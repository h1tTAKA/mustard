"use client";
// 봇 홈 오른쪽 칸 [대화](#1418 H7) — 봇 폴더의 대화 전부: 지금 Home Chat · 지난 대화 · 레포 대화(#1420) · 받은 요청(↪, #1424) · 자동화 실행(⏱) · 둘러보기(🔭).
// 누르면 가운데에서 엶(지금 Home Chat이면 Home Chat으로, 나머지는 자동화 탭의 [대화]와 같은 보기). 새 대화 = 검색 옆 + (#1492) 또는 채팅에서 /new.
// 보이는 동안 몇 초마다 다시 읽음(답하는 중 표시가 바뀜). 좁은 폭(w-72) 기준. 검색 2글자 이상이면 대화 글까지(#1436, 찾은 곳 한 줄).
import { useEffect, useRef, useState } from "react";
import { IconPlus, IconSearch } from "@tabler/icons-react";
import { useT } from "@mustard/core";
import { fmtDateTime } from "@/lib/relTime";
import { Pending, ReadFailed, readJson, useRead } from "./botRead";

type Chat = { id: string; title: string; updatedAt: number; busy: boolean; archived: boolean; count: number; origin?: "automation" | "look" | "repo" | "request" | "slack"; cwd?: string };
const POLL_MS = 5_000, SHOW = 30;
type Group = "now" | "past" | "repo" | "request" | "automation" | "look";
const GROUPS: Group[] = ["now", "past", "repo", "request", "automation", "look"]; // request = 다른 봇·터미널이 보낸 요청 대화(#1424)
const groupOf = (c: Chat): Group => (c.origin === "repo" ? (c.archived ? "past" : "repo") : c.origin === "slack" ? "request" : c.origin ?? (c.archived ? "past" : "now")); // Slack 요청도 받은 요청 묶음 // 닫힌 레포 대화는 지난 대화로(리뷰)

export default function BotChats({ home, active, current, onOpen, onNew }: { home: string; active: boolean; current: string | null; onOpen: (id: string, isHome: boolean) => void; onNew: () => void }) {
  const t = useT();
  const { data: chats, error, reload } = useRead<Chat[]>(`/api/chat/sessions?root=${encodeURIComponent(home)}&history=1`, (j) => j.chats, { active, every: POLL_MS });
  const [q, setQ] = useState("");
  const [more, setMore] = useState<Record<Group, boolean>>({ now: false, past: false, repo: false, request: false, automation: false, look: false });
  const qSeq = useRef(0);
  const [found, setFound] = useState<{ q: string; chats: Chat[]; snippets: Record<string, string> } | null>(null); // #1436 본문 검색 결과(그 검색어 것만 씀)
  useEffect(() => {
    const needle = q.trim();
    if (needle.length < 2) return; // 1글자는 제목만(아래)
    const n = ++qSeq.current;
    const id = setTimeout(() => {
      readJson(`/api/chat/sessions?root=${encodeURIComponent(home)}&q=${encodeURIComponent(needle)}`)
        .then((j) => { if (n === qSeq.current && j?.ok) setFound({ q: needle, chats: j.chats, snippets: j.snippets ?? {} }); }).catch(() => {});
    }, 175);
    return () => clearTimeout(id);
  }, [q, home]);

  if (!chats) return <Pending error={error} text={t("bots.chats.loadFailed")} onRetry={reload} />;
  const needle = q.trim().toLowerCase();
  const deep = needle.length >= 2 && found?.q.toLowerCase() === needle ? found : null; // 2글자 이상이면 서버 본문 검색 결과
  // 본문 검색 결과도 몇 초마다 다시 읽는 목록에서 골라 씀(답하는 중·시각·닫힘이 낡지 않게, 리뷰). 목록에 없는 것(빈 대화)만 검색 결과 그대로.
  const live = new Map(chats.map((c) => [c.id, c]));
  const list = deep ? deep.chats.flatMap((c) => { const l = live.get(c.id); return l ? [l] : c.count === 0 ? [c] : []; }) : chats.filter((c) => !needle || c.title.toLowerCase().includes(needle));
  // 지금 Home Chat = 열린 사람 대화 중 최근 것(BotChat과 같은 규칙)
  const homeId = chats.filter((c) => !c.origin && !c.archived).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null;
  return (
    <div className="nunopi-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 py-2">
      {error && <ReadFailed text={t("bots.chats.loadFailed")} onRetry={reload} className="px-2 pt-1" />}
      <div className="flex shrink-0 items-center gap-1">
      <label className="relative flex min-w-0 flex-1 items-center">
        <IconSearch size={13} stroke={2} className="pointer-events-none absolute left-2 text-zinc-400" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("bots.chats.search")} aria-label={t("bots.chats.search")}
          className="h-7 w-full rounded-md border border-black/[.08] bg-transparent pl-7 pr-2 text-[12px] text-zinc-700 placeholder:text-zinc-400 dark:border-white/[.1] dark:text-zinc-200" />
      </label>
      <button type="button" onClick={onNew} title={t("bots.chats.newDesc")} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-50">
        <IconPlus size={13} stroke={2.2} aria-hidden /> {t("bots.chats.new")}
      </button>
      </div>
      {!list.length && <p className="px-2 text-[12.5px] leading-relaxed text-zinc-400 dark:text-zinc-500">{t(needle ? "bots.chats.noMatch" : "bots.chats.empty")}</p>}
      {GROUPS.map((g) => {
        const rows = list.filter((c) => groupOf(c) === g).sort((a, b) => b.updatedAt - a.updatedAt);
        if (!rows.length) return null;
        const shown = more[g] ? rows : rows.slice(0, SHOW);
        return (
          <section key={g} className="flex flex-col gap-0.5">
            <h3 className="px-2 text-[11.5px] font-medium text-zinc-400 dark:text-zinc-500">{t(`bots.chats.group.${g}`)} <span className="tabular-nums">{rows.length}</span></h3>
            {shown.map((c) => {
              const isHome = c.id === homeId, open = isHome ? current === null : current === c.id;
              return (
                <button key={c.id} type="button" onClick={() => onOpen(c.id, isHome)} aria-current={open || undefined}
                  className={`flex w-full min-w-0 flex-col rounded-lg px-2 py-1.5 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800 ${open ? "bg-zinc-100 dark:bg-zinc-800" : ""}`}>
                  <span className="flex min-w-0 items-center gap-1.5">
                    {c.busy && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-mustard-500" aria-hidden />}
                    <span className="min-w-0 truncate text-[12.5px] text-zinc-800 dark:text-zinc-100">{isHome ? t("bots.chats.home") : c.title || t("bots.chats.untitled")}</span>
                    {c.origin === "repo" && c.cwd && <span className="shrink-0 truncate text-[11px] text-zinc-400 dark:text-zinc-500">· {c.cwd.split("/").pop()}</span>}
                  </span>
                  {deep?.snippets[c.id] && <span className="line-clamp-2 text-[11.5px] leading-snug text-zinc-500 [overflow-wrap:anywhere] dark:text-zinc-400">{deep.snippets[c.id]}</span>}
                  <span className="truncate text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                    {c.busy ? t("bots.chats.replying") : fmtDateTime(new Date(c.updatedAt).toISOString())}{c.count ? ` · ${t("bots.chats.messages", { n: c.count })}` : ""}
                  </span>
                </button>
              );
            })}
            {rows.length > shown.length && (
              <button type="button" onClick={() => setMore((m) => ({ ...m, [g]: true }))} className="self-start rounded-md px-2 py-0.5 text-[11.5px] text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800">
                {t("bots.chats.more", { n: rows.length - shown.length })}
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
