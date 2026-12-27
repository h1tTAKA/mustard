"use client";
// 봇 홈 왼쪽 칸(#1397) — 검색 · 봇 목록(정렬·새 봇) · 프로젝트(열린 레포 탭 → 누르면 레포 모드로).
import { Skeleton } from "./botRead";
import { useMemo, useState } from "react";
import { IconSearch, IconPlus, IconFileImport, IconArrowsSort, IconCheck, IconChevronDown, IconAlertTriangle, IconUsersGroup } from "@tabler/icons-react";
import { useT } from "@mustard/core";
import RepoAvatar from "@/components/workspace/RepoAvatar";
import { relTime } from "@/lib/relTime";
import BotMenu, { type MenuAt, type MenuItem } from "./BotMenu";
import BotRow from "./BotRow";
import { sortRows, SORTS, tierOf, type Sort } from "./botLine";
import type { BotActivity } from "./useBotActivity";
import { botDesc, botName, type Bot } from "./useBots";
import type { GroupRow } from "./BotHome";

const SORT_KEY = "nunopi:bots-sort", HIDE_KEY = "nunopi:bots-hide-paused", FOLD_KEY = "nunopi:bots-folds";
const readSort = (): Sort => { try { const v = localStorage.getItem(SORT_KEY); return v === "recent" ? "active" : v?.startsWith("by-") && (SORTS as readonly string[]).includes(v.slice(3)) ? (v.slice(3) as Sort) : v === "name" ? "name" : "active"; } catch { return "active"; } }; // 예전 "recent" = 지금 "active"라 새 값은 by-를 붙여 저장
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const ICON_BTN = "flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-500 transition hover:bg-zinc-200/70 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";
const basename = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;

export type BotProject = { key: string; path: string };

export default function BotSidebar({ activity, bots, error, selected, onSelect, onNew, onImport, onRetry, projects, onOpenProject, groups = [], selectedGroup = null, onSelectGroup, onNewGroup, pinned, menuFor, renaming, onRename }: {
  bots: Bot[] | null; error: boolean; selected: string | null;
  onSelect: (id: string) => void; onNew: () => void; onImport?: () => void; onRetry: () => void;
  projects: BotProject[]; onOpenProject: (key: string) => void;
  groups?: GroupRow[]; selectedGroup?: string | null; onSelectGroup?: (id: string) => void; onNewGroup?: () => void; // #1432 그룹 방
  activity?: BotActivity; // #1470 상태 점·활동순
  pinned: string[]; menuFor: (b: Bot) => MenuItem[]; renaming: string | null; onRename: (id: string, name: string | null) => void; // #1488
}) {
  const t = useT();
  const [q, setQ] = useState("");
  const [sort, setSortState] = useState<Sort>(readSort);
  const [hidePaused, setHidePaused] = useState(() => { try { return localStorage.getItem(HIDE_KEY) === "1"; } catch { return false; } });
  const [menu, setMenu] = useState<{ at: MenuAt; label: string; items: MenuItem[] } | null>(null);
  // 접은 칸은 기억(#1488)
  const [folds, setFolds] = useState<string[]>(() => { try { const v = JSON.parse(localStorage.getItem(FOLD_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } });
  const fold = (k: string) => setFolds((f) => { const n = f.includes(k) ? f.filter((x) => x !== k) : [...f, k]; save(FOLD_KEY, JSON.stringify(n)); return n; });
  const botsOpen = !folds.includes("bots"), projOpen = !folds.includes("projects"), groupsOpen = !folds.includes("groups");
  const setSort = (v: Sort) => { setSortState(v); save(SORT_KEY, `by-${v}`); };
  const sortMenu = (): MenuItem[] => [
    ...SORTS.map((v) => ({ key: v, label: t(`bots.sort.${v}`), icon: <IconCheck size={14} stroke={2.2} className={v === sort ? "" : "invisible"} />, run: () => setSort(v) })),
    { key: "hide", gap: true, label: t("bots.hidePaused"), icon: <IconCheck size={14} stroke={2.2} className={hidePaused ? "" : "invisible"} />, run: () => setHidePaused((h) => { save(HIDE_KEY, h ? "0" : "1"); return !h; }) },
  ];

  const { rows, hidden } = useMemo(() => {
    const list = (bots ?? []).map((b) => { const act = activity?.act[b.id]; return { b, id: b.id, name: botName(t, b), desc: botDesc(t, b), act, tier: tierOf(act ?? (b.paused ? { busy: false, ask: false, needs: 0, at: 0, asks: [], needItems: [], paused: b.paused } : undefined), !!activity?.unread(b.id)), at: act?.at ?? 0, createdAt: b.createdAt }; });
    const needle = q.trim().toLowerCase();
    // 검색은 멈춘 봇도 찾음. 숨겨도 고른 봇·나를 기다리는 봇은 보임(왜 안 보이는지 헤매지 않게)
    const hit = needle ? list.filter((r) => `${r.name}\n${r.desc}`.toLowerCase().includes(needle)) : hidePaused ? list.filter((r) => r.tier !== "paused" || r.id === selected) : list;
    return { rows: sortRows(hit, sort, pinned), hidden: needle ? 0 : list.length - hit.length };
  }, [bots, q, sort, t, activity, pinned, hidePaused, selected]);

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
        {section(t("bots.section"), botsOpen, () => fold("bots"), <>
          <button type="button" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ at: { x: r.left, y: r.bottom + 4 }, label: t("bots.sortLabel"), items: sortMenu() }); }} className={ICON_BTN} title={`${t("bots.sortLabel")}: ${t(`bots.sort.${sort}`)}`} aria-label={`${t("bots.sortLabel")}: ${t(`bots.sort.${sort}`)}`} aria-haspopup="menu">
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
            ) : rows.map(({ b, name, desc, act, tier }) => (
              <BotRow key={b.id} name={name} desc={desc} color={b.color} act={act} tier={tier} on={b.id === selected} pinned={pinned.includes(b.id)} renaming={renaming === b.id}
                onSelect={() => onSelect(b.id)} onMenu={(at) => setMenu({ at, label: name, items: menuFor(b) })} onRename={(n) => onRename(b.id, n)} />
            ))}
            {hidden > 0 && <p className="px-2.5 py-1.5 text-[11.5px] text-zinc-400 dark:text-zinc-500">{t("bots.pausedHidden", { n: hidden })}</p>}
          </div>
        )}
        {(groups.length > 0 || onNewGroup) && <>
          {section(t("bots.group.section"), groupsOpen, () => fold("groups"), onNewGroup && (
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
                      <span className="flex min-w-0 items-center gap-1.5"><span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">{g.name}</span><span className="shrink-0 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">{relTime(new Date(g.updatedAt).toISOString())}</span></span>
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
          {section(t("bots.projects"), projOpen, () => fold("projects"))}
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
      {menu && <BotMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
