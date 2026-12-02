"use client";
// 새 봇 제안 카드(#1426 H10b) — 봇 Home Chat 노트(code "offer", text = 제안 id) 자리에 그림. 상태는 서버에서 읽음(기록엔 id만).
// [만들기] → 서버가 한 번만 만듦(이름이 겹치면 "이미 있음") → [열기]로 새 봇. [괜찮아요] → 닫힘.
import { useCallback, useEffect, useState } from "react";
import { IconRobot } from "@tabler/icons-react";
import { useT, useToast } from "@mustard/core";
import { OPEN_BOT_EVENT } from "@/components/workspace/WorkspaceTabs";

type Offer = { id: string; name: string; purpose: string; watches?: string; does?: string; reports?: string; state: "open" | "created" | "dismissed" | "nameTaken"; botId?: string };

export default function BotOfferCard({ root, id }: { root: string; id: string }) {
  const t = useT();
  const toast = useToast();
  const bot = root.split("/").filter(Boolean).pop() ?? "";
  const [offer, setOffer] = useState<Offer | null | undefined>(undefined); // undefined = 읽는 중, null = 없음
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    fetch(`/api/crew/bots/offers?bot=${encodeURIComponent(bot)}`).then((r) => r.json())
      .then((j) => setOffer(j?.ok ? (j.offers as Offer[]).find((o) => o.id === id) ?? null : null)).catch(() => setOffer(null));
  }, [bot, id]);
  useEffect(() => { load(); }, [load]);
  const decide = async (op: "create" | "dismiss") => {
    setBusy(true);
    try {
      const j = await fetch("/api/crew/bots/offers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bot, op, id }) }).then((r) => r.json());
      if (!j?.ok) throw new Error(j?.error);
      setOffer(j.offer);
    } catch { toast(t("bots.offer.failed"), "error"); load(); } // 다른 창에서 이미 정했으면 다시 읽어 그 상태로
    finally { setBusy(false); }
  };
  if (offer === undefined) return null;
  const btn = "rounded-md px-2 py-0.5 text-[11.5px] font-medium transition disabled:opacity-50"; // 둘러보기 제안 카드 버튼과 같은 모양
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-black/[.08] bg-zinc-50 px-3 py-2 dark:border-white/[.08] dark:bg-white/[.03]">
      <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-zinc-500 dark:text-zinc-400">
        <IconRobot size={14} stroke={1.8} className="shrink-0" aria-hidden />
        <span className="min-w-0 truncate">{t("bots.offer.title")}</span>
      </div>
      {!offer ? <p className="text-[12.5px] text-zinc-400 dark:text-zinc-500">{t("bots.offer.gone")}</p> : <>
        <p className="text-[13px] font-medium text-zinc-800 [overflow-wrap:anywhere] dark:text-zinc-100">{offer.name}</p>
        <p className="whitespace-pre-wrap text-[12.5px] text-zinc-600 [overflow-wrap:anywhere] dark:text-zinc-300">{offer.purpose}</p>
        {([["watches", offer.watches], ["does", offer.does], ["reports", offer.reports]] as const).map(([k, v]) => v && (
          <p key={k} className="whitespace-pre-wrap text-[12px] text-zinc-500 [overflow-wrap:anywhere] dark:text-zinc-400"><span className="font-medium">{t(`bots.offer.${k}`)}</span> {v}</p>
        ))}
        {offer.state === "open" ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button type="button" disabled={busy} onClick={() => void decide("create")} className={`${btn} text-mustard-700 hover:bg-mustard-500/10 dark:text-mustard-300`}>{t("bots.offer.create")}</button>
            <button type="button" disabled={busy} onClick={() => void decide("dismiss")} className={`${btn} text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800`}>{t("bots.offer.dismiss")}</button>
            <span className="text-[11px] text-zinc-400 dark:text-zinc-500">{t("bots.offer.hint")}</span>
          </div>
        ) : offer.state === "created" ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[12px] text-zinc-500 dark:text-zinc-400">
            {t("bots.offer.created")}
            {offer.botId && <button type="button" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_BOT_EVENT, { detail: offer.botId }))} className={`${btn} text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800`}>{t("bots.offer.open")}</button>}
          </div>
        ) : offer.state === "nameTaken" ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[12px] text-amber-600 dark:text-amber-400">
            {t("bots.offer.nameTaken")}
            <button type="button" disabled={busy} onClick={() => void decide("dismiss")} className={`${btn} text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800`}>{t("bots.offer.dismiss")}</button>
          </div>
        ) : <p className="text-[12px] text-zinc-400 dark:text-zinc-500">{t("bots.offer.dismissed")}</p>}
      </>}
    </div>
  );
}
