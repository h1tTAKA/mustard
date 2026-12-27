"use client";
// 봇 홈 왼쪽 칸(#1397) — 검색 · 봇 목록(정렬·새 봇) · 프로젝트(열린 레포 탭 → 누르면 레포 모드로).
import { Skeleton } from "./botRead";
import { useMemo, useState } from "react";
import { IconSearch, IconPlus, IconFileImport, IconArrowsSort, IconChevronDown, IconAlertTriangle, IconUsersGroup } from "@tabler/icons-react";
import { useT } from "@mustard/core";
import RepoAvatar from "@/components/workspace/RepoAvatar";
import { relTime } from "@/lib/relTime";
import BotAvatar from "./BotAvatar";
import { tierOf, TIER_RANK, type BotActivity } from "./useBotActivity";
import { botDesc, botName, type Bot } from "./useBots";
import type { GroupRow } from "./BotHome";

const SORT_KEY = "nunopi:bots-sort";
type Sort = "recent" | "name";
const ICON_BTN = "flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-500 transition hover:bg-zinc-200/70 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";
const basename = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;

export type BotProject = { key: string; path: string };

export default function BotSidebar({ activity, bots, error, selected, onSelect, onNew, onImport, onRetry, projects, onOpenProject, groups = [], selectedGroup = null, onSelectGroup, onNewGroup }: {
  bots: Bot[] | null; error: boolean; selected: string | null;
  onSelect: (id: string) => void; onNew: () => void; onImport?: () => void; onRetry: () => void;
  projects: BotProject[]; onOpenProject: (key: string) => void;
  groups?: GroupRow[]; selectedGroup?: string | null; onSelectGroup?: (id: string) => void; onNewGroup?: () => void; // #1432 그룹 방
  activity?: BotActivity; // #1470 상태 점·활동순
}) {
  const t = useT();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>(() => { try { return localStorage.getItem(SORT_KEY) === "name" ? "name" : "recent"; } catch { return "recent"; } });
  const [botsOpen, setBotsOpen] = useState(true), [projOpen, setProjOpen] = useState(true), [groupsOpen, setGroupsOpen] = useState(true);
  const flipSort = () => setSort((s) => { const n = s === "recent" ? "name" : "recent"; try { localStorage.setItem(SORT_KEY, n); } catch { /* ignore */ } return n; });

  const rows = useMemo(() => {
    const list = (bots ?? []).map((b) => ({ b, name: botName(t, b), desc: botDesc(t, b), tier: tierOf(activity?.act[b.id], !!activity?.unread(b.id)), at: activity?.act[b.id]?.at ?? 0 }));
    const needle = q.trim().toLowerCase();
    const hit = needle ? list.filter((r) => `${r.name}\n${r.desc}`.toLowerCase().includes(needle)) : list;
    // 최근순 = 나 필요 > 안 읽음 > 일하는 중 > 그 밖, 같으면 마지막 대화가 최근인 봇 먼저(#1470), 대화가 없으면 서버 순서(새 봇 위)
    return sort === "name" ? [...hit].sort((a, z) => a.name.localeCompare(z.name)) : [...hit].sort((a, z) => TIER_RANK[a.tier] - TIER_RANK[z.tier] || z.at - a.at);
  }, [bots, q, sort, t, activity]);

  const section = (label: string, open: boolean, toggle: () => void, extra?: React.ReactNode) => (
    <div className="flex items-center gap-0.5 px-3 pb-1 pt-3.5">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-1 text-[12px] font-semibold text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200">
        <IconChevronDown size={12} stroke={2.2} className={`shrink-0 transition ${open ? "" : "-rotate-90"}`} aria-hidden />
        <span className="truncate">{label}</span>
      </button>
      {extra}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-2.5 pt-3">
        <label className="flex h-8 items-center gap-2 rounded-lg bg-zinc-200/60 px-2.5 text-zinc-500 focus-within:ring-2 focus-within:ring-mustard-400/40 dark:bg-zinc-800/70 dark:text-zinc-400">
          <IconSearch size={15} stroke={2} className="shrink-0" aria-hidden />
          <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("bots.search")} aria-label={t("bots.search")}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-zinc-800 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500" />
        </label>
      </div>
      <div className="nunopi-scroll min-h-0 flex-1 overflow-y-auto pb-2">
        {section(t("bots.section"), botsOpen, () => setBotsOpen((o) => !o), <>
          <button type="button" onClick={flipSort} className={ICON_BTN} title={t(sort === "recent" ? "bots.sortRecent" : "bots.sortName")} aria-label={`${t("bots.sortLabel")}: ${t(sort === "recent" ? "bots.sortRecent" : "bots.sortName")}`}>
            <IconArrowsSort size={14} stroke={2} aria-hidden />
          </button>
          {onImport && ( /* #1422 봇 파일 가져오기 */
            <button type="button" onClick={onImport} className={ICON_BTN} title={t("bots.pack.importTitle")} aria-label={t("bots.pack.importTitle")}>
              <IconFileImport size={14} stroke={2} aria-hidden />
            </button>
          )}
          <button type="button" onClick={onNew} className={ICON_BTN} title={t("bots.new")} aria-label={t("bots.new")}>
            <IconPlus size={14} stroke={2} aria-hidden />
          </button>
        </>)}
        {botsOpen && (
          <div className="flex flex-col gap-px px-1.5">
            {error && (
              // 다시 읽기 실패해도 받아 둔 목록은 그대로 두고 위에 알림만(리뷰)
              <div className="mx-1 mb-1 flex items-center gap-2 rounded-lg bg-rose-500/10 px-2.5 py-2 text-[12px] text-rose-700 dark:text-rose-300">
                <IconAlertTriangle size={14} stroke={2} className="shrink-0" aria-hidden />
                <span className="flex-1">{t("bots.loadFailed")}</span>
                <button type="button" onClick={onRetry} className="shrink-0 font-semibold underline-offset-2 hover:underline">{t("bots.retry")}</button>
              </div>
            )}
            {!bots ? (!error && <Skeleton rows={4} className="px-3 py-2" />) : bots.length === 0 ? (
              // 첫 실행 — 무엇을 하는 칸인지 한 줄 + [새 봇](창 열기)
              <div className="mx-1 flex flex-col gap-1 rounded-xl bg-white px-3 py-3 ring-1 ring-inset ring-zinc-200 dark:bg-zinc-800/50 dark:ring-zinc-700/60">
                <div className="text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">{t("bots.emptyCard.title")}</div>
                <div className="text-[12px] leading-relaxed text-zinc-500 dark:text-zinc-400">{t("bots.emptyCard.desc")}</div>
                <button type="button" onClick={onNew}
                  className="mt-1.5 inline-flex h-7 items-center gap-1 self-start rounded-md bg-mustard-500 px-2.5 text-[12px] font-semibold text-brown-900 transition hover:bg-mustard-400">
                  <IconPlus size={13} stroke={2.2} aria-hidden /> {t("bots.new.title")}
                </button>
              </div>
            ) : rows.length === 0 && q.trim() ? (
              <p className="px-2.5 py-2 text-[12px] text-zinc-400 dark:text-zinc-500">{t("bots.noMatch")}</p>
            ) : rows.map(({ b, name, desc, tier }) => {
              const on = b.id === selected;
              return (
                <button key={b.id} type="button" onClick={() => onSelect(b.id)} aria-current={on ? "true" : undefined}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition ${on ? "bg-white shadow-sm ring-1 ring-inset ring-zinc-200 dark:bg-zinc-800 dark:ring-zinc-700" : "hover:bg-zinc-200/60 dark:hover:bg-zinc-800/60"}`}>
                  <BotAvatar name={name} color={b.color} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">{name}</span>
                    <span className="block truncate text-[12px] text-zinc-500 dark:text-zinc-400">{desc}</span>
                  </span>
                  {tier === "idle" ? <span className="shrink-0 self-start pt-0.5 text-[11px] text-zinc-400 dark:text-zinc-500">{relTime(new Date(b.createdAt).toISOString())}</span>
                    : <span role="img" title={t(`bots.tier.${tier}`)} aria-label={t(`bots.tier.${tier}`)} className={`size-2 shrink-0 rounded-full ${tier === "needs" ? "bg-amber-500" : tier === "unread" ? "bg-mustard-500" : "animate-pulse bg-zinc-400 dark:bg-zinc-500"}`} />} {/* #1470 상태 점 — 그룹 '답하는 중' 점과 같은 모양 */}
                </button>
              );
            })}
          </div>
        )}
        {(groups.length > 0 || onNewGroup) && <>
          {section(t("bots.group.section"), groupsOpen, () => setGroupsOpen((o) => !o), onNewGroup && (
            <button type="button" onClick={onNewGroup} className={ICON_BTN} title={t("bots.group.new")} aria-label={t("bots.group.new")}>
              <IconPlus size={14} stroke={2} aria-hidden />
            </button>
          ))}
          {groupsOpen && (
            <div className="flex flex-col gap-px px-1.5">
              {!groups.length && <p className="px-2.5 py-1 text-[12px] leading-relaxed text-zinc-400 dark:text-zinc-500">{t("bots.group.none")}</p>}
              {groups.map((g) => {
                const on = g.id === selectedGroup;
                return (
                  <button key={g.id} type="button" onClick={() => onSelectGroup?.(g.id)} aria-current={on ? "true" : undefined}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition ${on ? "bg-white shadow-sm ring-1 ring-inset ring-zinc-200 dark:bg-zinc-800 dark:ring-zinc-700" : "hover:bg-zinc-200/60 dark:hover:bg-zinc-800/60"}`}>
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-300"><IconUsersGroup size={16} stroke={1.8} aria-hidden /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">{g.name}</span>
                      <span className="block truncate text-[12px] text-zinc-500 dark:text-zinc-400">{g.answering.length ? t("bots.group.answeringShort") : t("bots.group.count", { n: g.bots.length })}</span>
                    </span>
                    {g.answering.length > 0 && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-mustard-500" aria-hidden />}
                  </button>
                );
              })}
            </div>
          )}
        </>}
        {projects.length > 0 && <>
          {section(t("bots.projects"), projOpen, () => setProjOpen((o) => !o))}
          {projOpen && (
            <div className="flex flex-col gap-px px-1.5">
              {projects.map((p) => (
                <button key={p.key} type="button" onClick={() => onOpenProject(p.key)} title={p.path}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-zinc-200/60 dark:hover:bg-zinc-800/60">
                  <RepoAvatar path={p.path} size={18} iconClassName="shrink-0 text-zinc-400" />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-700 dark:text-zinc-200">{basename(p.path)}</span>
                </button>
              ))}
            </div>
          )}
        </>}
      </div>
      {bots && bots.length > 0 && (
        <div className="shrink-0 border-t border-zinc-200 px-3 py-2 text-[11.5px] text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">{t("bots.count", { n: bots.length })}</div>
      )}
    </div>
  );
}
