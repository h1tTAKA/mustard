"use client";
// AI·모델 고르기 한 줄(캐치업 카테고리·아키텍처·PR 에이전트 리뷰 공용) — "" = 워크스페이스 기본 AI / 그 AI 기본 모델
import { IconChevronDown } from "@tabler/icons-react";
import { type AgentProviderKind, useSetting, setSetting, useT } from "@mustard/core";
import { PROVIDER_CATALOG } from "../../lib/agent/catalog";
import { type ModeProviders, resolveModeProvider } from "../../lib/modeProviders";
import { useModelLists } from "./modelLists";

export default function AiPick({ label, pKey, mKey, modeProviders, disabled = false }: { label: string; pKey: string; mKey: string; modeProviders: ModeProviders; disabled?: boolean }) {
  const t = useT();
  const pVal = useSetting<string>(pKey, ""), mVal = useSetting<string>(mKey, "");
  const eff = (pVal || resolveModeProvider(modeProviders, "default")) as AgentProviderKind;
  const list = useModelLists(eff)[eff], listed = typeof list === "object" ? list : undefined;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      <div className="relative w-52">
        <select value={pVal} onChange={(e) => { setSetting(pKey, e.target.value); setSetting(mKey, ""); }} disabled={disabled}
          aria-label={`${label} ${t("settings.catchupProvider")}`}
          className="w-full appearance-none rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 pr-8 text-xs text-zinc-900 outline-none transition focus:border-zinc-400 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-500">
          <option value="">{t("settings.catchupProviderDefault")}</option>
          {PROVIDER_CATALOG.map((p) => (<option key={p.id} value={p.id}>{t(`provider.${p.id}`)}</option>))}
        </select>
        <IconChevronDown size={14} stroke={2} aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
      </div>
      {/* 모델 — "" = 그 AI 기본 모델. 목록은 /api/agent/models(학습모듈 모델 선택과 같은 캐시) */}
      <div className="relative w-52">
        <select value={mVal} onChange={(e) => setSetting(mKey, e.target.value)} disabled={disabled || !listed}
          aria-label={`${label} ${t("settings.catchupModel")}`}
          className="w-full appearance-none rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 pr-8 text-xs text-zinc-900 outline-none transition focus:border-zinc-400 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-500">
          <option value="">{list === "loading" ? "…" : t("settings.catchupModelDefault", { name: listed?.models.find((x) => x.id === listed.defaultModel)?.label ?? listed?.defaultModel ?? "" })}</option>
          {listed?.models.map((m) => (<option key={m.id} value={m.id}>{m.label}{m.latest ? ` (${t("settings.modelLatest")})` : ""}</option>))}
        </select>
        <IconChevronDown size={14} stroke={2} aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
      </div>
    </div>
  );
}
