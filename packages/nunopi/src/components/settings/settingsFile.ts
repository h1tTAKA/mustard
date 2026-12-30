// 설정 옮기기 — 바꾼 설정만 파일로 내보내고 가져옴. 설정 표(KNOWN_SETTINGS)에 있는 것 중에서만(허용 목록)이라 새로 생긴 비밀이 말없이 새지 않음.
// 안 옮기는 것: 권한·폴더 신뢰·셸(남이 준 파일로 "전부 허용"이 켜지거나 다른 프로그램이 돌면 안 됨), 폴더·마이크·받아 둔 음성 모델(컴퓨터마다 다름),
// 표에 없는 것(API 키, 에이전트 인자·환경변수, 하나로 고정한 테마·언어·단축키).
import { AKEYS, APKEYS, CHATKEYS, EKEYS, NKEYS, SETTING_DEFAULTS, TKEYS, VOICEKEYS, WKEYS, isChanged } from "@mustard/core/settings";
import { KNOWN_SETTINGS } from "./settingsKeys.ts";

const KIND = "mustard-settings";
export const FILE_MAX = 1_000_000;
export const LOCAL_ONLY: string[] = [AKEYS.perm, AKEYS.trustFolder, CHATKEYS.newChatMode, TKEYS.shell, TKEYS.shellArgs, WKEYS.defaultFolder, WKEYS.worktreeRoot, WKEYS.mergedCleanup, VOICEKEYS.device, VOICEKEYS.engine, VOICEKEYS.modelId];
const PORTABLE = [...KNOWN_SETTINGS.flatMap((s) => s.keys), TKEYS.customThemes].filter((k) => !LOCAL_ONLY.includes(k));
// 화면을 못 쓰게 만들 수 있는 숫자만 범위를 봄 — 나머지는 읽는 쪽이 다룸
const RANGE: Record<string, [number, number]> = { [APKEYS.uiZoom]: [0.8, 1.4], [TKEYS.fontSize]: [9, 28], [TKEYS.lineHeight]: [0.8, 2], [TKEYS.scrollback]: [100, 100_000], [CHATKEYS.textScale]: [0.8, 1.8], [CHATKEYS.codeScale]: [0.8, 1.6], [EKEYS.fontSize]: [9, 24], [EKEYS.diffFoldContext]: [1, 20], [NKEYS.volume]: [0, 100] };
const OBJECTS: string[] = [TKEYS.customThemes, TKEYS.colorOverridesDark, TKEYS.colorOverridesLight]; // 읽는 쪽이 항목마다 다시 확인함

function fits(k: string, v: unknown): boolean {
  if (OBJECTS.includes(k)) return typeof v === "object" && v !== null && Array.isArray(v) === (k === TKEYS.customThemes);
  if (typeof v === "string" ? v.length > 20_000 : typeof v === "number" ? !Number.isFinite(v) : typeof v !== "boolean") return false;
  if (k in RANGE) return typeof v === "number" && v >= RANGE[k][0] && v <= RANGE[k][1];
  return !(k in SETTING_DEFAULTS) || typeof v === typeof SETTING_DEFAULTS[k] || (k === TKEYS.minContrast && typeof v === "number");
}

export function exportSettings(all: Record<string, unknown>): { text: string; n: number } {
  const settings = Object.fromEntries(PORTABLE.filter((k) => isChanged(all, k)).map((k) => [k, all[k]]));
  return { text: JSON.stringify({ kind: KIND, version: 1, settings }, null, 2) + "\n", n: Object.keys(settings).length };
}
// null = 우리 설정 파일이 아님. values = 지금과 다른 것만, skipped = 파일에 있지만 안 쓰는 것
export function readSettingsFile(text: string, now: Record<string, unknown>): { values: Record<string, unknown>; skipped: number } | null {
  let j: { kind?: unknown; settings?: unknown };
  try { j = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { return null; }
  if (!j || j.kind !== KIND || typeof j.settings !== "object" || !j.settings || Array.isArray(j.settings)) return null;
  const rows = Object.entries(j.settings as Record<string, unknown>), ok = rows.filter(([k, v]) => PORTABLE.includes(k) && fits(k, v));
  const cur = (k: string) => JSON.stringify(k in now ? now[k] : SETTING_DEFAULTS[k]);
  return { values: Object.fromEntries(ok.filter(([k, v]) => JSON.stringify(v) !== cur(k))), skipped: rows.length - ok.length };
}
