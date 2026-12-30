"use client";
// 설정 > nunopi 학습 모듈(#924·#985) — 켜기, 모드별 AI·모델, 카드 애니메이션
import { IconSparkles, IconChevronDown } from "@tabler/icons-react";
import { type AgentProviderKind, useT } from "@mustard/core";
import { PROVIDER_CATALOG } from "../../lib/agent/catalog";
import { type LearnProviderMode, type ModeModels, type ModeProviders, LEARN_PROVIDER_MODES, resolveModeModel, resolveModeProvider } from "../../lib/modeProviders";
import { Switch } from "./settingsControls";
import { useModelLists } from "./modelLists";

export default function LearningSection({ showLearning, cardFlyAnimation, onCardFlyAnimationChange, modeProviders, onModeProviderChange, modeModels, onModeModelChange, nunopiEnabled, onNunopiEnabledChange }: {
  showLearning: boolean; cardFlyAnimation: boolean; onCardFlyAnimationChange?: (next: boolean) => void;
  modeProviders: ModeProviders; onModeProviderChange?: (mode: LearnProviderMode | "default", id: AgentProviderKind | undefined) => void;
  modeModels: ModeModels; onModeModelChange?: (mode: LearnProviderMode | "default", model: string | undefined) => void;
  nunopiEnabled?: boolean; onNunopiEnabledChange?: (on: boolean) => void;
}) {
  const t = useT();
  const usedProviders = [...new Set((["default", ...LEARN_PROVIDER_MODES] as const).map((m) => resolveModeProvider(modeProviders, m)))].sort().join(",");
  const modelLists = useModelLists(showLearning && onModeModelChange ? usedProviders : "");
  return (
    <section id="set-nunopi" className="scroll-mt-4 space-y-3 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <span className="flex items-center gap-1.5 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            <IconSparkles size={15} stroke={1.75} className="text-mustard-500" aria-hidden /> nunopi
          </span>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400 dark:text-zinc-500">{t("onboarding.nunopiDesc")}</p>
        </div>
        <Switch on={!!nunopiEnabled} label={t("settings.nunopiModule")} onChange={() => onNunopiEnabledChange?.(!nunopiEnabled)} />
      </div>
      <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.nunopiModuleApply")}</p>
      {/* 학습 provider(#985) — 기본 + 모드별 덮어쓰기. 모드 "" = 기본값 따라감. */}
      {showLearning && onModeProviderChange && (
        <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">{t("settings.learnProviders")}</h4>
          <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.learnProvidersHint")}</p>
          {(["default", ...LEARN_PROVIDER_MODES] as const).map((m) => {
            const label = m === "default" ? t("settings.learnProviderDefault") : t(`mode.${m}`);
            // 모델 칸(#987): 기본 따라가는 행은 비활성 + 기본 행 모델 표시. 직접 고른 행만 선택.
            const rowProvider = resolveModeProvider(modeProviders, m);
            const follows = m !== "default" && !modeProviders[m];
            const list = modelLists[rowProvider];
            const listed = typeof list === "object" ? list : undefined;
            const saved = follows ? undefined : modeModels[m];
            const modelName = (id: string | undefined) => {
              const hit = listed?.models.find((x) => x.id === id);
              return hit ? hit.label + (hit.latest ? ` (${t("settings.modelLatest")})` : "") : id ?? "";
            };
            const defaultName = modelName(listed?.defaultModel) || "…";
            return (
              <div key={m} className="flex items-center justify-between gap-3">
                <span className={`min-w-0 text-sm ${m === "default" ? "font-medium text-zinc-800 dark:text-zinc-100" : "text-zinc-700 dark:text-zinc-300"}`}>{label}</span>
                <div className="flex shrink-0 gap-2">
                <div className="relative w-48">
                  <select
                    value={m === "default" ? resolveModeProvider(modeProviders, "default") : (modeProviders[m] ?? "")}
                    onChange={(e) => onModeProviderChange(m, (e.target.value || undefined) as AgentProviderKind | undefined)}
                    aria-label={label}
                    className="w-full appearance-none rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-1.5 pr-9 text-sm text-zinc-900 outline-none transition focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-500"
                  >
                    {m !== "default" && (
                      <option value="">{t("settings.followDefault", { name: t(`provider.${resolveModeProvider(modeProviders, "default")}`) })}</option>
                    )}
                    {PROVIDER_CATALOG.map((p) => (
                      <option key={p.id} value={p.id}>{t(`provider.${p.id}`)}</option>
                    ))}
                  </select>
                  <IconChevronDown size={16} stroke={2} aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
                </div>
                {onModeModelChange && (
                <div className="relative w-52">
                  <select
                    value={follows ? "" : (saved ?? "")}
                    disabled={follows}
                    onChange={(e) => onModeModelChange(m, e.target.value || undefined)}
                    aria-label={`${label} ${t("settings.model")}`}
                    className="w-full appearance-none rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-1.5 pr-9 text-sm text-zinc-900 outline-none transition focus:border-zinc-400 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-500"
                  >
                    {follows ? (
                      <option value="">{t("settings.followDefault", { name: modelName(resolveModeModel(modeProviders, modeModels, "default")) || defaultName })}</option>
                    ) : (
                      <option value="">{list === "loading" ? t("settings.modelLoading") : t("settings.defaultModel", { name: defaultName })}</option>
                    )}
                    {!follows && listed?.models.map((x) => (
                      <option key={x.id} value={x.id}>{x.label}{x.latest ? ` (${t("settings.modelLatest")})` : ""}</option>
                    ))}
                    {/* 목록에 없는 저장값(목록 실패·모델 단종)도 값 유지 */}
                    {!follows && saved && !listed?.models.some((x) => x.id === saved) && <option value={saved}>{saved}</option>}
                  </select>
                  <IconChevronDown size={16} stroke={2} aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
                </div>
                )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {/* nunopi UI — 학습 UI 옵션(카드 애니 등). nunopi 켜짐 + 학습노출 시. */}
      {showLearning && onCardFlyAnimationChange && (
        <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">UI</h4>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.cardFlyAnimation")}</span>
              <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.cardFlyAnimationDesc")}</p>
            </div>
            <Switch on={cardFlyAnimation} label={t("settings.cardFlyAnimation")} onChange={() => onCardFlyAnimationChange?.(!cardFlyAnimation)} />
          </div>
        </div>
      )}
    </section>
  );
}
