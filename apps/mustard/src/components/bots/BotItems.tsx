"use client";
// 봇 홈 오른쪽 칸 [할 일](#1404 H5 → #1490) — 봇 티켓(#번호)을 묶어서 보여 줌: 나를 기다림(권한·질문 카드 포함) → 하는 중 → 기다리는 중 → 할 일 → 미룸 → 끝남.
// 티켓은 봇이 도구(bot_item_*)로 만들거나 주인이 위 칸에 적어 맡김(봇 대화로도 감 — 서버). 줄을 누르면 상세(BotItemDetail).
// 보이는 동안 몇 초마다 다시 읽음(봇이 대화 중에 바꿈). 좁은 폭(w-80) 기준.
import { useEffect, useRef, useState } from "react";
import { IconAlarm, IconBolt, IconCheck, IconChevronDown, IconDots, IconMessageCircleQuestion, IconPlus, IconSearch, IconX } from "@tabler/icons-react";
import { CHATKEYS, CHAT_DEFAULTS, getSetting, useT, useToast } from "@mustard/core";
import { relTime } from "@/lib/relTime";
import type { BotItem } from "@/lib/crew/crewBotItems";
import type { BotAct } from "@/lib/crew/crewBotActivity";
import BotItemDetail from "./BotItemDetail";
import BotMenu, { type MenuAt, type MenuItem } from "./BotMenu";
import { Pending, ReadFailed, useRead } from "./botRead";
import { FOLDED, GROUPS, groupItems, isClosed, type Group } from "./itemGroups";
import { Dot, itemMenu, snoozeMenu, when, type Post } from "./itemUi";

const POLL_MS = 4_000, PAGE = 20;
const SEARCH_FROM = 6; // 이만큼 쌓이면 검색 칸이 보임
const lastOpen = new Map<string, number>(); // 봇마다 보고 있던 티켓 — 탭·봇을 오가도 이어서(앱을 켜 둔 동안)
const keptDrafts = new Map<string, Record<number, string>>(); // 봇마다 쓰던 댓글 — 티켓·탭·봇을 오가도 남음(리뷰)
const ACT = "flex h-6 w-6 items-center justify-center rounded-md text-zinc-500 transition hover:bg-zinc-200 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100";

export default function BotItems({ botId, botName, active, act, onOpenChat, onOpenAuto }: {
  botId: string; botName: string; active: boolean; act?: BotAct;
  onOpenChat: (chatId: string, isHome: boolean) => void; // 답을 기다리는 카드가 있는 대화로
  onOpenAuto: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const { data: items, error, reload } = useRead<BotItem[]>(`/api/crew/bots/items?bot=${encodeURIComponent(botId)}`, (j) => j.items, { active, every: POLL_MS });
  const [open, setOpenState] = useState<number | null>(() => lastOpen.get(botId) ?? null);
  const setOpen = (n: number | null) => { if (n === null) lastOpen.delete(botId); else lastOpen.set(botId, n); setOpenState(n); };
  const [flip, setFlip] = useState<Partial<Record<Group, boolean>>>({}); // 사람이 접거나 편 묶음
  const [more, setMore] = useState<Partial<Record<Group, number>>>({});
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [drafts, setDraftsState] = useState<Record<number, string>>(() => keptDrafts.get(botId) ?? {}); // 티켓마다 쓰던 댓글
  const setDraftOf = (n: number, v: string) => { const d = { ...keptDrafts.get(botId), [n]: v }; keptDrafts.set(botId, d); setDraftsState(d); };
  const [menu, setMenu] = useState<{ at: MenuAt; label: string; items: MenuItem[] } | null>(null);
  const adding = useRef(false);
  const [now, setNow] = useState(Date.now); // 미룬 때가 지났는지·몇 분 전 표시용
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 5_000); return () => clearInterval(id); }, []);

  const post: Post = async (body) => {
    try {
      const j = await fetch("/api/crew/bots/items", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ bot: botId, ...body, autoContinue: getSetting(CHATKEYS.autoContinue, CHAT_DEFAULTS.autoContinue) }), signal: AbortSignal.timeout(15_000) }).then((r) => r.json());
      if (!j?.ok) throw new Error(j?.error);
      reload();
      return true;
    } catch { toast(t("bots.items.saveFailed"), "error"); reload(); return false; }
  };
  const add = async () => {
    const title = draft.trim();
    if (!title || adding.current) return;
    adding.current = true;
    if (await post({ op: "add", title })) setDraft("");
    adding.current = false;
  };

  if (!items) return <Pending error={error} text={t("bots.items.loadFailed")} onRetry={reload} />;
  const groups = groupItems(items, now, q);
  const item = open !== null ? items.find((i) => i.n === open) : undefined;
  if (item) {
    // 이전·다음은 목록에 보이는 순서. 검색에 안 걸리는 티켓이면 전체 순서로
    const order = (g: Record<Group, BotItem[]>) => GROUPS.flatMap((k) => g[k]).map((i) => i.n);
    const shown = order(groups), list = shown.includes(item.n) ? shown : order(groupItems(items, now)), at = list.indexOf(item.n);
    return <BotItemDetail item={item} draft={drafts[item.n] ?? ""} onDraft={(v) => setDraftOf(item.n, v)} now={now} botName={botName} prev={list[at - 1]} next={list[at + 1]} onGo={setOpen} onBack={() => setOpen(null)} post={post} />;
  }

  const asks = q ? [] : act?.asks ?? [];
  const found = GROUPS.some((g) => groups[g].length);
  const openAt = (e: React.MouseEvent, label: string, list: MenuItem[]) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ at: { x: r.right - 200, y: r.bottom + 4 }, label, items: list }); };
  const row = (i: BotItem, g: Group) => (
    <li key={i.n} className="group/item relative" onContextMenu={(e) => { e.preventDefault(); setMenu({ at: { x: e.clientX, y: e.clientY }, label: `#${i.n}`, items: itemMenu(t, i, post) }); }}>
      <button type="button" onClick={() => setOpen(i.n)}
        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800 ${g === "closed" || g === "snoozed" ? "opacity-60" : ""}`}>
        <Dot s={i.status} />
        <span className="shrink-0 font-mono text-[11.5px] text-zinc-400 dark:text-zinc-500">#{i.n}</span>
        <span className={`min-w-0 flex-1 truncate text-[12.5px] text-zinc-800 dark:text-zinc-100 ${i.status === "canceled" ? "line-through" : ""}`} title={i.title}>{i.title}</span>
        <span className="shrink-0 text-[11px] tabular-nums text-zinc-400 group-focus-within/item:opacity-0 group-hover/item:opacity-0 dark:text-zinc-500">{g === "snoozed" ? when(i.snoozedUntil!) : relTime(new Date(i.updatedAt).toISOString())}</span>
      </button>
      {/* 바로 하기 — 가리키거나 탭으로 들어오면 보임 */}
      <span className="pointer-events-none absolute right-1 top-1/2 flex -translate-y-1/2 items-center rounded-md bg-zinc-100 opacity-0 group-focus-within/item:pointer-events-auto group-focus-within/item:opacity-100 group-hover/item:pointer-events-auto group-hover/item:opacity-100 dark:bg-zinc-800">
        {!isClosed(i) && <>
          <button type="button" className={ACT} onClick={() => void post({ op: "set", n: i.n, status: "done" })} title={t("bots.items.markDone")} aria-label={`#${i.n} ${t("bots.items.markDone")}`}><IconCheck size={14} stroke={2} aria-hidden /></button>
          <button type="button" className={ACT} onClick={(e) => openAt(e, t("bots.items.snooze"), snoozeMenu(t, i, post))} title={t("bots.items.snooze")} aria-label={`#${i.n} ${t("bots.items.snooze")}`} aria-haspopup="menu"><IconAlarm size={14} stroke={2} aria-hidden /></button>
        </>}
        <button type="button" className={ACT} onClick={(e) => openAt(e, `#${i.n}`, itemMenu(t, i, post))} title={t("bots.items.more")} aria-label={`#${i.n} ${t("bots.items.more")}`} aria-haspopup="menu"><IconDots size={14} stroke={2} aria-hidden /></button>
      </span>
    </li>
  );

  return (<>
    {error && <ReadFailed text={t("bots.items.loadFailed")} onRetry={reload} className="border-b border-zinc-200 px-3 py-2 dark:border-zinc-800" />}
    <div className="flex shrink-0 flex-col gap-1 px-2 pt-2">
      <label className="flex h-8 items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2 transition focus-within:border-mustard-500 dark:border-zinc-700 dark:bg-zinc-900">
        <IconPlus size={14} stroke={2} className="shrink-0 text-zinc-400" aria-hidden />
        <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={200} placeholder={t("bots.items.addPh", { name: botName })} aria-label={t("bots.items.addPh", { name: botName })}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void add(); } }} // 한글 조합 중 Enter는 글자 확정
          className="min-w-0 flex-1 bg-transparent text-[12.5px] text-zinc-800 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500" />
      </label>
      {(items.length >= SEARCH_FROM || q) && (
        <label className="flex h-7 items-center gap-2 rounded-lg px-2 text-zinc-400 focus-within:bg-zinc-100 dark:focus-within:bg-zinc-800">
          <IconSearch size={14} stroke={2} className="shrink-0" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("bots.items.searchPh")} aria-label={t("bots.items.searchPh")}
            onKeyDown={(e) => { if (e.key === "Escape" && q && !e.nativeEvent.isComposing) { e.stopPropagation(); setQ(""); } }}
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-zinc-800 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500" />
          {q && <button type="button" onClick={() => setQ("")} aria-label={t("bots.items.searchClear")} className="shrink-0 hover:text-zinc-700 dark:hover:text-zinc-200"><IconX size={13} stroke={2} aria-hidden /></button>}
        </label>
      )}
    </div>
    <div className="nunopi-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 py-2">
      {!items.length && !asks.length && <p className="px-2 py-1 text-[12.5px] leading-relaxed text-zinc-400 dark:text-zinc-500">{t("bots.items.empty")}</p>}
      {q && !found && <p className="px-2 py-1 text-[12.5px] text-zinc-400 dark:text-zinc-500">{t("bots.items.noMatch")}</p>}
      {!q && items.length > 0 && !asks.length && !groups.needs.length && <p role="status" className="px-2 text-[12px] text-zinc-400 dark:text-zinc-500">{t("bots.items.allClear")}</p>}
      {GROUPS.map((g) => {
        const list = groups[g], cards = g === "needs" ? asks : [], total = list.length + cards.length;
        if (!total) return null;
        const shut = q ? false : flip[g] ?? FOLDED.includes(g), max = more[g] ?? PAGE; // 찾는 중엔 다 펴서 보여 줌
        return (
          <section key={g}>
            <button type="button" onClick={() => setFlip((f) => ({ ...f, [g]: !shut }))} aria-expanded={!shut} disabled={!!q}
              className="flex h-6 w-full items-center gap-1 rounded-md px-1 text-[11.5px] font-medium text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200">
              <IconChevronDown size={12} stroke={2.2} className={`shrink-0 transition-transform ${shut ? "-rotate-90" : ""}`} aria-hidden />
              {t(`bots.items.group.${g}`)}<span className="tabular-nums text-zinc-400 dark:text-zinc-500">{total}</span>
            </button>
            {!shut && <ul>
              {cards.map((a, k) => (
                <li key={`ask-${a.chatId}-${k}`}>
                  <button type="button" onClick={() => onOpenChat(a.chatId, !a.origin)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800">
                    <IconMessageCircleQuestion size={14} stroke={2} className="shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-zinc-800 dark:text-zinc-100" title={a.title}>{t(a.kind === "question" ? "bots.line.question" : a.kind === "plan" ? "bots.line.plan" : "bots.line.perm")}</span>
                    <span className="max-w-[45%] shrink-0 truncate text-[11px] text-zinc-400 dark:text-zinc-500">{a.kind ? a.title : a.tool}</span>
                  </button>
                </li>
              ))}
              {list.slice(0, max).map((i) => row(i, g))}
              {list.length > max && <li><button type="button" onClick={() => setMore((m) => ({ ...m, [g]: max + PAGE }))} className="px-2 py-1 text-[11.5px] font-medium text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200">{t("bots.items.showMore", { n: list.length - max })}</button></li>}
            </ul>}
          </section>
        );
      })}
    </div>
    {act?.next && (
      <button type="button" onClick={onOpenAuto} className="flex shrink-0 items-center gap-2 border-t border-zinc-200 px-3 py-2 text-left text-[11.5px] text-zinc-500 transition hover:text-zinc-800 dark:border-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200">
        <IconBolt size={13} stroke={2} className="shrink-0" aria-hidden /><span className="min-w-0 truncate">{t("bots.line.next", { when: when(act.next.at), name: act.next.name })}</span>
      </button>
    )}
    {menu && <BotMenu at={menu.at} label={menu.label} items={menu.items} onClose={() => setMenu(null)} />}
  </>);
}
