"use client";
// 정보 탭 "연결"의 Slack 줄(#1434 H14) — 연결 안 됨: [연결] → 만드는 법·App 토큰·Bot 토큰 / 됨: 워크스페이스·상태·기본 봇·[끊기].
// 토큰은 main 키체인으로만 넘기고 돌려받지 않음(입력칸은 보내면 비움). 기본 봇 = 글 앞에 봇 이름이 없을 때 답할 봇.
import { useCallback, useEffect, useState } from "react";
import { IconBrandSlack } from "@tabler/icons-react";
import { useT, useToast } from "@mustard/core";
import { botName, type Bot } from "./useBots";

type St = { connected: boolean; status: "off" | "connecting" | "on" | "error"; team: string | null; error: string | null };

export default function BotSlack() {
  const t = useT();
  const toast = useToast();
  const api = typeof window !== "undefined" ? window.nunopiDesktop?.slack : undefined;
  const [st, setSt] = useState<St | null>(null);
  const [def, setDef] = useState<string | null>(null);
  const [allow, setAllowText] = useState<string | null>(null); // 물을 수 있는 사람(#1477) — 쓰는 중이면 null 아님(불러오기가 덮지 않게)
  const [saved, setSaved] = useState<string[]>([]);
  const [form, setForm] = useState(false);
  const [appTok, setAppTok] = useState(""), [botTok, setBotTok] = useState("");
  const [busy, setBusy] = useState(false);
  const [bots, setBots] = useState<Bot[]>([]); // 기본 봇 고르기용
  const load = useCallback(() => {
    fetch("/api/crew/bots").then((r) => r.json()).then((j) => { if (j?.ok) setBots(j.bots); }).catch(() => {});
    void api?.status().then((s) => setSt(s)).catch(() => {});
    fetch("/api/crew/bots/slack").then((r) => r.json()).then((j) => { if (j?.ok) { setDef(j.defaultBot); setSaved(j.allow ?? []); } }).catch(() => {});
  }, [api]);
  useEffect(() => { load(); const id = setInterval(() => { if (document.visibilityState === "visible") load(); }, 10_000); return () => clearInterval(id); }, [load]);
  if (!api || !st) return null; // 웹(데스크톱 아님)에선 연결 못 함 — 줄을 안 보임
  const connect = async () => {
    setBusy(true);
    try {
      const r = await api.connect({ app: appTok.trim(), bot: botTok.trim() });
      if (!r.ok) throw new Error(r.detail);
      setAppTok(""); setBotTok(""); setForm(false); load();
    } catch (e) { toast(t("bots.slack.failed", { why: String((e as Error)?.message ?? "") }), "error"); }
    finally { setBusy(false); }
  };
  const save = (body: Record<string, unknown>) => fetch("/api/crew/bots/slack", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "config", ...body }) })
    .then((r) => r.json()).then((j) => { if (!j?.ok) throw new Error(j?.error); setDef(j.defaultBot); setSaved(j.allow ?? []); return true; })
    .catch((e) => { toast(t("bots.slack.saveFailed") + (e?.message ? ` (${e.message})` : ""), "error"); return false; });
  const setDefault = (id: string) => void save({ defaultBot: id || null });
  const saveAllow = () => {
    if (allow === null) return;
    const ids = allow.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
    if (ids.join() === saved.join()) { setAllowText(null); return; }
    const sent = allow;
    void save({ allow: ids }).then((ok) => { if (ok) setAllowText((cur) => (cur === sent ? null : cur)); }); // 실패면 쓴 글 그대로, 보내는 동안 더 쓴 글도 그대로(리뷰)
  };
  const input = "h-7 w-full rounded-md border border-zinc-200 bg-transparent px-2 font-mono text-[11.5px] text-zinc-800 outline-none focus:ring-2 focus:ring-mustard-400/40 dark:border-zinc-700 dark:text-zinc-100";
  const link = "rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-mustard-700 transition hover:bg-mustard-500/10 dark:text-mustard-300";
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-w-0 items-start gap-1.5">
        <IconBrandSlack size={14} stroke={1.8} className={`mt-0.5 shrink-0 ${st.status === "on" ? "text-emerald-600 dark:text-emerald-400" : st.status === "error" ? "text-amber-500" : "text-zinc-400"}`} aria-hidden />
        <span className="min-w-0 flex-1 text-[12px] leading-snug">
          <span className="font-medium text-zinc-700 dark:text-zinc-200">Slack</span>{" "}
          <span className="text-zinc-500 dark:text-zinc-400">{!st.connected ? t("bots.slack.off") : st.status === "on" ? t("bots.slack.on", { team: st.team ?? "" }) : st.status === "error" ? t("bots.slack.error", { why: st.error ?? "" }) : t("bots.slack.connecting")}</span>
        </span>
        {st.connected
          ? <button type="button" className={link} onClick={() => void api.disconnect().then(load)}>{t("bots.slack.disconnect")}</button>
          : !form && <button type="button" className={link} onClick={() => setForm(true)}>{t("bots.slack.connect")}</button>}
      </div>
      {st.connected && (
        <label className="ml-5 flex min-w-0 items-center gap-1.5 text-[11.5px] text-zinc-500 dark:text-zinc-400">
          <span className="shrink-0">{t("bots.slack.default")}</span>
          <select value={def ?? ""} onChange={(e) => setDefault(e.target.value)} className="min-w-0 flex-1 rounded-md border border-zinc-200 bg-transparent px-1 py-0.5 text-[11.5px] text-zinc-700 dark:border-zinc-700 dark:text-zinc-200">
            <option value="">{t("bots.slack.noDefault")}</option>
            {bots.map((b) => <option key={b.id} value={b.id}>{botName(t, b)}</option>)}
          </select>
        </label>
      )}
      {st.connected && (
        <label className="ml-5 flex min-w-0 flex-wrap items-center gap-1.5 text-[11.5px] text-zinc-500 dark:text-zinc-400">
          <span>{t("bots.slack.allow")}</span>
          <input value={allow ?? saved.join(", ")} onChange={(e) => setAllowText(e.target.value)} onBlur={saveAllow}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); saveAllow(); } else if (e.key === "Escape" && !e.nativeEvent.isComposing) setAllowText(null); }}
            placeholder={t("bots.slack.allowAnyone")} title={t("bots.slack.allowHint")} spellCheck={false} autoComplete="off"
            className="min-w-[10rem] flex-1 rounded-md border border-zinc-200 bg-transparent px-1 py-0.5 font-mono text-[11.5px] text-zinc-700 outline-none focus:ring-2 focus:ring-mustard-400/40 dark:border-zinc-700 dark:text-zinc-200" />
        </label>
      )}
      {form && !st.connected && (
        <div className="ml-5 flex flex-col gap-1.5 rounded-lg border border-zinc-200 p-2 dark:border-zinc-700">
          <p className="whitespace-pre-line text-[11.5px] leading-relaxed text-zinc-500 dark:text-zinc-400">{t("bots.slack.howto")}</p>
          <input type="password" value={appTok} onChange={(e) => setAppTok(e.target.value)} placeholder="xapp-…" aria-label={t("bots.slack.appToken")} autoComplete="off" className={input} />
          <input type="password" value={botTok} onChange={(e) => setBotTok(e.target.value)} placeholder="xoxb-…" aria-label={t("bots.slack.botToken")} autoComplete="off" className={input} />
          <div className="flex items-center gap-1.5">
            <button type="button" disabled={busy || !appTok.trim() || !botTok.trim()} onClick={() => void connect()} className={`${link} disabled:opacity-40`}>{t("bots.slack.connect")}</button>
            <button type="button" onClick={() => { setForm(false); setAppTok(""); setBotTok(""); }} className="rounded-md px-1.5 py-0.5 text-[11.5px] text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800">{t("common.cancel")}</button>
          </div>
        </div>
      )}
    </div>
  );
}
