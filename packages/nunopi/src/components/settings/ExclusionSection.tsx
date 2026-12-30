"use client";
// 설정 > 학습 제외 목록 — 카드에서 뺀 용어를 다시 넣기
import { type AnalyzeMode, useT } from "@mustard/core";
import { XIcon } from "../learning/icons";

// 제외 그룹 1개(코드 토큰 / IT 용어) — 칩 + ✕ 해제.
function ExclusionGroup({
  label,
  items,
  onRemove,
}: {
  label: string;
  items: string[];
  onRemove: (text: string) => void;
}) {
  const t = useT();
  return (
    <div className="space-y-1.5">
      <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
        {label} ({items.length})
      </span>
      {items.length === 0 ? (
        <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.excludeEmpty")}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {items.map((text) => (
            <span
              key={text}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
            >
              <code className="font-mono">{text}</code>
              <button
                type="button"
                onClick={() => onRemove(text)}
                className="text-zinc-400 transition hover:text-red-500 dark:text-zinc-500 dark:hover:text-red-400"
                title={t("settings.unexclude")}
                aria-label={t("settings.unexcludeFor", { name: text })}
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ExclusionSection({ excludedTerms, onRemoveExclusion }: { excludedTerms: string[]; onRemoveExclusion?: (mode: AnalyzeMode, text: string) => void }) {
  const t = useT();
  return (
    <section className="space-y-3 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
        {t("settings.exclude")}
      </h3>
      <p className="text-xs text-zinc-400 dark:text-zinc-500">
        {t("settings.excludeHint")}
      </p>
      <ExclusionGroup
        label={t("settings.excludeTerm")}
        items={excludedTerms}
        onRemove={(text) => onRemoveExclusion?.("text", text)}
      />
    </section>
  );
}
