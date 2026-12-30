"use client";
// 설정 > 에이전트 — 처음 설정 다시 열기, 설치된 에이전트(감지되는 데스크톱만), 로컬 모델 주소, 옛 경로 칸
import type { ReactNode } from "react";
import { useT, openSetup } from "@mustard/core";
import type { AgentForm } from "./agentForm";
import AgentCatalogSection from "./AgentCatalogSection";

export default function AgentsSection({ form, workspaceSettings, agentLogo }: { form: AgentForm; workspaceSettings: boolean; agentLogo?: (id: string) => ReactNode }) {
  const t = useT();
  const { baseUrl, setBaseUrl, model, setModel, apiKey, setApiKey, claudeCliPath, setClaudeCliPath, codexCliPath, setCodexCliPath, openCodeCliPath, setOpenCodeCliPath, desktop, customPath, pathDirty, statusList, agentsDet, agentsChecking, refreshAgents, handleSave } = form;
  return (
    <section id="set-agents" className="scroll-mt-4 space-y-5 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      {/* #1503 처음 설정 다시 열기 — 설치·로그인을 그 자리에서 */}
      {workspaceSettings && !!desktop && (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("setup.reopen")}</span>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{t("setup.reopenDesc")}</p>
          </div>
          <button type="button" onClick={openSetup} className="shrink-0 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800">{t("setup.open")}</button>
        </div>
      )}

      {/* #1184 에이전트 — 기본 에이전트·권한·설치됨/설치 가능·줄마다 켜기·인자·경로 지정. 데스크톱(감지 있음)만 */}
      {statusList && (<>
        <AgentCatalogSection list={agentsDet} checking={agentsChecking} onRefresh={() => void refreshAgents(true)} agentLogo={agentLogo}
          paths={Object.fromEntries(Object.entries(customPath).map(([id, [value, set]]) => [id, { value, set, save: handleSave }]))}
          pathDirty={pathDirty} onRelaunch={desktop ? () => { void desktop.relaunch(); } : undefined} />
        <div className="border-t border-zinc-200 dark:border-zinc-800" />
      </>)}

      <div className="space-y-4">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        {t("provider.openai-compatible")}
      </h4>
      <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("provider.localLlmHint")}</p>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Endpoint URL
        </span>
        <input
          type="url"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)} onBlur={handleSave}
          placeholder="http://localhost:11434/v1"
          className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 outline-none transition focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-500"
        />
        <p className="text-xs text-zinc-400 dark:text-zinc-500">
          Ollama: http://localhost:11434/v1
        </p>
      </label>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          {t("settings.model")}
        </span>
        <input
          type="text"
          value={model}
          onChange={(e) => setModel(e.target.value)} onBlur={handleSave}
          placeholder="hermes-3"
          className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 outline-none transition focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-500"
        />
      </label>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          API Key{" "}
          <span className="text-zinc-400 dark:text-zinc-500">{t("settings.optional")}</span>
        </span>
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)} onBlur={handleSave}
          placeholder="sk-..."
          className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 outline-none transition focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-500"
        />
      </label>
      </div>

      {!statusList && (<>
      <div className="border-t border-zinc-200 dark:border-zinc-800" />

      <div className="space-y-4">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        Claude Agent
      </h4>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          {t("settings.cliPath")}{" "}
          <span className="text-zinc-400 dark:text-zinc-500">{t("settings.optional")}</span>
        </span>
        <input
          type="text"
          value={claudeCliPath}
          onChange={(e) => setClaudeCliPath(e.target.value)} onBlur={handleSave}
          placeholder="/usr/local/bin/claude"
          className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-mono text-zinc-900 outline-none transition focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-500"
        />
        <p className="text-xs text-zinc-400 dark:text-zinc-500">
          {t("settings.cliHint")}
        </p>
      </label>
      </div>

      <div className="border-t border-zinc-200 dark:border-zinc-800" />

      <div className="space-y-4">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        Codex Agent
      </h4>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          {t("settings.cliPath")}{" "}
          <span className="text-zinc-400 dark:text-zinc-500">{t("settings.optional")}</span>
        </span>
        <input
          type="text"
          value={codexCliPath}
          onChange={(e) => setCodexCliPath(e.target.value)} onBlur={handleSave}
          placeholder="/usr/local/bin/codex"
          className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-mono text-zinc-900 outline-none transition focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-500"
        />
        <p className="text-xs text-zinc-400 dark:text-zinc-500">
          {t("settings.cliHint")}
        </p>
      </label>
      </div>

      <div className="border-t border-zinc-200 dark:border-zinc-800" />

      <div className="space-y-4">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        {t("provider.opencode-agent")}
      </h4>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          {t("settings.cliPath")}{" "}
          <span className="text-zinc-400 dark:text-zinc-500">{t("settings.optional")}</span>
        </span>
        <input
          type="text"
          value={openCodeCliPath}
          onChange={(e) => setOpenCodeCliPath(e.target.value)} onBlur={handleSave}
          placeholder="/opt/homebrew/bin/opencode"
          className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-mono text-zinc-900 outline-none transition focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-500"
        />
        <p className="text-xs text-zinc-400 dark:text-zinc-500">
          {t("settings.cliHint")}
        </p>
      </label>
      </div>

      {/* 데스크톱 앱: 경로 변경은 런타임 서버 재기동이 필요 → 재시작 후 적용. */}
      {desktop && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 dark:border-amber-900/50 dark:bg-amber-950/20">
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {t("settings.cliPathRestartHint")}
          </p>
          <button
            type="button"
            onClick={() => { void desktop.relaunch(); }}
            className="shrink-0 rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-amber-700"
          >
            {t("settings.relaunchNow")}
          </button>
        </div>
      )}
      </>)}
    </section>
  );
}
