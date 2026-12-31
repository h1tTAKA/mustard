// 설정 옮기기 — 바꾼 설정만 파일로 내보내고 가져옴. 설정 표(KNOWN_SETTINGS)에 있는 것 중에서만(허용 목록)이라 새로 생긴 비밀이 말없이 새지 않음.
// 안 옮기는 것: 권한·폴더 신뢰·확인 창 끄기·탭 닫을 때 터미널 끄기·에이전트의 브라우저 조작·셸(남이 준 파일로 "전부 허용"이 켜지거나 다른 프로그램이 돌면 안 됨), 폴더·마이크·받아 둔 음성 모델(컴퓨터마다 다름),
// 표에 없는 것(API 키, 에이전트 인자·환경변수, 하나로 고정한 테마·언어·단축키).
import { AKEYS, APKEYS, ARCHKEYS, ARCH_DEPTHS, BROWSER_KEYS, CHATKEYS, CKEYS, CUKEYS, EKEYS, GKEYS, NKEYS, NOTIF_SOUNDS, SETTING_DEFAULTS, TKEYS, VOICEKEYS, WKEYS, isChanged } from "@mustard/core/settings";
import { addCustomThemes, CUSTOM_THEMES_MAX, readStoredTheme } from "@mustard/core/terminalThemes";
import { readFontWeight } from "@mustard/core/terminalRender";
import type { AgentProviderKind } from "@mustard/core";
import { KNOWN_SETTINGS } from "./settingsKeys.ts";

const KIND = "mustard-settings";
export const FILE_MAX = 1_000_000;
export const LOCAL_ONLY: string[] = [...Object.values(CKEYS), WKEYS.killTerminalsOnClose, BROWSER_KEYS.agentControl, AKEYS.perm, AKEYS.trustFolder, CHATKEYS.newChatMode, TKEYS.shell, TKEYS.shellArgs, WKEYS.defaultFolder, WKEYS.worktreeRoot, WKEYS.mergedCleanup, VOICEKEYS.device, VOICEKEYS.engine, VOICEKEYS.modelId];
const THEMES = "settings.terminalTheme"; // 가져온 터미널 테마는 표에 없어 테마 줄에 붙임
// visible = 이 앱에 보이는 섹션만 — 화면에 없는 설정을 파일이 바꾸지 않게
const portable = (visible: (section: string) => boolean): Map<string, string> => new Map(KNOWN_SETTINGS.filter((s) => visible(s.section)).flatMap((s) => (s.label === THEMES ? [...s.keys, TKEYS.customThemes] : s.keys).filter((k) => !LOCAL_ONLY.includes(k)).map((k) => [k, s.label] as const)));
// 설정 화면이 고르게 하는 범위·값과 같게
const RANGE: Record<string, [number, number]> = { [APKEYS.uiZoom]: [0.8, 1.4], [TKEYS.fontSize]: [9, 28], [TKEYS.lineHeight]: [0.8, 2], [TKEYS.scrollback]: [100, 100_000], [CHATKEYS.textScale]: [0.8, 1.8], [CHATKEYS.codeScale]: [0.8, 1.6], [EKEYS.fontSize]: [9, 24], [EKEYS.diffFoldContext]: [1, 20], [NKEYS.volume]: [0, 100],
  [BROWSER_KEYS.defaultZoom]: [25, 500], [TKEYS.scrollSensitivity]: [0.5, 3], [TKEYS.fastScrollSensitivity]: [1, 10], [TKEYS.tuiScrollSensitivity]: [1, 10], [TKEYS.paddingX]: [0, 40], [TKEYS.paddingY]: [0, 40], [TKEYS.cursorOpacity]: [0.1, 1], [TKEYS.fontWeight]: [100, 900], [TKEYS.fontWeightBold]: [100, 900] };
const AIS = Object.keys({ "claude-agent": 1, "codex-agent": 1, "opencode-agent": 1, "openai-app-server": 1, "openai-api-key": 1, "hermes-local": 1, "openai-compatible": 1, mock: 1 } satisfies Record<AgentProviderKind, 1>); // 새 AI를 더하면 여기서 타입 오류
const AI_KEYS = [GKEYS.prReviewProvider, GKEYS.draftProvider, CUKEYS.sessionsProvider, CUKEYS.explainProvider, CUKEYS.diffProvider, CUKEYS.chatProvider, ARCHKEYS.provider];
const ONE_OF: Record<string, readonly string[]> = { ...Object.fromEntries(AI_KEYS.map((k) => [k, ["", ...AIS]])), // "" = 기본 AI
  [APKEYS.uiFont]: ["default", "system", "mono"], [TKEYS.gpuMode]: ["auto", "on", "off"], [TKEYS.macOptionAsAlt]: ["auto", "both", "left", "right", "off"], [NKEYS.sound]: ["default", "none", ...NOTIF_SOUNDS], [BROWSER_KEYS.searchEngine]: ["google", "duckduckgo", "bing", "kagi"], [ARCHKEYS.defaultDepth]: ARCH_DEPTHS,
  [APKEYS.themeMode]: ["fixed", "system"], [CHATKEYS.defaultView]: ["ask", "term", "chat"], [CHATKEYS.sendKey]: ["enter", "mod"], [CHATKEYS.lineSpacing]: ["tight", "normal", "loose"], [CHATKEYS.width]: ["narrow", "normal", "wide", "full"], [EKEYS.diffView]: ["unified", "split"],
  [VOICEKEYS.mode]: ["auto", "hold", "toggle"], [WKEYS.startMode]: ["last", "repo", "bots"], [AKEYS.keepAwake]: ["off", "working", "always"], [BROWSER_KEYS.userAgent]: ["clean", "default"], [TKEYS.cursorStyle]: ["bar", "block", "underline"], [TKEYS.linkTarget]: ["app", "external"], [TKEYS.linkClick]: ["open", "menu", "off"], [TKEYS.shortcutPriority]: ["app", "terminal"] };
const OBJECTS: string[] = [TKEYS.customThemes, TKEYS.colorOverridesDark, TKEYS.colorOverridesLight]; // 읽는 쪽이 항목마다 다시 확인함

// 글자 굵기는 앱이 읽는 것처럼(예전 normal·bold는 400·700, 450은 500). 범위 밖은 그대로 둬 거절됨 — 내보낸 파일에도 그대로 들어 있음
const fresh = (k: string, v: unknown) => ((k === TKEYS.fontWeight || k === TKEYS.fontWeightBold) && (v === "normal" || v === "bold" || (typeof v === "number" && v >= 100 && v <= 900)) ? readFontWeight(v, 400) : v);

function fits(k: string, v: unknown): boolean {
  if (k === TKEYS.themeDark || k === TKEYS.themeLight) return !!readStoredTheme(v); // 고른 터미널 테마 {name, colors}
  if (OBJECTS.includes(k)) return typeof v === "object" && v !== null && Array.isArray(v) === (k === TKEYS.customThemes);
  if (typeof v === "string" ? v.length > 20_000 : typeof v === "number" ? !Number.isFinite(v) : typeof v !== "boolean") return false;
  if (k in RANGE) return typeof v === "number" && v >= RANGE[k][0] && v <= RANGE[k][1];
  if (k in ONE_OF) return ONE_OF[k].includes(v as string);
  if (k === TKEYS.minContrast && typeof v === "number") return v >= 1 && v <= 21;
  return !(k in SETTING_DEFAULTS) || typeof v === typeof SETTING_DEFAULTS[k];
}

type Visible = (section: string) => boolean;
export function exportSettings(all: Record<string, unknown>, visible: Visible): { text: string; n: number } {
  const rows = [...portable(visible)].filter(([k]) => isChanged(all, k));
  return { text: JSON.stringify({ kind: KIND, version: 1, settings: Object.fromEntries(rows.map(([k]) => [k, all[k]])) }, null, 2) + "\n", n: new Set(rows.map(([, label]) => label)).size }; // 가져올 때처럼 설정 이름으로 셈
}
// null = 우리 설정 파일이 아님. values = 지금과 다른 것만, labels = 그 설정들의 이름(문구 키, 묻는 창에 보임), skipped = 파일에 있지만 안 쓰는 것
export function readSettingsFile(text: string, now: Record<string, unknown>, visible: Visible): { values: Record<string, unknown>; labels: string[]; skipped: number } | null {
  let j: { kind?: unknown; settings?: unknown };
  try { j = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { return null; }
  if (!j || j.kind !== KIND || typeof j.settings !== "object" || !j.settings || Array.isArray(j.settings)) return null;
  const can = portable(visible), rows = Object.entries(j.settings as Record<string, unknown>).map(([k, v]): [string, unknown] => [k, fresh(k, v)]), fit = rows.filter(([k, v]) => can.has(k) && fits(k, v));
  let skipped = rows.length - fit.length;
  const ok = fit.filter((r) => {
    if (r[0] === TKEYS.themeDark || r[0] === TKEYS.themeLight) r[1] = readStoredTheme(r[1]); // 이름을 자르고 모르는 칸을 뺀 모양으로 저장
    if (r[0] !== TKEYS.customThemes) return true;
    // 내 테마에 더함 — 이름이 같으면 내 것을 둠. 못 넣은 것(모양이 틀림, 이름만 같고 색이 다름, 개수 넘침)이 있으면 건너뛴 것으로 셈
    const mine = addCustomThemes(now[r[0]], []), from = (r[1] as unknown[]).map(readStoredTheme), more = addCustomThemes([], from.flatMap((x) => x ?? [])).filter((x) => !mine.some((m) => m.name === x.name));
    const all = [...mine, ...more].slice(0, CUSTOM_THEMES_MAX), has = new Set(all.map((x) => JSON.stringify(x)));
    if (from.some((x) => !x || !has.has(JSON.stringify(x)))) skipped++;
    r[1] = all;
    return all.length > mine.length;
  });
  const cur = (k: string) => JSON.stringify(k in now ? fresh(k, now[k]) : SETTING_DEFAULTS[k]);
  const diff = ok.filter(([k, v]) => JSON.stringify(v) !== cur(k));
  return { values: Object.fromEntries(diff), labels: [...new Set(diff.map(([k]) => can.get(k)!))], skipped };
}
