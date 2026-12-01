"use client";
// 정보 탭 "둘러보기" 줄(#1414) — 끔/하루 2번/아침/4시간마다(평일), 초점, 다음·마지막, 지금 둘러보기. Claude 봇만.
import { useCallback, useEffect, useRef, useState } from "react";
import { useT, useToast } from "@mustard/core";
import { fmtDateTime } from "@/lib/relTime";

type Look = { on: boolean; preset: "twice" | "morning" | "every4"; focus: string; next: number | null; error: string | null; canLook: boolean; running: boolean; last: { at: number; status: string; n: number } | null };
const CHOICES = ["off", "twice", "morning", "every4"] as const;

export default function BotLook({ botId }: { botId: string }) {
  const t = useT();
  const toast = useToast();
  const [s, setS] = useState<Look | null>(null);
  const [focus, setFocus] = useState("");
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const first = useRef(true); // 초점 칸은 처음 한 번만 채움 — 다시 읽을 때 쓰던 글을 덮지 않게(리뷰)
  const load = useCallback(() => {
    const n = ++seq.current;
    fetch(`/api/crew/bots/look?bot=${encodeURIComponent(botId)}`).then((r) => r.json()).then((j) => {
      if (n !== seq.current || !j?.ok) return;
      setS(j.look);
      if (first.current) { first.current = false; setFocus(j.look.focus); }
    }).catch(() => {});
  }, [botId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { // 둘러보는 동안은 5초마다 다시 읽음(끝나면 버튼이 돌아오게, 리뷰)
    if (!s?.running) return;
    const id = setInterval(load, 5_000);
    return () => clearInterval(id);
  }, [s?.running, load]);
  const post = async (body: Record<string, unknown>) => {
    if (busy && body.focus === undefined) return; // 초점 저장은 다른 저장 중에도 보냄(조용히 버려지지 않게, 리뷰)
    setBusy(true);
    try {
      const j = await fetch("/api/crew/bots/look", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bot: botId, ...body }) }).then((r) => r.json());
      if (!j?.ok) throw new Error(j?.error || "failed");
      ++seq.current; setS(j.look);
      if (body.op === "run") toast(t("bots.look.started"), "success");
    } catch (e) { toast(t("bots.look.failed", { why: String((e as Error)?.message ?? e) }), "error"); load(); }
    finally { setBusy(false); }
  };
  if (!s) return null;
  if (!s.canLook) return <p className="text-[11.5px] text-zinc-400 dark:text-zinc-500">{t("bots.look.claudeOnly")}</p>;
  const btn = "rounded-md px-2 py-0.5 text-[11.5px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-40 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";
  return (
    <div className="flex flex-col gap-1">
      <select value={s.on ? s.preset : "off"} disabled={busy} aria-label={t("bots.look.title")}
        onChange={(e) => void post(e.target.value === "off" ? { op: "set", on: false } : { op: "set", on: true, preset: e.target.value })}
        className="w-fit rounded-md border border-black/[.08] bg-transparent px-1.5 py-0.5 text-[12.5px] text-zinc-700 dark:border-white/[.1] dark:text-zinc-200">
        {CHOICES.map((c) => <option key={c} value={c}>{t(`bots.look.preset.${c}`)}</option>)}
      </select>
      {s.on && (
        <input value={focus} maxLength={500} placeholder={t("bots.look.focusHint")} aria-label={t("bots.look.focus")}
          onChange={(e) => setFocus(e.target.value)} onBlur={() => { if (focus.trim() !== s.focus) void post({ op: "set", focus }); }}
          className="w-full rounded-md border border-black/[.08] bg-transparent px-1.5 py-0.5 text-[12px] text-zinc-700 placeholder:text-zinc-400 dark:border-white/[.1] dark:text-zinc-200" />
      )}
      <div className="text-[11.5px] text-zinc-400 dark:text-zinc-500">
        {[s.on && s.next ? t("bots.look.next", { when: fmtDateTime(new Date(s.next).toISOString()) }) : "", s.last ? t("bots.look.last", { when: fmtDateTime(new Date(s.last.at).toISOString()), n: s.last.n }) : ""].filter(Boolean).join(" · ") || t("bots.look.never")}
      </div>
      {s.error && <div className="text-[11.5px] text-amber-600 dark:text-amber-400">{t("bots.tidy.error", { why: s.error })}</div>}
      <button type="button" disabled={busy || s.running} onClick={() => void post({ op: "run" })} className={`${btn} self-start`}>{s.running ? t("bots.look.running") : t("bots.look.now")}</button>
    </div>
  );
}
