"use client";
// 봇 메뉴(#1488) — 목록 줄 우클릭·줄 끝 ⋯·오른쪽 머리줄 ⋯이 같은 메뉴. 화면 밖으로 안 나가게 자리를 맞추고 ↑↓·Esc로 다룸.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export type MenuItem = { key: string; label: string; icon: ReactNode; run: () => void; danger?: boolean; gap?: boolean }; // gap = 위에 줄 하나
export type MenuAt = { x: number; y: number };

export default function BotMenu({ at, label, items, onClose }: { at: MenuAt; label: string; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<MenuAt | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setPos({ x: Math.max(8, Math.min(at.x, window.innerWidth - el.offsetWidth - 8)), y: Math.max(8, Math.min(at.y, window.innerHeight - el.offsetHeight - 8)) });
    const back = document.activeElement as HTMLElement | null; // 닫으면 누른 자리로 포커스를 돌려줌
    return () => { if (el.contains(document.activeElement) || document.activeElement === document.body) back?.focus?.(); };
  }, [at.x, at.y]);
  useEffect(() => { if (pos) ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus(); }, [pos]); // 숨은 동안엔 포커스가 안 잡혀 자리 잡은 뒤에
  useEffect(() => {
    const close = () => onClose();
    window.addEventListener("resize", close);
    return () => window.removeEventListener("resize", close);
  }, [onClose]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])], i = all.indexOf(document.activeElement as HTMLElement);
    all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} aria-hidden />
      <div ref={ref} role="menu" aria-label={label} onKeyDown={onKey} style={{ position: "fixed", left: pos?.x ?? at.x, top: pos?.y ?? at.y, visibility: pos ? "visible" : "hidden" }}
        className="z-50 min-w-[184px] rounded-lg border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-[var(--s-pane)]">
        {items.map((m) => (
          <div key={m.key} className={m.gap ? "mt-1 border-t border-zinc-100 pt-1 dark:border-zinc-800" : ""}>
            <button type="button" role="menuitem" onClick={() => { onClose(); m.run(); }}
              className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] outline-none transition ${m.danger ? "text-rose-600 hover:bg-rose-500/10 focus-visible:bg-rose-500/10 dark:text-rose-400" : "text-zinc-700 hover:bg-zinc-100 focus-visible:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:focus-visible:bg-zinc-800"}`}>
              <span className="shrink-0 text-current opacity-70" aria-hidden>{m.icon}</span><span className="whitespace-nowrap">{m.label}</span>
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
