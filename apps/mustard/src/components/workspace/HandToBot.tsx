"use client";
// 터미널 작업을 봇에게 넘기기(#1442 H18) — 터미널 탭 오른쪽 클릭 메뉴에서. item을 주면 GitHub 이슈·PR 넘기기(#1492). 봇 고르기 + 목표(선택) → 서버가 인계 메모를 묶어 봇에게 handoff 요청.
// 봇은 받은 요청 대화에서 이어 함(봇 홈 [대화] → 받은 요청). 터미널은 그대로.
import { useEffect, useRef, useState } from "react";
import { useT, useToast } from "@mustard/core";
import BotAvatar from "@/components/bots/BotAvatar";
import { botName, type Bot } from "@/components/bots/useBots";

export default function HandToBot({ root, tab = "", agent = null, item, pos, onClose }: { root: string; tab?: string; agent?: string | null; item?: { kind: "issue" | "pr"; number: number; title: string }; pos: { x: number; y: number }; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [bots, setBots] = useState<Bot[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const closeRef = useRef(onClose); // 부모가 2초마다 다시 그려도 목록을 다시 안 읽게 — 닫기 함수는 ref로
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    let alive = true;
    fetch("/api/crew/bots").then((r) => r.json()).then((j) => { if (alive) { const list: Bot[] = j?.ok ? j.bots : []; setBots(list); setPick((p) => p ?? list.find((b) => !b.paused)?.id ?? null); } }).catch(() => { if (alive) setBots([]); });
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") closeRef.current(); };
    document.addEventListener("keydown", esc);
    return () => { alive = false; document.removeEventListener("keydown", esc); };
  }, []);
  const send = async () => {
    if (!pick || busy) return;
    setBusy(true);
    try {
      const j = await fetch("/api/crew/bots/handoff", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ root, bot: pick, goal: goal.trim(), ...(item ? { item } : { tab, agent }) }) }).then((r) => r.json());
      if (!j?.ok) throw new Error(j?.error);
      toast(t("handToBot.done", { name: j.to }), "success");
      onClose();
    } catch (e) { toast(t("handToBot.failed", { why: String((e as Error)?.message ?? "") }), "error"); }
    finally { setBusy(false); }
  };
  const title = item ? t(item.kind === "pr" ? "handToBot.titlePr" : "handToBot.titleIssue", { n: item.number }) : t("handToBot.title");
  // 화면 밖으로 안 나가게(좁은 칸·오른쪽 끝 탭)
  const left = typeof window !== "undefined" ? Math.min(pos.x, window.innerWidth - 300) : pos.x;
  const top = typeof window !== "undefined" ? Math.min(pos.y, window.innerHeight - 410) : pos.y; // 아래 끝 탭에서도 다 보이게(봇 목록·도움말 줄바꿈까지 약 400px, 리뷰)
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} aria-hidden />
      <div role="dialog" aria-label={title} style={{ position: "fixed", left: Math.max(8, left), top: Math.max(8, top) }}
        className="z-50 flex w-[288px] flex-col gap-2 rounded-lg border border-zinc-200 bg-white p-3 shadow-lg dark:border-zinc-700 dark:bg-[var(--s-pane)]">
        <div className="text-[12.5px] font-semibold text-zinc-800 dark:text-zinc-100">{title}</div>
        <p className="text-[11.5px] leading-snug text-zinc-500 dark:text-zinc-400">{t(item ? "handToBot.helpItem" : "handToBot.help")}</p>
        {!bots ? null : !bots.length ? <p className="text-[12px] text-zinc-400 dark:text-zinc-500">{t("handToBot.noBots")}</p> : (
          <div className="nunopi-scroll flex max-h-40 flex-col gap-px overflow-y-auto">
            {bots.map((b) => (
              <label key={b.id} className={`flex ${b.paused ? "opacity-50" : "cursor-pointer"} items-center gap-2 rounded-md px-1.5 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800`}>
                <input type="radio" name="hand-to-bot" checked={pick === b.id} disabled={!!b.paused} onChange={() => setPick(b.id)} />
                <BotAvatar name={botName(t, b)} color={b.color} size={18} />
                <span className="min-w-0 truncate text-[12.5px] text-zinc-700 dark:text-zinc-200">{botName(t, b)}</span>
                {!!b.paused && <span className="ml-auto shrink-0 text-[11px] text-zinc-400">{t("bots.paused")}</span>}
              </label>
            ))}
          </div>
        )}
        <textarea value={goal} onChange={(e) => setGoal(e.target.value)} rows={3} maxLength={4000} placeholder={t(item ? "handToBot.goalItem" : "handToBot.goal")} aria-label={t(item ? "handToBot.goalItem" : "handToBot.goal")} autoFocus
          className="resize-none rounded-md border border-zinc-200 bg-transparent px-2 py-1.5 text-[12.5px] text-zinc-800 outline-none placeholder:text-zinc-400 focus:ring-2 focus:ring-mustard-400/40 dark:border-zinc-700 dark:text-zinc-100" />
        <div className="flex justify-end gap-1.5">
          <button type="button" onClick={onClose} className="h-7 rounded-md px-2.5 text-[12px] font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">{t("common.cancel")}</button>
          <button type="button" onClick={() => void send()} disabled={!pick || busy}
            className="h-7 rounded-md bg-mustard-500 px-3 text-[12px] font-semibold text-brown-900 transition hover:bg-mustard-400 disabled:opacity-40">{t("handToBot.send")}</button>
        </div>
      </div>
    </>
  );
}
