// 설정 이름(문구 키) ↔ 저장 키(#1507) — 줄마다의 "바꿈" 표시와 [바꾼 설정] 페이지가 같이 씀. 새 설정을 만들면 여기에 한 줄(빠지면 settingsKeys.check.ts가 실패).
// keys = 그 줄 하나가 바꾸는 저장 키 전부(옛 이름 포함 — 되돌릴 때 같이 지워야 옛 값이 살아나지 않음).
// 다른 곳에 저장되는 것(테마·언어·AI 주소·역할 권한·코드 그래프 상한·단축키)은 여기 없음.
import { TKEYS, BROWSER_KEYS, UPDATE_KEYS, AKEYS, CHATKEYS, VOICEKEYS, NKEYS, WKEYS, EKEYS, CKEYS, APKEYS, GKEYS, CUKEYS, ARCHKEYS } from "@mustard/core/settings";

// also = 다른 줄의 키인데 이 줄에서도 바꿀 수 있는 것 — 줄의 점·되돌리기에만 씀(모아 보기에는 제 줄로 한 번만).
export type KnownSetting = { section: string; label: string; keys: string[]; also?: string[] };
const of = (section: string, rows: Record<string, string | string[]>): KnownSetting[] => Object.entries(rows).map(([label, k]) => ({ section, label, keys: Array.isArray(k) ? k : [k] }));
export const KNOWN_SETTINGS: KnownSetting[] = [
  ...of("set-appearance", { "settings.themeMode": [APKEYS.themeMode, APKEYS.themeLight, APKEYS.themeDark], "settings.uiZoom": APKEYS.uiZoom, "settings.uiFont": APKEYS.uiFont }),
  ...of("set-notifications", { "settings.dockBadge": NKEYS.dockBadge, "settings.notifMaster": NKEYS.master, "settings.notifAgentDone": NKEYS.agentDone, "settings.notifAgentAsk": NKEYS.agentAsk, "settings.notifSuppress": NKEYS.suppressWhileWatching, "settings.notifSound": [NKEYS.sound, NKEYS.silent], "settings.notifVolume": NKEYS.volume }),
  ...of("set-confirm", { "settings.confirmSkipDelete": CKEYS.skipDelete, "settings.confirmSkipDeleteChat": CKEYS.skipDeleteChat, "settings.confirmSkipDeleteAuto": CKEYS.skipDeleteAuto, "settings.confirmSkipCloseTab": CKEYS.skipCloseTab, "settings.confirmCloseTerminal": CKEYS.confirmCloseTerminal }),
  ...of("set-update", { "update.auto": UPDATE_KEYS.auto }),
  ...of("set-terminal", {
    "settings.terminalTheme": [TKEYS.themeDark, TKEYS.themeLight, TKEYS.themeSeparateLight], "settings.termTheme.overrides": [TKEYS.colorOverridesDark, TKEYS.colorOverridesLight],
    "settings.terminalFontSize": TKEYS.fontSize, "settings.terminalShell": TKEYS.shell, "settings.terminalShellArgs": TKEYS.shellArgs, "settings.terminalFontFamily": TKEYS.fontFamily, "settings.terminalLineHeight": TKEYS.lineHeight,
    "settings.terminalCursorStyle": TKEYS.cursorStyle, "settings.terminalLinkTarget": TKEYS.linkTarget, "settings.terminalLinkClick": TKEYS.linkClick, "settings.terminalCursorBlink": TKEYS.cursorBlink,
    "settings.terminalCopyOnSelect": TKEYS.copyOnSelect, "settings.terminalCopyTrimGutter": TKEYS.copyTrimGutter, "settings.terminalRightClickPaste": TKEYS.rightClickPaste, "settings.terminalMiddleClickPaste": TKEYS.middleClickPaste,
    "settings.terminalFocusFollowsMouse": TKEYS.focusFollowsMouse, "settings.terminalOsc52": TKEYS.osc52, "settings.terminalImages": TKEYS.images,
    "settings.terminalGpu": [TKEYS.gpuMode, TKEYS.gpu], "settings.minContrast": TKEYS.minContrast, "settings.render.fontWeight": TKEYS.fontWeight, "settings.render.fontWeightBold": TKEYS.fontWeightBold,
    "settings.render.paddingX": TKEYS.paddingX, "settings.render.paddingY": TKEYS.paddingY, "settings.render.cursorOpacity": TKEYS.cursorOpacity, "settings.render.hideMouse": TKEYS.hideMouseWhileTyping,
    "settings.terminalMacOptionIsMeta": [TKEYS.macOptionAsAlt, TKEYS.macOptionIsMeta], "settings.jisYen": TKEYS.jisYenToBackslash, "settings.shortcutPriority": TKEYS.shortcutPriority, "settings.wordSeparator": TKEYS.wordSeparator,
    "settings.terminalScrollback": TKEYS.scrollback, "settings.terminalScrollSpeed": [TKEYS.scrollSensitivity, TKEYS.fastScrollSensitivity, TKEYS.tuiScrollSensitivity], "settings.killTerminalsOnClose": WKEYS.killTerminalsOnClose,
  }),
  ...of("set-workspace", { "settings.startMode": WKEYS.startMode, "settings.defaultFolder": WKEYS.defaultFolder, "settings.worktreeRoot": WKEYS.worktreeRoot, "settings.mergedCleanup": WKEYS.mergedCleanup }),
  ...of("set-code", { "codeDiff.diffView": EKEYS.diffView, "codeDiff.fold": EKEYS.diffFold, "codeDiff.foldContext": EKEYS.diffFoldContext, "codeDiff.wordWrap": EKEYS.wordWrap, "codeDiff.showWhitespace": EKEYS.showWhitespace, "codeDiff.fontFamily": EKEYS.fontFamily, "codeDiff.fontSize": EKEYS.fontSize, "codeDiff.showIgnored": EKEYS.showIgnored }),
  ...of("set-git", { "settings.gitPrBase": GKEYS.prBaseDefault, "settings.gitBranchPrefix": GKEYS.branchPrefix, "settings.gitPrDraft": GKEYS.prDraftDefault, "settings.gitAutoFetch": GKEYS.autoFetch, "settings.gitAutoExplain": GKEYS.autoExplainCommits, "settings.draftAi": [GKEYS.draftProvider, GKEYS.draftModel], "settings.autoBranchName": GKEYS.autoBranchName, "settings.commitRules": GKEYS.commitRules, "settings.prRules": GKEYS.prRules }),
  ...of("set-browser", { "browser.agentControl": BROWSER_KEYS.agentControl, "browser.homePage": BROWSER_KEYS.homePage, "browser.linkBackground": BROWSER_KEYS.linkBackground, "browser.userAgent": BROWSER_KEYS.userAgent, "browser.searchEngine": BROWSER_KEYS.searchEngine, "browser.defaultZoom": BROWSER_KEYS.defaultZoom }),
  ...of("set-agents", { "settings.defaultAgent": AKEYS.default, "agents.permTitle": AKEYS.perm, "agents.awakeTitle": AKEYS.keepAwake, "agents.trustTitle": AKEYS.trustFolder }),
  ...of("set-catchup", {
    "settings.catchupEnabled": CUKEYS.enabled, "settings.catchupExplain": [CUKEYS.explainShow, CUKEYS.explainAnalyze, CUKEYS.explainProvider, CUKEYS.explainModel], "settings.catchupDiff": [CUKEYS.diffShow, CUKEYS.diffProvider, CUKEYS.diffModel],
    "settings.catchupSessions": [CUKEYS.sessionsShow, CUKEYS.sessionsAnalyze, CUKEYS.sessionsProvider, CUKEYS.sessionsModel], "settings.catchupChat": [CUKEYS.chatCards, CUKEYS.chatProvider, CUKEYS.chatModel], "settings.catchupBeginner": CUKEYS.beginner,
  }),
  ...of("set-arch", { "settings.archAi": [ARCHKEYS.provider, ARCHKEYS.model], "settings.archDepths": ARCHKEYS.depths, "settings.archDefaultDepth": ARCHKEYS.defaultDepth, "settings.archTourOpenCode": ARCHKEYS.tourOpenCode }),
  ...of("set-integrations", { "settings.prReviewAi": [GKEYS.prReviewProvider, GKEYS.prReviewModel] }),
  ...of("set-chat", { "chatSet.defaultView": CHATKEYS.defaultView, "chatSet.newChatMode": CHATKEYS.newChatMode, "chatSet.sendKey": CHATKEYS.sendKey, "chatSet.queue": CHATKEYS.queueWhileBusy, "chatSet.scroll": CHATKEYS.scrollOnSend, "chatSet.textScale": CHATKEYS.textScale, "chatSet.codeScale": CHATKEYS.codeScale, "chatSet.lineSpacing": CHATKEYS.lineSpacing, "chatSet.width": CHATKEYS.width, "chatSet.autoContinue": CHATKEYS.autoContinue, "chatSet.spellcheck": CHATKEYS.spellcheck, "chatSet.showWhere": CHATKEYS.showWhere }),
  ...of("set-voice", { "voice.enabled": VOICEKEYS.enabled, "voice.mode": VOICEKEYS.mode, "voice.language": VOICEKEYS.language, "voice.engine": [VOICEKEYS.engine, VOICEKEYS.modelId], "voice.microphone": VOICEKEYS.device }),
];
// 설정이 아니라 기록·모아 둔 것 — 표시하지 않음
export const NOT_SETTINGS: string[] = [AKEYS.argsLifted, AKEYS.fullOk, UPDATE_KEYS.lastAt, TKEYS.customThemes, CUKEYS.knownTerms, CUKEYS.termsShow, CUKEYS.termsAnalyze, NKEYS.terminalBell, NKEYS.crew];
export const settingOf = (name: string): KnownSetting | undefined => KNOWN_SETTINGS.find((s) => s.label === name || s.keys[0] === name);
settingOf("settings.catchupDiff")!.also = [GKEYS.autoExplainCommits]; // 캐치업 Diff의 "분석" = Git의 커밋 자동 설명

// 에이전트마다의 설정(agent.args.<id> 등) — 바꾼 에이전트 id. 값(인자·환경변수)은 비밀이 있을 수 있어 화면에 안 보임.
export function changedAgents(all: Record<string, unknown>): string[] {
  const ids = Object.entries(all).flatMap(([k, v]) => { const m = /^agent\.(?:args|env|perm|off)\.(.+)$/.exec(k); return m && v ? [m[1]] : []; });
  return [...new Set(ids)].sort();
}
