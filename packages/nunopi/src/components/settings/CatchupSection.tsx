"use client";
// 설정 > 캐치업(#1049·#1062) — 카테고리별 [표시][분석]. 표시 끔 = 창에서 숨김(분석된 것도), 분석 끔 = 새로 분석 안 함. Diff 분석은 Git 자동 설명과 같은 키.
import { IconX } from "@tabler/icons-react";
import { useSetting, setSetting, GKEYS, GIT_DEFAULTS, CUKEYS, CATCHUP_DEFAULTS, useT } from "@mustard/core";
import Changed from "./Changed";
import type { ModeProviders } from "../../lib/modeProviders";
import { Switch } from "./settingsControls";
import AiPick from "./AiPick";

// 카테고리 → [프로바이더 키, 모델 키](#1062)
const AI_KEYS: Record<string, [string, string]> = {
  explain: [CUKEYS.explainProvider, CUKEYS.explainModel],
  diff: [CUKEYS.diffProvider, CUKEYS.diffModel],
  session: [CUKEYS.sessionsProvider, CUKEYS.sessionsModel],
  chat: [CUKEYS.chatProvider, CUKEYS.chatModel], // #1081 질문 화면
};

const ROW_NAME: Record<string, string> = { explain: "settings.catchupExplain", diff: "settings.catchupDiff", session: "settings.catchupSessions", chat: "settings.catchupChat" };

export default function CatchupSection({ modeProviders }: { modeProviders: ModeProviders }) {
  const t = useT();
  const gAutoExplain = useSetting<boolean>(GKEYS.autoExplainCommits, GIT_DEFAULTS.autoExplainCommits); // #1054
  const cuOn = useSetting<boolean>(CUKEYS.enabled, CATCHUP_DEFAULTS.enabled);
  const cu = {
    explainShow: useSetting<boolean>(CUKEYS.explainShow, CATCHUP_DEFAULTS.explainShow), explainAnalyze: useSetting<boolean>(CUKEYS.explainAnalyze, CATCHUP_DEFAULTS.explainAnalyze),
    diffShow: useSetting<boolean>(CUKEYS.diffShow, CATCHUP_DEFAULTS.diffShow),
    beginner: useSetting<boolean>(CUKEYS.beginner, CATCHUP_DEFAULTS.beginner), // #1359
    sessionsShow: useSetting<boolean>(CUKEYS.sessionsShow, CATCHUP_DEFAULTS.sessionsShow), sessionsAnalyze: useSetting<boolean>(CUKEYS.sessionsAnalyze, CATCHUP_DEFAULTS.sessionsAnalyze),
    chatCards: useSetting<boolean>(CUKEYS.chatCards, CATCHUP_DEFAULTS.chatCards), // #1081
  };
  const knownTerms = useSetting<string[]>(CUKEYS.knownTerms, []); // #1359 해설 칩에서 '이미 알아요'로 고른 말
  return (
    <section id="set-catchup" className="scroll-mt-4 space-y-4 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      {/* 캐치업 전체 — 끄면 패널·분석 전부 중지, 아래 카테고리는 꺼진 채 잠김(값은 보존 → 다시 켜면 그대로) */}
      <div className="flex items-center justify-between gap-3 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div className="min-w-0">
          <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.catchupEnabled")}<Changed name="settings.catchupEnabled" /></span>
          <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.catchupEnabledDesc")}</p>
        </div>
        <Switch on={cuOn} label={t("settings.catchupEnabled")} onChange={() => setSetting(CUKEYS.enabled, !cuOn)} />
      </div>
      <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.catchupDesc")}</p>
      {([
        { id: "explain", label: t("settings.catchupExplain"), desc: t("settings.catchupExplainDesc"), show: [CUKEYS.explainShow, cu.explainShow], analyze: [CUKEYS.explainAnalyze, cu.explainAnalyze] },
        { id: "diff", label: t("settings.catchupDiff"), desc: t("settings.catchupDiffDesc"), show: [CUKEYS.diffShow, cu.diffShow], analyze: [GKEYS.autoExplainCommits, gAutoExplain] },
        { id: "session", label: t("settings.catchupSessions"), desc: t("settings.catchupSessionsDesc"), show: [CUKEYS.sessionsShow, cu.sessionsShow], analyze: [CUKEYS.sessionsAnalyze, cu.sessionsAnalyze] },
        // #1081 질문 화면 — AI·모델 + 카드 추가 칩(표시/분석 대신 스위치 하나)
        { id: "chat", label: t("settings.catchupChat"), desc: t("settings.catchupChatDesc"), toggles: [["cards", t("settings.catchupChatCards"), [CUKEYS.chatCards, cu.chatCards]]] },
      ] as { id: string; label: string; desc: string; show?: [string, boolean]; analyze?: [string, boolean]; toggles?: [string, string, [string, boolean]][] }[]).map((row) => (
        <div key={row.id} className={`flex items-center justify-between gap-3 ${cuOn ? "" : "opacity-50"}`}>
          <div className="min-w-0">
            <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{row.label}<Changed name={ROW_NAME[row.id]} /></span>
            <p className="text-xs text-zinc-400 dark:text-zinc-500">{row.desc}</p>
            {/* 카테고리별 AI(#1062) — 용어는 해설·명령어 응답에서 모아서 따로 없음 */}
            {AI_KEYS[row.id] && <AiPick label={row.label} pKey={AI_KEYS[row.id][0]} mKey={AI_KEYS[row.id][1]} modeProviders={modeProviders} disabled={!cuOn} />}
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {(row.toggles ?? [["show", t("settings.catchupShow"), row.show!], ["analyze", t("settings.catchupAnalyze"), row.analyze!]]).map(([k, cap, [key, stored]]) => { const on = cuOn && stored; return (
              <div key={k} className="flex flex-col items-center gap-1">
                <span className="text-[10px] font-medium text-zinc-400 dark:text-zinc-500">{cap}</span>
                <Switch on={on} label={`${row.label} ${cap}`} disabled={!cuOn} dim={false} onChange={() => setSetting(key, !stored)} />
              </div>
            ); })}
          </div>
        </div>
      ))}
      {/* #1359 해설 용어 — 초보면 커밋·PR 같은 기본 말도 풀이, 아는 용어는 해설에 다시 안 나옴 */}
      <div className={`flex items-center justify-between gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800 ${cuOn ? "" : "opacity-50"}`}>
        <div className="min-w-0">
          <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.catchupBeginner")}<Changed name="settings.catchupBeginner" /></span>
          <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.catchupBeginnerDesc")}</p>
        </div>
        <Switch on={cuOn && cu.beginner} label={t("settings.catchupBeginner")} disabled={!cuOn} dim={false} onChange={() => setSetting(CUKEYS.beginner, !cu.beginner)} />
      </div>
      <div className={cuOn ? "" : "opacity-50"}>
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.catchupKnown")}</span>
        <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.catchupKnownDesc")}</p>
        {knownTerms.length ? (
          <div className="mt-2 flex flex-wrap gap-1">
            {knownTerms.map((k) => (
              <span key={k} className="inline-flex items-center gap-0.5 rounded-md bg-zinc-100 py-0.5 pl-1.5 pr-0.5 text-[11px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                {k}
                <button type="button" onClick={() => setSetting(CUKEYS.knownTerms, knownTerms.filter((x) => x !== k))} aria-label={t("settings.catchupKnownRemove", { term: k })}
                  className="rounded p-0.5 text-zinc-400 transition hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-700 dark:hover:text-zinc-200"><IconX size={11} stroke={2} aria-hidden /></button>
              </span>
            ))}
          </div>
        ) : <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">{t("settings.catchupKnownEmpty")}</p>}
      </div>
    </section>
  );
}
