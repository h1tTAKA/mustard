"use client";
// 봇 목록 한 줄(#1488) — 아바타(상태 점) · 이름 · 마지막 활동 시각 / 지금 상태 한 줄 · 나를 기다리는 수.
// 우클릭·줄 끝 ⋯ = 메뉴, 마우스를 올려 두면 카드(긴 이름·소개·기다리는 것·다음 자동화), 이름 바꾸기는 줄 안에서.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconDots, IconPinned } from "@tabler/icons-react";
import { useT } from "@mustard/core";
import { fmtDateTime, relTime } from "@/lib/relTime";
import type { BotAct } from "@/lib/crew/crewBotActivity";
import BotAvatar from "./BotAvatar";
import type { MenuAt } from "./BotMenu";
import { lineOf, needsOf, type BotTier } from "./botLine";

const ago = (at: number) => relTime(new Date(at).toISOString());
const clock = (at: number) => fmtDateTime(new Date(at).toISOString());

export default function BotRow({ name, desc, color, act, tier, on, pinned, renaming, onSelect, onMenu, onRename }: {
  name: string; desc: string; color: string; act?: BotAct; tier: BotTier; on: boolean; pinned: boolean; renaming: boolean;
  onSelect: () => void; onMenu: (at: MenuAt) => void; onRename: (name: string | null) => void; // null = 그만둠
}) {
  const t = useT();
  const line = lineOf(t, act, desc, clock), n = needsOf(act), unread = tier === "unread";
  const [card, setCard] = useState<{ x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hide = () => { clearTimeout(timer.current); setCard(null); };
  useEffect(() => () => clearTimeout(timer.current), []);
  // 목록 순서가 바뀌어 줄이 마우스 밑에서 빠지면 닫음 — 마우스가 안 움직이면 mouseleave가 안 와서 카드가 남고 겹침
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (card && box.current && Math.abs(box.current.getBoundingClientRect().top - card.y) > 1) setCard(null); }); // eslint-disable-line react-hooks/exhaustive-deps -- 순서는 부모가 바꿔 deps로 못 잡음. 닫으면 card가 비어 한 번에 끝남
  useEffect(() => { // 레포 화면으로 넘어가도(목록은 숨기만 함) 카드가 그 위에 남지 않게 — 마우스가 줄 밖으로 갔거나 키를 누르거나 목록을 굴리면 닫음
    if (!card) return;
    const move = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setCard(null); }, key = () => setCard(null);
    document.addEventListener("mousemove", move, true); document.addEventListener("keydown", key, true); document.addEventListener("scroll", key, true);
    return () => { document.removeEventListener("mousemove", move, true); document.removeEventListener("keydown", key, true); document.removeEventListener("scroll", key, true); };
  }, [card]);
  const menu = (at: MenuAt) => { hide(); onMenu(at); };
  if (renaming) return <Rename name={name} color={color} onDone={onRename} />;
  return (
    <div ref={box} className="group relative" onMouseLeave={hide}
      onMouseEnter={() => { clearTimeout(timer.current); timer.current = setTimeout(() => { if (!box.current?.matches(":hover")) return; const r = box.current.getBoundingClientRect(); setCard({ x: r.right + 8, y: r.top }); }, 550); }}
      onContextMenu={(e) => { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); menu(e.clientX ? { x: e.clientX, y: e.clientY } : { x: r.left + 40, y: r.bottom }); }}>
      <button type="button" onClick={() => { hide(); onSelect(); }} aria-current={on ? "true" : undefined}
        className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition ${on ? "bg-white shadow-sm ring-1 ring-inset ring-zinc-200 dark:bg-zinc-800 dark:ring-zinc-700" : "hover:bg-zinc-200/60 dark:hover:bg-zinc-800/60"}`}>
        <BotAvatar name={name} color={color} size={32} status={tier === "unread" ? (act?.busy ? "busy" : undefined) : tier} ring={on ? "ring-white dark:ring-zinc-800" : undefined} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className={`min-w-0 flex-1 truncate text-[13px] ${unread ? "font-bold text-zinc-900 dark:text-zinc-50" : "font-semibold text-zinc-800 dark:text-zinc-100"} ${tier === "paused" ? "opacity-60" : ""}`}>{name}</span>
            {pinned && <IconPinned size={11} stroke={2} className="shrink-0 text-zinc-400 dark:text-zinc-500" aria-label={t("bots.pinned")} />}
            {!!act?.at && <span className="shrink-0 text-[11px] tabular-nums text-zinc-400 group-focus-within:opacity-0 group-hover:opacity-0 dark:text-zinc-500">{ago(act.at)}</span>}
          </span>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className={`min-w-0 flex-1 truncate text-[12px] ${line.tone === "needs" ? "text-amber-700 dark:text-amber-400" : line.tone === "busy" ? "text-emerald-700 dark:text-emerald-400" : unread ? "text-zinc-700 dark:text-zinc-200" : "text-zinc-500 dark:text-zinc-400"}`}>{line.text}</span>
            {n > 0 ? <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-amber-500 px-1 text-[10.5px] font-bold tabular-nums text-zinc-950" aria-label={t("bots.needsCount", { n })}>{n}</span>
              : unread && <span className="size-2 shrink-0 rounded-full bg-mustard-500" role="img" aria-label={t("bots.tier.unread")} />}
          </span>
        </span>
      </button>
      <button type="button" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); menu({ x: r.left, y: r.bottom + 4 }); }} title={t("bots.menu")} aria-label={`${name} · ${t("bots.menu")}`} aria-haspopup="menu"
        className="absolute right-1.5 top-1 flex h-6 w-6 items-center justify-center rounded-md text-zinc-500 opacity-0 transition hover:bg-zinc-300/60 hover:text-zinc-800 focus-visible:opacity-100 group-hover:opacity-100 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100">
        <IconDots size={14} stroke={2} aria-hidden />
      </button>
      {card && createPortal(
        <div aria-hidden className="pointer-events-none fixed z-50 flex w-64 flex-col gap-2 rounded-xl border border-zinc-200 bg-white p-3 shadow-lg dark:border-zinc-700 dark:bg-[var(--s-pane)]"
          style={{ left: card.x, top: Math.min(card.y, window.innerHeight - 240) }}>
          <div className="flex items-center gap-2">
            <BotAvatar name={name} color={color} size={28} />
            <span className="min-w-0 text-[13px] font-semibold leading-snug text-zinc-900 [overflow-wrap:anywhere] dark:text-zinc-50">{name}</span>
          </div>
          <p className="line-clamp-3 text-[12px] leading-relaxed text-zinc-500 [overflow-wrap:anywhere] dark:text-zinc-400">{desc}</p>
          {(n > 0 || act?.running || act?.next || act?.paused) && (
            <ul className="flex flex-col gap-1 border-t border-zinc-100 pt-2 text-[12px] leading-snug text-zinc-700 dark:border-zinc-800 dark:text-zinc-200">
              {act?.asks.map((a, i) => <li key={`a${i}`} className="text-amber-700 dark:text-amber-400">{t(`bots.line.${a.kind ?? "perm"}`)}{!a.kind && <span className="font-mono text-[11.5px]"> · {a.tool}</span>}</li>)}
              {act?.needItems.map((i) => <li key={i.n} className="flex gap-1.5"><span className="shrink-0 font-mono text-[11.5px] text-zinc-400">#{i.n}</span><span className="min-w-0 [overflow-wrap:anywhere]">{i.title}</span></li>)}
              {act?.running && <li className="text-emerald-700 dark:text-emerald-400">{t("bots.line.running", { name: act.running })}</li>}
              {act?.next && <li className="text-zinc-500 dark:text-zinc-400">{t("bots.line.next", { when: clock(act.next.at), name: act.next.name })}</li>}
              {!!act?.paused && <li className="text-zinc-500 dark:text-zinc-400">{t("bots.paused")}</li>}
            </ul>
          )}
        </div>, document.body)}
    </div>
  );
}

function Rename({ name, color, onDone }: { name: string; color: string; onDone: (name: string | null) => void }) {
  const t = useT();
  const [v, setV] = useState(name);
  const done = useRef(false); // Enter 뒤 포커스를 잃으며 또 불리지 않게
  const end = (save: boolean) => { if (done.current) return; done.current = true; const n = v.trim(); onDone(save && n && n !== name ? n : null); };
  return (
    <div className="flex items-center gap-2.5 rounded-lg bg-white px-2 py-1.5 ring-1 ring-inset ring-mustard-500 dark:bg-zinc-800">
      <BotAvatar name={v || name} color={color} size={32} />
      <input autoFocus value={v} maxLength={60} aria-label={t("bots.rename")} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setV(e.target.value)} onBlur={() => end(true)}
        onKeyDown={(e) => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === "Enter") end(true); else if (e.key === "Escape") { e.stopPropagation(); end(false); } }}
        className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold text-zinc-900 outline-none dark:text-zinc-50" />
    </div>
  );
}
