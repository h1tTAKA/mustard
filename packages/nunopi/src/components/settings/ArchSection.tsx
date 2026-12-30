"use client";
// 설정 > 아키텍처(#1322) — 분석 AI·모델, 설명 깊이(보일 것 + 처음 분석 기본), 코드 그래프 파일 수
import { useState, useEffect } from "react";
import { IconChevronDown } from "@tabler/icons-react";
import { useSetting, setSetting, ARCHKEYS, ARCH_DEFAULTS, ARCH_DEPTHS, archDepthsOf, archDefaultOf, useT } from "@mustard/core";
import Changed from "./Changed";
import type { ModeProviders } from "../../lib/modeProviders";
import { Switch } from "./settingsControls";
import AiPick from "./AiPick";

export default function ArchSection({ modeProviders }: { modeProviders: ModeProviders }) {
  const t = useT();
  const archDepthsRaw = useSetting<string>(ARCHKEYS.depths, ARCH_DEFAULTS.depths);          // #1322
  const archDefRaw = useSetting<string>(ARCHKEYS.defaultDepth, ARCH_DEFAULTS.defaultDepth);
  const archTourCode = useSetting<boolean>(ARCHKEYS.tourOpenCode, ARCH_DEFAULTS.tourOpenCode);
  // #1338 코드 그래프 파일 수 상한 — 서버 파일이 기준이라 API로 읽고 씀(단독 앱엔 라우트가 없으면 칸을 숨김)
  const [graphLimit, setGraphLimit] = useState<{ v: number; min: number; max: number } | null>(null);
  const [graphLimitDraft, setGraphLimitDraft] = useState<string | null>(null);
  useEffect(() => {
    if (graphLimit) return;
    let alive = true;
    fetch("/api/repo/codegraph/limit").then((r) => (r.ok ? r.json() : null)).then((j) => { if (alive && j?.ok) setGraphLimit({ v: j.maxFiles, min: j.min, max: j.max }); }).catch(() => {});
    return () => { alive = false; };
  }, [graphLimit]);
  const commitGraphLimit = () => {
    if (graphLimitDraft === null || !graphLimit) return;
    const n = Number(graphLimitDraft);
    setGraphLimitDraft(null);
    if (!graphLimitDraft.trim() || !Number.isFinite(n)) return;
    void fetch("/api/repo/codegraph/limit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ maxFiles: n }) })
      .then((r) => r.json()).then((j) => { if (j?.ok) setGraphLimit((g) => (g ? { ...g, v: j.maxFiles } : g)); }).catch(() => {});
  };
  const shown = archDepthsOf(archDepthsRaw), def = archDefaultOf(archDefRaw, shown);
  return (
    <section id="set-arch" className="scroll-mt-4 space-y-4 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      <div>
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.archAi")}<Changed name="settings.archAi" /></span>
        <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.archAiDesc")}</p>
        <AiPick label={t("settings.archAi")} pKey={ARCHKEYS.provider} mKey={ARCHKEYS.model} modeProviders={modeProviders} />
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-zinc-100 pt-4 dark:border-zinc-800">
        <div className="min-w-0">
          <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.archDepths")}<Changed name="settings.archDepths" /></span>
          <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.archDepthsDesc")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {ARCH_DEPTHS.map((d) => { const on = shown.includes(d), last = on && shown.length === 1; return (
            <div key={d} className="flex flex-col items-center gap-1">
              <span className="text-[10px] font-medium text-zinc-400 dark:text-zinc-500">{t(`graph.depth.${d}`)}</span>
              <Switch on={on} label={`${t("settings.archDepths")} ${t(`graph.depth.${d}`)}`} disabled={last} onChange={() => setSetting(ARCHKEYS.depths, ARCH_DEPTHS.filter((x) => (x === d ? !on : shown.includes(x))).join(","))} />
            </div>
          ); })}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-zinc-100 pt-4 dark:border-zinc-800">
        <div className="min-w-0">
          <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.archDefaultDepth")}<Changed name="settings.archDefaultDepth" /></span>
          <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.archDefaultDepthDesc")}</p>
        </div>
        <div className="relative w-40 shrink-0">
          <select value={def} onChange={(e) => setSetting(ARCHKEYS.defaultDepth, e.target.value)} aria-label={t("settings.archDefaultDepth")}
            className="w-full appearance-none rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 pr-8 text-xs text-zinc-900 outline-none transition focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-500">
            {shown.map((d) => <option key={d} value={d}>{t(`graph.depth.${d}`)}</option>)}
          </select>
          <IconChevronDown size={14} stroke={2} aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-zinc-100 pt-4 dark:border-zinc-800">
        <div className="min-w-0">
          <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.archTourOpenCode")}<Changed name="settings.archTourOpenCode" /></span>
          <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.archTourOpenCodeDesc")}</p>
        </div>
        <Switch on={archTourCode} label={t("settings.archTourOpenCode")} onChange={() => setSetting(ARCHKEYS.tourOpenCode, !archTourCode)} />
      </div>
      {graphLimit && (
        <div className="flex items-center justify-between gap-3 border-t border-zinc-100 pt-4 dark:border-zinc-800">
          <div className="min-w-0">
            <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.graphLimit")}</span>
            <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.graphLimitDesc")}</p>
          </div>
          <input type="number" min={graphLimit.min} max={graphLimit.max} step={1000} value={graphLimitDraft ?? graphLimit.v} aria-label={t("settings.graphLimit")}
            onChange={(e) => setGraphLimitDraft(e.target.value)} onBlur={commitGraphLimit} onKeyDown={(e) => { if (e.key === "Enter") commitGraphLimit(); }}
            className="w-32 shrink-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-sm text-zinc-900 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50" />
        </div>
      )}
    </section>
  );
}
