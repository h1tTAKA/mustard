"use client";
// 봇 파일 창(#1422 H9) — 내보내기: 기억 포함 고르기 → `<이름>.mustard-bot.json` 저장(비밀처럼 보이는 줄은 빠짐).
// 가져오기: 파일 고르기 → 검토(이름·임무·자동화·기억, 플래그 "플래그 없음 ≠ 안전") → 실행 AI 고르기 → 만들기. 받은 자동화는 전부 꺼진 채.
import { useEffect, useRef, useState } from "react";
import { IconAlertTriangle, IconLoader2 } from "@tabler/icons-react";
import { useT, useToast } from "@mustard/core";
import type { Provider } from "@/components/workspace/ChatComposer";
import AgentModelPicker from "./AgentModelPicker";
import type { Bot } from "./useBots";

type Flag = { kind: string; where: string; line: number };
type Preview = { summary: { name: string; mission: string; aboutLines: number; automations: string[]; skills?: string[]; memoryLines: number; topics: number }; flags: Flag[]; dropped: string[] };
const BTN = "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition disabled:opacity-50";

function Shell({ title, onClose, busy, children }: { title: string; onClose: () => void; busy: boolean; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [busy, onClose]);
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center p-4 pt-[12vh]">
      <div className="absolute inset-0 bg-black/40 dark:bg-black/50" onClick={() => { if (!busy) onClose(); }} aria-hidden />
      <div role="dialog" aria-modal="true" aria-label={title} className="relative flex max-h-[76vh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-2xl ring-1 ring-black/5 dark:border-white/10 dark:bg-[#14151c] dark:ring-white/5">
        <h2 className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-50">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function BotExportDialog({ bot, name, onClose }: { bot: Bot; name: string; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [memory, setMemory] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const j = await fetch(`/api/crew/bots/pack?bot=${encodeURIComponent(bot.id)}${memory ? "&memory=1" : ""}`).then((r) => r.json());
      if (!j?.ok) throw new Error(j?.error);
      const url = URL.createObjectURL(new Blob([JSON.stringify(j.pack)], { type: "application/json" }) /* 서버가 잰 크기 그대로(들여쓰면 1MB를 넘어 못 가져올 수 있음, 리뷰) */);
      const a = document.createElement("a");
      a.href = url; a.download = j.file; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast(`${j.removed ? t("bots.pack.savedRemoved", { n: j.removed }) : t("bots.pack.saved")}${j.skillsLeft ? ` · ${t("bots.pack.skillsLeft", { n: j.skillsLeft })}` : ""}`, "success"); // #1428 스킬이 커서 다 못 담으면 같이 알림
      onClose();
    } catch (e) { toast(t("bots.pack.failed", { why: String((e as Error)?.message ?? e) }), "error"); }
    finally { setBusy(false); }
  };
  return (
    <Shell title={t("bots.pack.exportTitle", { name })} onClose={onClose} busy={busy}>
      <p className="text-[12.5px] leading-relaxed text-zinc-600 dark:text-zinc-300">{t("bots.pack.exportHint")}</p>
      <label className="flex items-start gap-2 text-[12.5px] text-zinc-700 dark:text-zinc-200">
        <input type="checkbox" checked={memory} onChange={(e) => setMemory(e.target.checked)} className="mt-0.5" />
        <span>{t("bots.pack.withMemory")}<span className="block text-[11.5px] text-zinc-400 dark:text-zinc-500">{t("bots.pack.withMemoryHint")}</span></span>
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={busy} className={`${BTN} text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800`}>{t("common.cancel")}</button>
        <button type="button" onClick={() => void save()} disabled={busy} className={`${BTN} bg-mustard-500 text-brown-900 hover:bg-mustard-400`}>{busy && <IconLoader2 size={14} className="animate-spin" aria-hidden />}{t("bots.pack.save")}</button>
      </div>
    </Shell>
  );
}

export function BotImportDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const t = useT();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState<string | null>(null);
  const [prev, setPrev] = useState<Preview | null>(null);
  const [provider, setProvider] = useState<Provider>("claude-code");
  const [model, setModel] = useState("");
  const [hasAgent, setHasAgent] = useState<boolean | null>(null); // 고르는 칸이 확인을 마칠 때까지 만들기 막음(리뷰)
  const [busy, setBusy] = useState(false);
  const post = (body: Record<string, unknown>) => fetch("/api/crew/bots/pack", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 1_000_000) { toast(t("bots.pack.failed", { why: t("bots.pack.tooBig") }), "error"); return; }
    setBusy(true);
    try {
      const raw = await f.text();
      const j = await post({ op: "preview", pack: raw });
      if (!j?.ok) throw new Error(j?.error);
      setText(raw); setPrev(j);
    } catch (e) { toast(t("bots.pack.failed", { why: String((e as Error)?.message ?? e) }), "error"); }
    finally { setBusy(false); }
  };
  const create = async () => {
    if (!text) return;
    setBusy(true);
    try {
      const j = await post({ op: "import", pack: text, provider, ...(model ? { model } : {}) });
      if (!j?.ok) throw new Error(j?.error);
      toast(j.skipped ? t("bots.pack.importedSkipped", { n: j.skipped }) : t("bots.pack.imported"), "success");
      onCreated(j.id);
    } catch (e) { toast(t("bots.pack.failed", { why: String((e as Error)?.message ?? e) }), "error"); }
    finally { setBusy(false); }
  };
  const s = prev?.summary;
  return (
    <Shell title={t("bots.pack.importTitle")} onClose={onClose} busy={busy}>
      <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void pick(f); }} /> {/* 같은 파일을 다시 골라도 되게 */}
      {!s ? (
        <>
          <p className="text-[12.5px] leading-relaxed text-zinc-600 dark:text-zinc-300">{t("bots.pack.importHint")}</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={busy} className={`${BTN} text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800`}>{t("common.cancel")}</button>
            <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className={`${BTN} bg-mustard-500 text-brown-900 hover:bg-mustard-400`}>{busy && <IconLoader2 size={14} className="animate-spin" aria-hidden />}{t("bots.pack.chooseFile")}</button>
          </div>
        </>
      ) : (
        <>
          <dl className="grid grid-cols-[76px_1fr] gap-x-2 gap-y-1 text-[12px]">
            <dt className="text-zinc-400 dark:text-zinc-500">{t("bots.pack.name")}</dt><dd className="min-w-0 truncate font-medium text-zinc-800 dark:text-zinc-100">{s.name}</dd>
            <dt className="text-zinc-400 dark:text-zinc-500">{t("bots.pack.mission")}</dt><dd className="line-clamp-3 min-w-0 text-zinc-700 [overflow-wrap:anywhere] dark:text-zinc-200">{s.mission}</dd>
            <dt className="text-zinc-400 dark:text-zinc-500">ABOUT.md</dt><dd className="text-zinc-700 dark:text-zinc-200">{t("bots.pack.lines", { n: s.aboutLines })}</dd>
            <dt className="text-zinc-400 dark:text-zinc-500">{t("bots.pack.automations")}</dt><dd className="min-w-0 text-zinc-700 [overflow-wrap:anywhere] dark:text-zinc-200">{s.automations.length ? `${s.automations.join(", ")} — ${t("bots.pack.autoOff")}` : "—"}</dd>
            <dt className="text-zinc-400 dark:text-zinc-500">{t("bots.pack.skills")}</dt><dd className="min-w-0 text-zinc-700 [overflow-wrap:anywhere] dark:text-zinc-200">{s.skills?.length ? s.skills.join(", ") : "—"}</dd>
            <dt className="text-zinc-400 dark:text-zinc-500">{t("bots.pack.memory")}</dt><dd className="text-zinc-700 dark:text-zinc-200">{s.memoryLines || s.topics ? t("bots.pack.memoryOf", { lines: s.memoryLines, topics: s.topics }) : "—"}</dd>
          </dl>
          {prev.flags.length > 0 && (
            <div className="flex flex-col gap-1 rounded-lg border border-amber-500/30 bg-amber-500/[.06] px-3 py-2">
              {prev.flags.slice(0, 8).map((f, i) => (
                <div key={i} className="flex items-start gap-1.5 text-[11.5px] text-zinc-700 dark:text-zinc-200"><IconAlertTriangle size={13} stroke={2} className="mt-0.5 shrink-0 text-amber-500" aria-hidden />{t(`bots.pack.flag.${f.kind}`)} <span className="text-zinc-400 dark:text-zinc-500">({f.where}:{f.line})</span></div>
              ))}
              {prev.flags.length > 8 && <div className="text-[11.5px] text-zinc-500">{t("bots.pack.moreFlags", { n: prev.flags.length - 8 })}</div>}
            </div>
          )}
          <p className="text-[11.5px] text-zinc-400 dark:text-zinc-500">{t("bots.pack.noFlagNotSafe")}{prev.dropped.length ? ` ${t("bots.pack.dropped", { keys: prev.dropped.join(", ") })}` : ""}</p>
          <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-zinc-500 dark:text-zinc-400">
            <span>{t("bots.new.runsOn")}</span>
            <AgentModelPicker provider={provider} model={model} onChange={(p, m) => { setProvider(p); setModel(m); }} onAvailable={setHasAgent} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={busy} className={`${BTN} text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800`}>{t("common.cancel")}</button>
            <button type="button" onClick={() => void create()} disabled={busy || hasAgent !== true} className={`${BTN} bg-mustard-500 text-brown-900 hover:bg-mustard-400`}>{busy && <IconLoader2 size={14} className="animate-spin" aria-hidden />}{t("bots.pack.create")}</button>
          </div>
        </>
      )}
    </Shell>
  );
}
