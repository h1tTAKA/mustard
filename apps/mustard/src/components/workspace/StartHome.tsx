"use client";
// 레포가 없을 때 시작 화면(#1501) — 위: 봇에게 바로 맡기기(레포 없이도 시작) / 가운데: 폴더 열기·주소로 받기·새로 만들기 / 아래: 최근 레포.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconArrowUp, IconCheck, IconChevronDown, IconCloudDownload, IconFolderOpen, IconFolderPlus, IconRobot, IconPlugConnectedX, IconX } from "@tabler/icons-react";
import { openSetup, useShortcutHint, useT } from "@mustard/core";
import MustardMark from "@/components/brand/MustardMark";
import BotAvatar from "@/components/bots/BotAvatar";
import { botName, type Bot } from "@/components/bots/useBots";
import { PROVIDERS } from "@/components/workspace/ChatComposer";
import RepoAvatar from "@/components/workspace/RepoAvatar";
import { anyAgentUsable } from "@/lib/readiness";
import { dropRecent, readRecent, shortPath, writeRecent, type RecentRepo } from "@/lib/recentRepos";
import type { GetKind } from "./RepoGetDialog";

export default function StartHome({ active, picking, text, onText, onOpenFolder, onGet, onOpenPath, onAskBot }: {
  active: boolean; picking: boolean; text: string; onText: (s: string) => void;
  onOpenFolder: () => void; onGet: (k: GetKind) => void; onOpenPath: (path: string) => void; onAskBot: (bot: string | null, text: string) => void;
}) {
  const t = useT();
  const openHint = useShortcutHint("repo.new"), modeHint = useShortcutHint("mode.toggle"), paletteHint = useShortcutHint("palette");
  const [bots, setBots] = useState<Bot[] | null>(null); // null = 읽는 중·못 읽음(보내기 막음)
  const [failed, setFailed] = useState(false);
  const [botId, setBotId] = useState<string | null>(() => { try { return localStorage.getItem("nunopi:bots-selected"); } catch { return null; } });
  const [menu, setMenu] = useState(false);
  const [noAi, setNoAi] = useState(false); // #1503 쓸 수 있는 AI가 하나도 없음(확인된 것만 — 못 읽었으면 안 알림)
  useEffect(() => {
    const look = () => void window.nunopiDesktop?.detectAgents?.(false).then((r) => { if (r.ok) setNoAi(!anyAgentUsable(r.list, PROVIDERS.map((p) => p.agent))); }).catch(() => {});
    if (!active) return;
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [active]);
  const [recent, setRecent] = useState<RecentRepo[]>(readRecent);
  const [gone, setGone] = useState<Set<string>>(new Set()); // 없어진 폴더
  const [home, setHome] = useState("");
  const [all, setAll] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null), pickRef = useRef<HTMLButtonElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const loadBots = () => { fetch("/api/crew/bots").then((r) => r.json()).then((j) => { if (j?.ok) { setBots(j.bots as Bot[]); setFailed(false); } else setFailed(true); }).catch(() => setFailed(true)); };
  useEffect(() => { if (active) loadBots(); }, [active]); // 봇 쪽에 다녀오면 다시 읽음(그사이 지웠거나 멈췄을 수 있음)
  useEffect(() => {
    const api = window.nunopiDesktop?.repoGet;
    let alive = true;
    const paths = readRecent().map((r) => r.path);
    void api?.home().then((h) => { if (alive) setHome(h); });
    if (paths.length) void api?.existing(paths).then((ok) => { if (alive) setGone(new Set(paths.filter((p) => !ok.includes(p)))); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!menu) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenu(false); pickRef.current?.focus(); } };
    menuRef.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [menu]);

  const usable = bots ?? []; // 멈춘 봇도 직접 하는 대화는 됨(멈춤은 자동화·요청만) — 저절로 고를 때만 뒤로
  const bot = usable.find((b) => b.id === botId) ?? usable.find((b) => !b.paused) ?? usable[0] ?? null;
  const send = () => { const s = text.trim(); if (s && bots) onAskBot(bot?.id ?? null, s); };
  const forget = (p: string) => { const n = dropRecent(readRecent(), p); writeRecent(n); setRecent(n); };
  const shown = all ? recent : recent.slice(0, 5);

  const tile = (Icon: typeof IconFolderOpen, label: string, desc: string, onClick: () => void, hint?: string): ReactNode => (
    <button type="button" onClick={onClick} disabled={picking}
      className="flex min-w-0 items-center gap-3 rounded-xl border border-zinc-200 bg-white p-3 text-left transition hover:border-mustard-400/70 hover:bg-mustard-500/[.04] disabled:opacity-50 dark:border-zinc-700/80 dark:bg-zinc-900/60 dark:hover:border-mustard-400/50 dark:hover:bg-mustard-400/[.05]">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"><Icon size={17} stroke={1.8} aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[13px] font-medium text-zinc-800 dark:text-zinc-100"><span className="truncate">{label}</span>{hint && <kbd className="ml-auto shrink-0 font-sans text-[11px] font-normal text-zinc-400 dark:text-zinc-500">{hint}</kbd>}</span>
        <span className="block truncate text-[11.5px] text-zinc-500 dark:text-zinc-400">{desc}</span>
      </span>
    </button>
  );
  const head = "mb-2 text-[12px] font-medium text-zinc-500 dark:text-zinc-400";

  return (
    <div className="nunopi-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-8 pt-14">
      <div className="m-auto w-full max-w-2xl">
        <div className="mb-6 flex flex-col items-center text-center">
          <MustardMark size={44} />
          <h1 className="mt-3 text-balance text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">{t("home.startTitle")}</h1>
        </div>

        {/* 봇에게 맡기기 — 레포 없이도 시작 */}
        <div className="rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-sm transition focus-within:border-mustard-400/70 focus-within:ring-4 focus-within:ring-mustard-400/10 dark:border-zinc-700/80 dark:bg-zinc-900/60 dark:focus-within:border-mustard-400/50">
          <textarea ref={taRef} value={text} onChange={(e) => onText(e.target.value)} rows={2} aria-label={t("home.bot.label")} placeholder={t("home.bot.placeholder")}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); } }}
            className="block max-h-48 min-h-14 w-full resize-none bg-transparent px-2.5 py-1.5 text-sm leading-6 text-zinc-800 outline-none [field-sizing:content] placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500" />
          <div className="flex items-center gap-2 pt-0.5">
            <div className="relative min-w-0">
              {bot ? (
                <button ref={pickRef} type="button" onClick={() => setMenu((v) => !v)} aria-haspopup="menu" aria-expanded={menu} aria-label={t("home.bot.pick")}
                  className="flex h-7 min-w-0 max-w-56 items-center gap-1.5 rounded-md px-2 text-xs text-zinc-600 transition hover:bg-black/[.06] hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[.08] dark:hover:text-zinc-100">
                  <BotAvatar name={botName(t, bot)} color={bot.color} size={16} /><span className="truncate">{botName(t, bot)}</span><IconChevronDown size={12} stroke={2} className="shrink-0 opacity-60" aria-hidden />
                </button>
              ) : failed ? (
                <button type="button" onClick={loadBots} className="h-7 rounded-md px-2 text-xs text-amber-700 transition hover:bg-black/[.06] dark:text-amber-400 dark:hover:bg-white/[.08]">{t("home.bot.retry")}</button>
              ) : bots && <span className="flex h-7 items-center gap-1.5 px-2 text-xs text-zinc-500 dark:text-zinc-400"><IconRobot size={14} stroke={1.8} aria-hidden />{t("home.bot.none")}</span>}
              {menu && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setMenu(false)} aria-hidden />
                  <div ref={menuRef} role="menu" aria-label={t("home.bot.pick")} onKeyDown={(e) => {
                    if (e.key === "Tab") { setMenu(false); return; }
                    const els = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=menuitemradio]")], i = els.indexOf(document.activeElement as HTMLElement);
                    const to = e.key === "ArrowDown" ? (i + 1) % els.length : e.key === "ArrowUp" ? (i - 1 + els.length) % els.length : e.key === "Home" ? 0 : e.key === "End" ? els.length - 1 : -1;
                    if (to >= 0) { e.preventDefault(); els[to]?.focus(); }
                  }} className="nunopi-scroll absolute left-0 top-full z-50 mt-1.5 max-h-64 w-60 max-w-[calc(100vw-3rem)] overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-white/10 dark:bg-[var(--s-menu)]">
                    {usable.map((b) => (
                      <button key={b.id} type="button" role="menuitemradio" aria-checked={b.id === bot?.id} onClick={() => { setBotId(b.id); setMenu(false); taRef.current?.focus(); }}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-zinc-700 outline-none transition hover:bg-black/[.05] focus:bg-black/[.05] dark:text-zinc-200 dark:hover:bg-white/[.08] dark:focus:bg-white/[.08]">
                        <BotAvatar name={botName(t, b)} color={b.color} size={20} /><span className="min-w-0 flex-1 truncate">{botName(t, b)}</span>
                        {b.paused && <span className="shrink-0 text-[11.5px] text-zinc-500 dark:text-zinc-400">{t("bots.paused")}</span>}
                        {b.id === bot?.id && <IconCheck size={14} stroke={2} className="shrink-0 text-mustard-600 dark:text-mustard-400" aria-hidden />}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            <button type="button" onClick={send} disabled={!text.trim() || !bots} aria-label={t("home.bot.send")} title={t("home.bot.send")}
              className="ml-auto flex size-8 shrink-0 items-center justify-center rounded-full bg-mustard-500 text-brown-900 transition hover:bg-mustard-400 disabled:bg-zinc-200 disabled:text-zinc-400 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500">
              <IconArrowUp size={16} stroke={2.5} aria-hidden />
            </button>
          </div>
        </div>

        {noAi && (
          <div role="status" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-amber-500/30 bg-amber-500/[.07] px-3.5 py-2.5">
            <IconPlugConnectedX size={16} stroke={1.8} className="shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
            <span className="min-w-0 flex-1 text-[12.5px] text-zinc-700 dark:text-zinc-200">{t("setup.noAi")}</span>
            <button type="button" onClick={openSetup} className="h-7 shrink-0 rounded-lg bg-mustard-500 px-3 text-[12px] font-semibold text-brown-900 transition hover:bg-mustard-400">{t("setup.fix")}</button>
          </div>
        )}

        <section className="mt-7" aria-label={t("home.repo")}>
          <h2 className={head}>{t("home.repo")}</h2>
          <div className="grid gap-2 sm:grid-cols-3">
            {tile(IconFolderOpen, t("home.open"), t("home.openDesc"), onOpenFolder, openHint)}
            {tile(IconCloudDownload, t("home.clone"), t("home.cloneDesc"), () => onGet("clone"))}
            {tile(IconFolderPlus, t("home.create"), t("home.createDesc"), () => onGet("create"))}
          </div>
        </section>

        {recent.length > 0 && (
          <section className="mt-7" aria-label={t("home.recent")}>
            <div className="flex items-baseline justify-between">
              <h2 className={head}>{t("home.recent")}</h2>
              {recent.length > 5 && <button type="button" onClick={() => setAll((v) => !v)} className="text-[12px] text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200">{t(all ? "home.less" : "home.more", { n: recent.length })}</button>}
            </div>
            <ul className="-mx-2">
              {shown.map((r) => {
                const off = gone.has(r.path), name = r.path.split("/").filter(Boolean).pop() ?? r.path;
                return (
                  <li key={r.path} className="group relative flex items-center rounded-lg transition hover:bg-zinc-100 dark:hover:bg-white/[.05]">
                    <button type="button" onClick={() => onOpenPath(r.path)} disabled={off} title={r.path} className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 pr-9 text-left disabled:opacity-50">
                      <RepoAvatar path={r.path} size={16} iconClassName="shrink-0 text-zinc-400" />
                      <span className="max-w-[45%] shrink-0 truncate text-[13px] font-medium text-zinc-800 dark:text-zinc-100">{name}</span>
                      <span className="min-w-0 flex-1 truncate text-right text-[12px] text-zinc-500 dark:text-zinc-400">{off ? t("home.gone") : shortPath(r.path, home)}</span>
                    </button>
                    <button type="button" onClick={() => forget(r.path)} aria-label={t("home.forget", { name })} title={t("home.forget", { name })}
                      className="absolute right-1.5 rounded p-1 text-zinc-400 opacity-0 transition hover:bg-zinc-200 hover:text-zinc-700 focus-visible:opacity-100 group-hover:opacity-100 dark:hover:bg-zinc-700 dark:hover:text-zinc-200"><IconX size={13} stroke={2.2} aria-hidden /></button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <p className="mt-7 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[11.5px] text-zinc-400 dark:text-zinc-500">
          {modeHint && <span>{modeHint} {t("home.hintMode")}</span>}
          {paletteHint && <span>{paletteHint} {t("workspace.hintPalette")}</span>}
        </p>
      </div>
    </div>
  );
}
