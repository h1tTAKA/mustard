"use client";
// 터미널 작업을 봇에게 넘기기(#1442 H18) — 터미널 탭 오른쪽 클릭 메뉴에서. item을 주면 GitHub 이슈·PR 넘기기(#1492). 봇 고르기 + 목표(선택) → 서버가 인계 메모를 묶어 봇에게 handoff 요청.
// 봇은 받은 요청 대화에서 이어 함(봇 홈 [대화] → 받은 요청). 터미널은 그대로.
import { useEffect, useRef, useState } from "react";
import { IconPlus } from "@tabler/icons-react";
import { useT, useToast } from "@mustard/core";
import BotAvatar from "@/components/bots/BotAvatar";
import BotDialog, { type BotFields, type CreateResult } from "@/components/bots/BotDialog";
import { botName, useBots } from "@/components/bots/useBots";
import { repoAt } from "@/lib/mainRepo";

export default function HandToBot({ root, tab = "", agent = null, item, pos, onClose }: { root: string; tab?: string; agent?: string | null; item?: { kind: "issue" | "pr"; number: number; title: string }; pos: { x: number; y: number }; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const { bots, error, op } = useBots(true);
  const [picked, setPick] = useState<string | null>(null);
  const [main, setMain] = useState<string | null>(null); // 이 폴더의 메인 레포(worktree면 원본) — 기본 레포가 같은 봇을 먼저 고름
  const [creating, setCreating] = useState(false);
  const free = bots?.filter((b) => !b.paused) ?? [];
  // 고른 봇이 없을 때(처음, 또는 그 봇이 멈춤·삭제됨)만 정함 — 목록을 다시 읽어도 고른 것이 바뀌지 않게(리뷰)
  if (!free.some((b) => b.id === picked) && main !== null && free.length) setPick((free.find((b) => b.repo && (b.repo === root || b.repo === main)) ?? free[0]).id);
  const pick = free.some((b) => b.id === picked) ? picked : null;
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const closeRef = useRef(onClose); // 부모가 2초마다 다시 그려도 목록을 다시 안 읽게 — 닫기 함수는 ref로
  useEffect(() => { closeRef.current = onClose; });
  const creatingRef = useRef(false);
  useEffect(() => { creatingRef.current = creating; });
  useEffect(() => { let alive = true; void repoAt(root).then((r) => { if (alive) setMain(r.path); }); return () => { alive = false; }; }, [root]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !creatingRef.current) closeRef.current(); }; // 새 봇 창이 떠 있으면 Esc는 그 창 몫
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, []);
  // 봇이 없어도 여기서 만들어 바로 고름(#1505)
  const create = async (b: BotFields): Promise<CreateResult> => {
    const r = await op({ op: "create", name: b.name ?? "", mission: b.mission ?? "", provider: b.provider, model: b.model, color: b.color, repo: b.repo });
    if (typeof r !== "object") return r;
    if (r.created) setPick(r.created);
    return "ok";
  };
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
        {!bots ? (error ? <p className="text-[12px] text-rose-600 dark:text-rose-400">{t("bots.loadFailed")}</p> : null) : !bots.length ? <p className="text-[12px] text-zinc-400 dark:text-zinc-500">{t("handToBot.noBots")}</p> : (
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
        {bots && (
          <button type="button" onClick={() => setCreating(true)} className="inline-flex h-7 items-center gap-1.5 self-start rounded-md px-1.5 text-[12px] font-medium text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">
            <IconPlus size={13} stroke={2.2} aria-hidden /> {t("bots.new.title")}
          </button>
        )}
        <textarea value={goal} onChange={(e) => setGoal(e.target.value)} rows={3} maxLength={4000} placeholder={t(item ? "handToBot.goalItem" : "handToBot.goal")} aria-label={t(item ? "handToBot.goalItem" : "handToBot.goal")} autoFocus
          className="resize-none rounded-md border border-zinc-200 bg-transparent px-2 py-1.5 text-[12.5px] text-zinc-800 outline-none placeholder:text-zinc-400 focus:ring-2 focus:ring-mustard-400/40 dark:border-zinc-700 dark:text-zinc-100" />
        <div className="flex justify-end gap-1.5">
          <button type="button" onClick={onClose} className="h-7 rounded-md px-2.5 text-[12px] font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">{t("common.cancel")}</button>
          <button type="button" onClick={() => void send()} disabled={!pick || busy}
            className="h-7 rounded-md bg-mustard-500 px-3 text-[12px] font-semibold text-brown-900 transition hover:bg-mustard-400 disabled:opacity-40">{t("handToBot.send")}</button>
        </div>
      </div>
      {creating && <BotDialog initialRepo={main ?? root} note={t("handToBot.newNote")} onClose={() => setCreating(false)} submit={create} />}
    </>
  );
}
