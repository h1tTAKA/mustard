"use client";

// 외관 적용 헬퍼(#937) — UI 줌·UI 폰트를 설정값으로 실제 적용.
// 줌은 electron webFrame(데스크톱 전용, 웹은 no-op). 폰트는 --font-sans 오버라이드.
import { getSetting, APKEYS, APPEARANCE_DEFAULTS, type UiFontPref, CHATKEYS, CHAT_DEFAULTS, type ChatSpacing, type ChatWidth } from "./settings";

// preload가 노출하는 최소 형태만 안다(패키지 경계 — apps 타입 미참조).
type DesktopZoom = { nunopiDesktop?: { setZoomFactor?: (factor: number) => void } };

// 프리셋별 폰트 스택. default=null → globals.css 원본(Inter+Noto) 유지.
const FONT_STACKS: Record<UiFontPref, string | null> = {
  default: null,
  system: 'system-ui, -apple-system, "Apple SD Gothic Neo", "Segoe UI", Roboto, sans-serif',
  mono: "var(--font-mono)",
};

export function applyUiZoom(factor: number) {
  if (typeof window === "undefined") return;
  const nd = (window as unknown as DesktopZoom).nunopiDesktop;
  nd?.setZoomFactor?.(factor);
}

export function applyUiFont(pref: UiFontPref) {
  if (typeof document === "undefined") return;
  const stack = FONT_STACKS[pref] ?? null;
  const root = document.documentElement;
  if (stack) root.style.setProperty("--font-sans", stack);
  else root.style.removeProperty("--font-sans"); // globals.css 원본으로 복귀
}

// 채팅 글 모양(#1509) — 기본값이면 변수를 안 둠(그 자리의 원래 크기 그대로). 쓰는 곳: globals.css .chat-text, 채팅·단체 대화의 폭
const LINES: Record<ChatSpacing, string | null> = { tight: "0.88", normal: null, loose: "1.18" };
const WIDTHS: Record<ChatWidth, string | null> = { narrow: "38rem", normal: null, wide: "64rem", full: "100%" };
export function applyChatText() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const put = (name: string, v: string | null | undefined) => { if (v) root.style.setProperty(name, v); else root.style.removeProperty(name); };
  const scale = (key: string) => { const n = Number(getSetting<unknown>(key, 1)); return Number.isFinite(n) && n !== 1 ? String(Math.min(2, Math.max(0.7, n))) : null; };
  put("--chat-zoom", scale(CHATKEYS.textScale));
  put("--chat-code", scale(CHATKEYS.codeScale));
  put("--chat-lines", LINES[getSetting<ChatSpacing>(CHATKEYS.lineSpacing, CHAT_DEFAULTS.lineSpacing)]);
  put("--chat-width", WIDTHS[getSetting<ChatWidth>(CHATKEYS.width, CHAT_DEFAULTS.width)]);
}

// 부팅 시 저장된 외관 복원(두 홈 마운트서 호출).
export function applyStoredAppearance() {
  applyUiZoom(getSetting<number>(APKEYS.uiZoom, APPEARANCE_DEFAULTS.uiZoom));
  applyUiFont(getSetting<UiFontPref>(APKEYS.uiFont, APPEARANCE_DEFAULTS.uiFont));
  applyChatText();
}
