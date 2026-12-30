"use client";

// Mustard 통합 설정 스토어(#924·#925) — 신규 스칼라 옵션(서브2~5: 터미널·에이전트·알림·확인)용 토대.
// 기존 옵션(theme/terminal-theme/locale/provider-settings/runtime-paths)은 각자 기존 통로를 그대로 두고,
// 여기선 "그 외 다양한 스칼라 설정"을 단일 JSON(localStorage "mustard:settings")으로 모은다.
// 타입은 서브별로 아래 MustardSettings에 필드를 추가하며 넓혀간다.
import { useSyncExternalStore } from "react";

export interface MustardSettings {
  // 서브2~5에서 채운다. 예: terminalFontSize, defaultAgent, notifyAgentDone, confirmCloseRunningTerminal …
  [key: string]: unknown;
}

// 터미널 설정(#926) — 키·기본값 공유(Terminal[apps] + SettingsDrawer[packages] 둘 다 참조).
export type TerminalCursorStyle = "bar" | "block" | "underline";
export const TERMINAL_DEFAULTS = {
  fontSize: 12,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  lineHeight: 1.0,
  cursorStyle: "bar" as TerminalCursorStyle,
  cursorBlink: true,
  scrollback: 5000,                            // #1212 1000 → 5000(에이전트 출력엔 1000이 짧음, 저장값 있으면 그대로)
  copyOnSelect: false,
  copyTrimGutter: true,                        // #1212 복사할 때 공통 왼쪽 여백 자르기
  rightClickPaste: false,
  middleClickPaste: false,                     // #1224 가운데 클릭 = 터미널에서 선택한 글 붙여넣기
  gpu: true,                                   // 옛 스위치(#1214부터 gpuMode로 옮겨 읽음)
  minContrast: "auto" as "auto" | number,      // #1214 최소 색상 대비
  // 심화(#941)
  fontWeight: 400,                             // #1214 100~900(옛 "normal"·"bold"는 400·700으로 읽음)
  fontWeightBold: 700,                         // #1214 굵은 글자 굵기
  paddingX: 6,                                 // #1214 터미널 여백(px, 0~40)
  paddingY: 6,
  cursorOpacity: 1,                            // #1214 커서 투명도(0.1~1)
  hideMouseWhileTyping: false,                 // #1214 타이핑 중 마우스 숨기기
  scrollSensitivity: 1,                        // 높을수록 빠름(한 틱에 더 많이 이동)
  fastScrollSensitivity: 5,                    // #1212 ⌥ 누른 채 휠 배율(1~10)
  tuiScrollSensitivity: 1,                     // #1212 전체 화면 프로그램(마우스 추적 중) 휠 배율(정수 1~10)
  macOptionIsMeta: false,                      // mac Option→Alt(옛 스위치 — #1213부터 macOptionAsAlt로 옮겨 읽음)
  focusFollowsMouse: false,                    // 마우스 올리면 포커스
  linkTarget: "app" as "app" | "external",     // #1193 터미널 웹 링크 ⌘+클릭 = 앱 안 브라우저 / 외부 브라우저
  linkClick: "open" as "open" | "menu" | "off", // #1224 링크 클릭 = 바로 열기/메뉴/열지 않음
  shortcutPriority: "app" as "app" | "terminal", // #1224 터미널 안 단축키: 앱 먼저/터미널 먼저(⇧ 없는 Ctrl 조합을 셸로)
  shell: "",                                   // #1196 셸 절대 경로(비우면 로그인 셸), 새 탭부터
  osc52: true,                                 // #1196 프로그램이 클립보드에 쓰기(OSC 52, 읽기는 항상 막음)
  images: true,                                // #1196 인라인 이미지(sixel·iTerm), 새 탭부터
  shellArgs: "",                               // #1213 셸 인자(한 줄에 하나), 새 탭부터
  jisYenToBackslash: false,                    // #1213 JIS 키보드 ¥ 키 → 백슬래시(맥)
  wordSeparator: "",                           // #1213 더블클릭 단어 구분 기호(비우면 기본값)
};
// 인앱 브라우저(#1209) — 검색 엔진(google·duckduckgo·bing·kagi)
export const BROWSER_DEFAULTS = { searchEngine: "google", defaultZoom: 100, agentControl: true, homePage: "", userAgent: "clean" as "clean" | "default", linkBackground: false };
export const BROWSER_KEYS = { searchEngine: "browser.searchEngine", defaultZoom: "browser.defaultZoom", agentControl: "browser.agentControl", homePage: "browser.homePage", userAgent: "browser.userAgent", linkBackground: "browser.linkBackground" } as const; // defaultZoom = 새 탭 배율(%)

// 업데이트 확인(#1200) — 자동 확인(앱 시작 때 하루 한 번) + 마지막 확인 시각(ms)
export const UPDATE_KEYS = { auto: "update.autoCheck", lastAt: "update.lastCheckAt" } as const;

export const TKEYS = {
  fontSize: "terminal.fontSize",
  fontFamily: "terminal.fontFamily",
  lineHeight: "terminal.lineHeight",
  cursorStyle: "terminal.cursorStyle",
  cursorBlink: "terminal.cursorBlink",
  scrollback: "terminal.scrollback",
  copyOnSelect: "terminal.copyOnSelect",
  copyTrimGutter: "terminal.copyTrimGutter",
  rightClickPaste: "terminal.rightClickPaste",
  middleClickPaste: "terminal.middleClickPaste",
  gpu: "terminal.gpu",
  gpuMode: "terminal.gpuMode", // #1214 auto·on·off(없으면 옛 gpu 스위치에서)
  minContrast: "terminal.minContrast", // #1214 "auto" | 숫자(1 = 끄기)
  fontWeight: "terminal.fontWeight",
  fontWeightBold: "terminal.fontWeightBold",
  paddingX: "terminal.paddingX",
  paddingY: "terminal.paddingY",
  cursorOpacity: "terminal.cursorOpacity",
  hideMouseWhileTyping: "terminal.hideMouseWhileTyping",
  scrollSensitivity: "terminal.scrollSensitivity",
  fastScrollSensitivity: "terminal.fastScrollSensitivity",
  tuiScrollSensitivity: "terminal.tuiScrollSensitivity",
  macOptionIsMeta: "terminal.macOptionIsMeta",
  macOptionAsAlt: "terminal.macOptionAsAlt", // #1213 auto·both·left·right·off(없으면 옛 스위치에서)
  focusFollowsMouse: "terminal.focusFollowsMouse",
  linkTarget: "terminal.linkTarget",
  linkClick: "terminal.linkClick",
  shortcutPriority: "terminal.shortcutPriority",
  shell: "terminal.shell",
  osc52: "terminal.osc52",
  images: "terminal.images",
  themeDark: "terminal.themeDark", // #1215 다크 모드용 테마 {name, colors}(없으면 옛 nunopi:terminal-theme에서)
  themeLight: "terminal.themeLight", // #1215 라이트 모드용 테마
  themeSeparateLight: "terminal.themeSeparateLight",
  customThemes: "terminal.customThemes",
  colorOverridesDark: "terminal.colorOverridesDark", // #1215 다크용 테마 위에 덮는 색 {키: hex}
  colorOverridesLight: "terminal.colorOverridesLight", // #1215 가져온 테마 [{name, colors}] 최대 100 // #1215 false = 라이트 모드에도 다크용
  shellArgs: "terminal.shellArgs",
  jisYenToBackslash: "terminal.jisYenToBackslash",
  wordSeparator: "terminal.wordSeparator",
} as const;

// 에이전트 런치(#927, #1184) — 기본 에이전트("auto" = 감지되고 켜진 첫 에이전트, "blank" = 셸만, 아니면 id) + per-agent 유저 인자·권한·켜기.
// 권한 = 전체(perm) + 에이전트별 덮어쓰기(perm.<id>, ""·없음 = 전체 따름). 값: own·ask·accept-edits·auto·full-access. 기본 own(플래그 안 붙임).
// 키를 에이전트마다 따로 둠(객체 하나로 두면 useSetting 스냅샷이 매번 새 객체 — 무한 렌더).
export const AGENT_DEFAULTS = { default: "auto", perm: "own", keepAwake: "off" as "off" | "working" | "always", trustFolder: true };
export const AKEYS = {
  default: "agent.default",
  args: (agentId: string) => `agent.args.${agentId}`,
  env: (agentId: string) => `agent.env.${agentId}`, // #1197 한 줄에 KEY=값 글(해석은 main)
  perm: "agent.perm",
  permOf: (agentId: string) => `agent.perm.${agentId}`,
  off: (agentId: string) => `agent.off.${agentId}`,
  argsLifted: "agent.argsLifted",
  usedAt: (agentId: string) => `agent.used.${agentId}`, // 마지막으로 띄운 시각(ms) — 우리 규칙: 최근 쓴 순서·자동 = 마지막에 쓴 것
  keepAwake: "agent.keepAwake", // #1197 잠자기 막기 off | working | always
  trustFolder: "agent.trustFolder", // #1216 띄우기 전 작업공간 미리 신뢰(Claude, 메인 폴더 신뢰를 물려줌)
  fullOk: "agent.fullAccessOk", // 전체 액세스 처음 고를 때 확인 — 한 번 확인하면 다시 안 물음
} as const;
// 채팅 모드·받아쓰기(#1341) — 채팅 = 처음 여는 레포(ask = 시작 고르기 화면)·새 채팅 권한·일하는 중 보낸 말 대기열·보낼 때 맨 아래로,
// 받아쓰기 = 켜기·누르는 방식(auto = 탭하면 켜고 끄기 + 길게 누르면 누르는 동안만, hold, toggle)·엔진(system = macOS, local = 받은 모델)·언어(""=앱 언어)·마이크(""=시스템 기본)
export type ChatSpacing = "tight" | "normal" | "loose";
export type ChatWidth = "narrow" | "normal" | "wide" | "full";
export const CHAT_DEFAULTS = { defaultView: "ask" as "ask" | "term" | "chat", newChatMode: "default" as "default" | "full", queueWhileBusy: true, scrollOnSend: true, sendKey: "enter" as "enter" | "mod", textScale: 1, codeScale: 1, lineSpacing: "normal" as ChatSpacing, width: "normal" as ChatWidth, spellcheck: true, showWhere: true, autoContinue: true }; // 뒤 넷(#1509) = 채팅 글 모양(적용은 appearance.ts), 1·normal = 원래 모양. sendKey mod = ⌘Enter로 보내고 Enter는 줄바꿈(#1492)
export const CHATKEYS = { defaultView: "chat.defaultView", newChatMode: "chat.newChatMode", queueWhileBusy: "chat.queueWhileBusy", scrollOnSend: "chat.scrollOnSend", sendKey: "chat.sendKey", textScale: "chat.textScale", codeScale: "chat.codeScale", lineSpacing: "chat.lineSpacing", width: "chat.width", spellcheck: "chat.spellcheck", showWhere: "chat.showWhere", autoContinue: "chat.autoContinue" } as const; // autoContinue = 사용 한도가 풀리면 이어서(#1467) — 보낼 때 서버에 같이 보냄
export const VOICE_DEFAULTS = { enabled: true, mode: "auto" as "auto" | "hold" | "toggle", engine: "system" as "system" | "local", modelId: "", language: "", device: "" };
export const VOICEKEYS = { enabled: "voice.enabled", mode: "voice.mode", engine: "voice.engine", modelId: "voice.modelId", language: "voice.language", device: "voice.device" } as const;
export type AgentPermission = "own" | "ask" | "accept-edits" | "auto" | "full-access";
// 이 에이전트의 권한 — 덮어쓰기 > 전체 > own. choices = 그 에이전트가 고를 수 있는 것(카탈로그), 못 고르는 건 own.
export function agentPermission(agentId: string, choices?: string[]): { choice: AgentPermission; own: boolean } {
  const mine = getSetting<string>(AKEYS.permOf(agentId), "");
  const choice = (mine || getSetting<string>(AKEYS.perm, AGENT_DEFAULTS.perm)) as AgentPermission;
  return { choice: !choices || choices.includes(choice) ? choice : "own", own: !!mine };
}
export const agentEnabled = (agentId: string) => !getSetting<boolean>(AKEYS.off(agentId), false);
export const agentUsedAt = (agentId: string) => getSetting<number>(AKEYS.usedAt(agentId), 0);
export const markAgentUsed = (agentId: string) => setSetting(AKEYS.usedAt(agentId), Date.now());
// 순서(#1184) — 기본 에이전트 → 최근 쓴 순 → 안 쓴 것(받은 순서 = 카탈로그) → 꺼진 것.
export function sortAgents<T extends { id: string }>(list: T[]): T[] {
  const d = getSetting<string>(AKEYS.default, AGENT_DEFAULTS.default);
  const rank = (a: T) => (!agentEnabled(a.id) ? 3 : a.id === d ? 0 : agentUsedAt(a.id) ? 1 : 2);
  return list.map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || agentUsedAt(y.a.id) - agentUsedAt(x.a.id) || x.i - y.i).map((x) => x.a);
}
// 기본 에이전트 고르기 — detected = 감지된 id(카탈로그 순서). null = 셸만.
// 자동 = 켜진 것 중 마지막에 쓴 에이전트, 한 번도 안 썼으면 카탈로그 순서 첫 번째.
// weak = 짧은 이름으로만 감지돼 다른 도구일 수 있는 것 — 자동에선 한 번이라도 띄운 적 있을 때만 후보(직접 기본으로 고른 건 그대로).
export function pickDefaultAgent(detected: string[], weak: string[] = []): string | null {
  const d = getSetting<string>(AKEYS.default, AGENT_DEFAULTS.default);
  if (d === "blank") return null;
  const ok = detected.filter(agentEnabled);
  if (d !== "auto" && ok.includes(d)) return d;
  const auto = ok.filter((id) => !weak.includes(id) || agentUsedAt(id) > 0);
  const last = auto.reduce<string | null>((best, id) => (agentUsedAt(id) > (best ? agentUsedAt(best) : 0) ? id : best), null);
  return last ?? auto[0] ?? null;
}

// 알림(#928)
// suppressWhileWatching(#1021, 옛 suppressWhileFocused): "지금 보고 있는 레포 탭"의 에이전트 완료 알림만 억제(#973~). 다른 레포는 포커스여도 알림.
export const NOTIF_DEFAULTS = { agentDone: true, suppressWhileWatching: true, terminalBell: false, master: true, silent: false, crew: true, volume: 70, dockBadge: true };
// #1217 알림 소리 — "default"(OS 기본) | "none"(무음) | 맥 시스템 소리 이름(main이 /System/Library/Sounds/<이름>.aiff 재생, 크기 조절)
// #1217 에이전트 알림 켜짐 — 완료(done) / 질문·막힘(ask, 따로 정한 적 없으면 완료 스위치를 따름)
export function agentNotifyOn(kind: "done" | "ask"): boolean {
  const done = getSetting<boolean>(NKEYS.agentDone, NOTIF_DEFAULTS.agentDone);
  if (kind === "done") return done;
  const ask = getSetting<unknown>(NKEYS.agentAsk, undefined);
  return typeof ask === "boolean" ? ask : done;
}
export const NOTIF_SOUNDS = ["Glass", "Ping", "Pop", "Tink", "Hero", "Submarine", "Purr", "Funk", "Blow", "Bottle", "Frog", "Basso", "Morse", "Sosumi"] as const;
export const NKEYS = {
  agentDone: "notif.agentDone",
  suppressWhileWatching: "notif.suppressWhileWatching",
  terminalBell: "notif.terminalBell",
  master: "notif.master",   // #939 알림 전체 on/off
  silent: "notif.silent",   // #939 소리 없이(무음 알림) — #1217부터 sound가 없을 때만 읽음(켜져 있으면 "none")
  agentAsk: "notif.agentAsk", // #1217 에이전트가 물어봄·막힘(waiting/blocked) 알림 — 없으면 agentDone 값(예전엔 한 스위치)
  sound: "notif.sound",     // #1217 알림 소리
  dockBadge: "notif.dockBadge", // #1345 Dock 아이콘에 나를 기다리는 수
  volume: "notif.volume",   // #1217 고른 소리 크기 0~100
  crew: "notif.crew",       // #1167 Crew 역할이 사람을 부르면(질문·권한·관문·막힘) 알림 — 에이전트 대화방 헤더 🔔
} as const;

// 워크스페이스/일반(#939)
export type StartMode = "last" | "repo" | "bots"; // #1509 앱을 켤 때 화면
export type MergedCleanup = "off" | "ask" | "auto"; // #1343 PR이 머지된 작업공간
export const WORKSPACE_DEFAULTS = { defaultFolder: "", killTerminalsOnClose: false, startMode: "last" as StartMode, worktreeRoot: "", mergedCleanup: "ask" as MergedCleanup };
export const WKEYS = { defaultFolder: "workspace.defaultFolder", killTerminalsOnClose: "workspace.killTerminalsOnClose", startMode: "workspace.startMode", worktreeRoot: "workspace.worktreeRoot", mergedCleanup: "workspace.mergedCleanup" } as const; // #1211 레포 탭 닫을 때 터미널 세션도 끄기(기본 끔 = 다시 열면 그대로)

// 코드·diff·파일(#1218) — 기본값 = 그 전 화면 그대로(한 줄 diff, 접기 없음, 줄바꿈·공백 표시 없음, 코드 12px·diff 11px, 무시 파일 보임)
export type DiffView = "unified" | "split";
export const EDITOR_DEFAULTS = { diffView: "unified" as DiffView, diffFold: false, diffFoldContext: 3, wordWrap: false, showWhitespace: false, fontFamily: "", fontSize: 12, showIgnored: true };
export const EKEYS = {
  diffView: "editor.diffView",
  diffFold: "editor.diffFold", // 안 바뀐 구간 접기
  diffFoldContext: "editor.diffFoldContext", // 접을 때 바뀐 줄 앞뒤로 남길 줄(1~20)
  wordWrap: "editor.wordWrap",
  showWhitespace: "editor.showWhitespace",
  fontFamily: "editor.fontFamily", // 비우면 --font-mono
  fontSize: "editor.fontSize", // diff는 1px 작게
  showIgnored: "editor.showIgnored", // 파일 목록에 gitignore 파일
} as const;

// 확인 다이얼로그(#929) — 파괴적 액션 confirm 토글.
// skipDelete/skipCloseTab: 이미 confirm 있는 액션의 확인을 "건너뛰기"(기본 false=확인 유지).
// confirmCloseTerminal: 실행 중 터미널 닫기 시 확인을 "추가"(opt-in, 기본 false=바로 닫기).
export const CONFIRM_DEFAULTS = { skipDelete: false, skipCloseTab: false, confirmCloseTerminal: false, skipDeleteChat: false, skipDeleteAuto: false }; // 채팅·자동화 삭제(#1509)는 따로 — skipDelete를 이미 켠 사람에게서 확인이 말없이 사라지지 않게
export const CKEYS = {
  skipDelete: "confirm.skipDelete",
  skipDeleteChat: "confirm.skipDeleteChat",
  skipDeleteAuto: "confirm.skipDeleteAuto",
  skipCloseTab: "confirm.skipCloseTab",
  confirmCloseTerminal: "confirm.confirmCloseTerminal",
} as const;

// 외관 확장(#937) — UI 줌(electron webFrame 배율) + UI 폰트(--font-sans 프리셋).
export type UiFontPref = "default" | "system" | "mono";
// themeMode(#1509) fixed = 테마 하나(nunopi:theme), system = OS를 따라 themeLight·themeDark(없으면 theme.ts SYSTEM_THEMES)
export const APPEARANCE_DEFAULTS = { uiZoom: 1.0, uiFont: "default" as UiFontPref, themeMode: "fixed" as "fixed" | "system" };
export const APKEYS = { uiZoom: "appearance.uiZoom", uiFont: "appearance.uiFont", themeMode: "appearance.themeMode", themeLight: "appearance.themeLight", themeDark: "appearance.themeDark" } as const;

// git/소스컨트롤(#954, 에픽 #943 마무리) — PR 기본값·자동 fetch·브랜치 prefix.
export const GIT_DEFAULTS = { prBaseDefault: "", prDraftDefault: false, autoFetch: false, branchPrefix: "", autoExplainCommits: true, commitRules: "", prRules: "", autoBranchName: true };
export const GKEYS = {
  prBaseDefault: "git.prBaseDefault",
  prDraftDefault: "git.prDraftDefault",
  autoFetch: "git.autoFetch",
  branchPrefix: "git.branchPrefix",
  autoExplainCommits: "git.autoExplainCommits", // #1054 커밋 diff 변경 구간 자동 설명
  // #1127 PR 에이전트 리뷰 AI·모델 — "" = 워크스페이스 기본 AI / 그 AI 기본 모델
  prReviewProvider: "git.prReviewProvider", prReviewModel: "git.prReviewModel",
  // #1344 커밋 메시지·PR 글 초안 AI·모델 + 덧붙일 지시문
  draftProvider: "git.draftProvider", draftModel: "git.draftModel", commitRules: "git.commitRules", prRules: "git.prRules",
  autoBranchName: "git.autoBranchName", // #1307 이름 없이 만든 작업공간의 브랜치를 첫 지시로 이름 짓기
} as const;

// 캐치업(#1049) — 해설 카드·용어집 켜고 끄기(#1373 명령어 해설은 없앰).
// #1062 카테고리마다 표시(캐치업 창에 보이기)·분석(새로 AI 분석) 분리 — 분석 꺼도 예전 내용은 표시로 계속 봄.
// Diff 분석 = 커밋 자동 설명(GKEYS.autoExplainCommits, git 설정과 같은 키).
export const CATCHUP_DEFAULTS = { enabled: true, explainShow: true, explainAnalyze: true, diffShow: true, termsShow: true, termsAnalyze: true, sessionsShow: true, sessionsAnalyze: true, chatCards: true, beginner: false };
export const CUKEYS = {
  enabled: "catchup.enabled", // 캐치업 전체 — 끄면 패널 숨김 + 모든 분석 중지(카테고리 값은 보존)
  explainShow: "catchup.explainShow", explainAnalyze: "catchup.explainAnalyze",
  diffShow: "catchup.diffShow",
  termsShow: "catchup.termsShow", termsAnalyze: "catchup.termsAnalyze",
  sessionsShow: "catchup.sessionsShow", sessionsAnalyze: "catchup.sessionsAnalyze", // #1064 커밋을 만든 에이전트 세션
  sessionsProvider: "catchup.sessionsProvider", sessionsModel: "catchup.sessionsModel",
  // 카테고리별 AI(#1062) — "" = 워크스페이스 기본 프로바이더. 용어는 해설·명령어 응답에서 모아서 별도 호출 없음.
  explainProvider: "catchup.explainProvider", diffProvider: "catchup.diffProvider",
  // 카테고리별 모델 — "" = 그 프로바이더 기본 모델. 프로바이더 바꾸면 비움(목록이 달라서).
  explainModel: "catchup.explainModel", diffModel: "catchup.diffModel",
  // #1081 질문 화면(캐치업 안) — AI·모델("" = 워크스페이스 기본) + 답변 아래 카드 추가 칩
  chatProvider: "catchup.chatProvider", chatModel: "catchup.chatModel", chatCards: "catchup.chatCards",
  // #1359 해설 용어 — 초보(커밋·PR·머지 같은 기본 말도 풀이) / 아는 용어(해설 칩에서 '이미 알아요' → 다음 해설부터 안 나옴, string[])
  beginner: "catchup.beginner", knownTerms: "catchup.knownTerms",
} as const;

// #1322 아키텍처 분석(설정 > 아키텍처) — AI·모델("" = 워크스페이스 기본) + 설명 깊이.
// depths = 흐름 설명 박스에 보일 깊이(쉼표 목록), defaultDepth = 처음 분석(재생성) 때 설명을 쓸 깊이이자 처음 보이는 깊이.
export type ArchDepth = "beginner" | "dev" | "expert";
export const ARCH_DEPTHS: ArchDepth[] = ["beginner", "dev", "expert"];
// tourOpenCode = 둘러보기 단계마다 그 파일 코드 탭도 열기(기본 꺼짐 — 워크스페이스가 탭으로 붐비는 게 싫은 사람도 있어서). 파일 트리 펼침·강조는 항상.
export const ARCHKEYS = { provider: "arch.provider", model: "arch.model", depths: "arch.depths", defaultDepth: "arch.defaultDepth", tourOpenCode: "arch.tourOpenCode" } as const;
export const ARCH_DEFAULTS = { depths: "beginner,dev,expert", defaultDepth: "beginner" as ArchDepth, tourOpenCode: false } as const;
export const isArchDepth = (v: unknown): v is ArchDepth => (ARCH_DEPTHS as unknown[]).includes(v);
// 보일 깊이 — 비었거나 이상하면 전부(하나도 안 보이는 일 없게).
export function archDepthsOf(s: string): ArchDepth[] { const on = s.split(","); const l = ARCH_DEPTHS.filter((d) => on.includes(d)); return l.length ? l : [...ARCH_DEPTHS]; }
// 기본 깊이 — 보일 깊이 안에 없으면 그 첫 번째.
export function archDefaultOf(def: string, depths: ArchDepth[]): ArchDepth { return isArchDepth(def) && depths.includes(def) ? def : depths[0]; }

// 프로바이더 설정에 모델만 덮어씀(#1062 캐치업 카테고리별 모델). 빈 모델이면 그대로.
export function withModel<T extends object | undefined>(ps: T, providerId: string, model: string): T {
  if (!model) return ps;
  const cur = ((ps as Record<string, unknown> | undefined)?.[providerId] ?? {}) as Record<string, unknown>;
  return { ...(ps ?? {}), [providerId]: { ...cur, model } } as T;
}

const KEY = "mustard:settings";
type Listener = () => void;
const listeners = new Set<Listener>();

// 이름 바뀐 설정 키(옛 → 새). 옛 값이 있고 새 키가 없으면 옮기고 옛 키 삭제 — 유저가 고른 값 유지.
export const RENAMED_KEYS: Record<string, string> = {
  "notif.suppressWhileFocused": "notif.suppressWhileWatching", // #1021 의미가 '보고 있는 레포 억제'로 바뀜(#973)
  "catchup.terms": "catchup.termsAnalyze",
};
// 순수 이관 — 바뀌었으면 true(호출 측이 저장).
export function migrateRenamed(obj: Record<string, unknown>): boolean {
  let changed = false;
  for (const [from, to] of Object.entries(RENAMED_KEYS)) {
    if (!(from in obj)) continue;
    if (!(to in obj)) obj[to] = obj[from];
    delete obj[from];
    changed = true;
  }
  return changed;
}

function readAll(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// 이관은 모듈 로드 시 1회(브라우저만) — 렌더 중 getSnapshot에서 저장소를 쓰지 않게(#1022 리뷰: 스냅샷은 부수효과 금지).
if (typeof window !== "undefined") {
  try {
    const raw = localStorage.getItem(KEY);
    const obj = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    if (obj && migrateRenamed(obj)) localStorage.setItem(KEY, JSON.stringify(obj));
  } catch { /* 저장소 불가 — 이관 생략 */ }
}

function writeAll(obj: Record<string, unknown>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(obj));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

// 단일 값 읽기 — 없으면 fallback. SSR/미저장 안전(readAll try/catch).
export function getSetting<T>(key: keyof MustardSettings & string, fallback: T): T {
  const all = readAll();
  return key in all ? (all[key] as T) : fallback;
}

// 단일 값 쓰기 + 구독자 통지.
export function setSetting(key: keyof MustardSettings & string, value: unknown): void {
  const all = readAll();
  all[key] = value;
  writeAll(all);
}

// #1507 바꾼 설정 — 저장된 값이 기본값과 다른지. 기본값을 모르는 키("" · {} · [] = 정한 적 없음)는 뭔가 들어 있으면 바꾼 것.
// 여기 없는 기본값은 읽는 쪽 규칙과 같게: gpuMode·macOptionAsAlt = auto, 소리 = default.
const pair = (keys: object, defaults: object): [string, unknown][] => Object.entries(defaults).flatMap(([n, d]) => { const k = (keys as Record<string, unknown>)[n]; return typeof k === "string" ? [[k, d] as [string, unknown]] : []; });
export const SETTING_DEFAULTS: Record<string, unknown> = Object.fromEntries([
  ...pair(TKEYS, TERMINAL_DEFAULTS), ...pair(BROWSER_KEYS, BROWSER_DEFAULTS), ...pair(AKEYS, AGENT_DEFAULTS), ...pair(CHATKEYS, CHAT_DEFAULTS), ...pair(VOICEKEYS, VOICE_DEFAULTS), ...pair(NKEYS, NOTIF_DEFAULTS), ...pair(WKEYS, WORKSPACE_DEFAULTS),
  ...pair(EKEYS, EDITOR_DEFAULTS), ...pair(CKEYS, CONFIRM_DEFAULTS), ...pair(APKEYS, APPEARANCE_DEFAULTS), ...pair(GKEYS, GIT_DEFAULTS), ...pair(CUKEYS, CATCHUP_DEFAULTS), ...pair(ARCHKEYS, ARCH_DEFAULTS),
  [UPDATE_KEYS.auto, true], [TKEYS.gpuMode, "auto"], [TKEYS.macOptionAsAlt, "auto"], [NKEYS.sound, "default"], [TKEYS.themeSeparateLight, true],
]);
export function isChanged(all: Record<string, unknown>, key: string): boolean {
  if (!(key in all)) return false;
  const v = all[key];
  if (key in SETTING_DEFAULTS) return JSON.stringify(v) !== JSON.stringify(SETTING_DEFAULTS[key]);
  return v !== null && v !== undefined && v !== "" && !(typeof v === "object" && !Object.keys(v).length);
}
export const readSettings = (): Record<string, unknown> => readAll();
// 설정 전부 — 저장된 글이 그대로면 같은 객체(줄마다 써도 한 번만 풂)
const NONE: Record<string, unknown> = {};
let rawSeen = "", allSeen = NONE;
export function useAllSettings(): Record<string, unknown> {
  return useSyncExternalStore(subscribeSettings, () => {
    let raw = ""; try { raw = localStorage.getItem(KEY) ?? ""; } catch { /* 저장소 막힘 = 비어 있음 */ }
    if (raw !== rawSeen) { rawSeen = raw; allSeen = readAll(); }
    return allSeen;
  }, () => NONE);
}
// 기본값으로 = 키를 지움(기본값을 써 넣으면 나중에 앱이 기본값을 바꿔도 옛 값에 묶이고, "없으면 다른 설정을 따름"인 것은 뜻이 달라짐). 돌려주는 함수 = 되돌리기.
export function resetSettings(keys: string[]): () => void {
  const all = readAll(), old = Object.fromEntries(keys.filter((k) => k in all).map((k) => [k, all[k]]));
  for (const k of keys) delete all[k];
  writeAll(all);
  return () => writeAll({ ...readAll(), ...old });
}

// 여러 개를 한 번에(설정 가져오기). 돌려주는 함수 = 되돌리기(없던 키는 다시 지움, 그 뒤에 사람이 또 바꾼 것은 둠)
export function applySettings(values: Record<string, unknown>): () => void {
  const all = readAll(), keys = Object.keys(values), old = Object.fromEntries(keys.filter((k) => k in all).map((k) => [k, all[k]]));
  writeAll({ ...all, ...values });
  return () => { const now = readAll(); for (const k of keys) if (JSON.stringify(now[k]) === JSON.stringify(values[k])) { if (k in old) now[k] = old[k]; else delete now[k]; } writeAll(now); };
}
export function subscribeSettings(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// React 훅 — 값 구독(설정 변경 시 리렌더). 클라이언트 전용.
// 객체·배열 값은 읽을 때마다 JSON.parse로 새로 만들어져 useSyncExternalStore가 "매번 바뀜"으로 보고 무한 렌더(#1231, 테마 고르면 화면이 죽음).
// 내용(JSON)이 같으면 전에 돌려준 같은 참조를 돌려줌. 원시 값은 그대로.
const snapCache = new Map<string, { raw: string; value: unknown }>();
export function stableSnapshot<T>(key: string, value: T): T {
  if (value === null || typeof value !== "object") return value;
  const raw = JSON.stringify(value);
  const hit = snapCache.get(key);
  if (hit && hit.raw === raw) return hit.value as T;
  snapCache.set(key, { raw, value });
  return value;
}

export function useSetting<T>(key: keyof MustardSettings & string, fallback: T): T {
  return useSyncExternalStore(
    subscribeSettings,
    () => stableSnapshot(key, getSetting<T>(key, fallback)),
    () => fallback, // 서버 스냅샷 = fallback(하이드레이션 안전)
  );
}

// #1359 설정 창을 특정 섹션으로 열기(토스트 "설정에서 빼기" 등) — 홈이 열고, 설정 창이 그 섹션으로 감. detail = 섹션 id(예: "set-catchup")
export const OPEN_SETTINGS_EVENT = "mustard:open-settings";
export function openSettings(section: string) { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: section })); }
// #1503 처음 설정(준비 확인) 다시 열기 — mustard 홈이 받음
export const OPEN_SETUP_EVENT = "mustard:open-setup";
export function openSetup() { if (typeof window !== "undefined") window.dispatchEvent(new Event(OPEN_SETUP_EVENT)); }
