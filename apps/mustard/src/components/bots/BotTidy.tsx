"use client";
// 정보 탭 "기억 정리" 줄(#1412) — 주기(매일 밤·주 1회·끔), 마지막 정리, 되돌리기, 지금 정리.
// 정리는 밤에 앱이 스스로 함(crewBotTidyRun). 되돌리기는 정리 직후 그대로일 때만 보임(그 뒤 쓴 기억을 잃지 않게).
import { useCallback, useEffect, useRef, useState } from "react";
import { useT, useToast } from "@mustard/core";
import { fmtDateTime } from "@/lib/relTime";

type Tidy = { mode: "night" | "week" | "off"; lastAt: number | null; error: string | null; running: boolean; last: { at: number; merged: number; retired: number; undone: boolean; canUndo: boolean } | null };
const MODES = ["night", "week", "off"] as const;

export default function BotTidy({ botId }: { botId: string }) {
  const t = useT();
  const toast = useToast();
  const [s, setS] = useState<Tidy | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const botRef = useRef(botId);
  useEffect(() => { botRef.current = botId; }, [botId]);
  const load = useCallback(() => {
    const n = ++seq.current;
    fetch(`/api/crew/bots/tidy?bot=${encodeURIComponent(botId)}`).then((r) => r.json()).then((j) => { if (n === seq.current && j?.ok) setS(j.tidy); }).catch(() => {});
  }, [botId]);
  useEffect(() => { setS(null); load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- 봇이 바뀌면 옛 값 지우고 다시 읽음
  const post = async (body: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      const j = await fetch("/api/crew/bots/tidy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bot: botId, ...body }) }).then((r) => r.json());
      if (!j?.ok) throw new Error(j?.error || "failed");
      if (botRef.current !== botId) return; // 그새 다른 봇으로 옮겼으면 옛 봇 값을 그리지 않음(리뷰)
      ++seq.current; setS(j.tidy);
      if (body.op === "run") toast(j.result.merged + j.result.retired ? t("bots.tidy.note", { merged: j.result.merged, retired: j.result.retired }) : t("bots.tidy.nothing"), "success");
    } catch (e) { if (botRef.current === botId) { toast(t("bots.tidy.failed", { why: String((e as Error)?.message ?? e) }), "error"); load(); } }
    finally { setBusy(false); }
  };
  if (!s) return null;
  const btn = "rounded-md px-2 py-0.5 text-[11.5px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-40 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";
  return (
    <div className="flex flex-col gap-1">
      <select value={s.mode} disabled={busy} onChange={(e) => void post({ op: "set", mode: e.target.value })} aria-label={t("bots.tidy.title")}
        className="w-fit rounded-md border border-black/[.08] bg-transparent px-1.5 py-0.5 text-[12.5px] text-zinc-700 dark:border-white/[.1] dark:text-zinc-200">
        {MODES.map((m) => <option key={m} value={m}>{t(`bots.tidy.mode.${m}`)}</option>)}
      </select>
      <div className="text-[11.5px] text-zinc-400 dark:text-zinc-500">
        {s.last && !s.last.undone ? t("bots.tidy.last", { when: fmtDateTime(new Date(s.last.at).toISOString()), merged: s.last.merged, retired: s.last.retired })
          : s.lastAt ? t("bots.tidy.lastNone", { when: fmtDateTime(new Date(s.lastAt).toISOString()) }) : t("bots.tidy.never")}
      </div>
      {s.error && <div className="text-[11.5px] text-amber-600 dark:text-amber-400">{t("bots.tidy.error", { why: s.error })}</div>}
      <div className="flex flex-wrap gap-1">
        {s.last?.canUndo && <button type="button" disabled={busy} onClick={() => void post({ op: "undo", at: s.last!.at })} className={btn}>{t("bots.tidy.undo")}</button>}
        <button type="button" disabled={busy || s.running} onClick={() => void post({ op: "run" })} className={btn}>{busy || s.running ? t("bots.tidy.running") : t("bots.tidy.now")}</button>
      </div>
    </div>
  );
}
