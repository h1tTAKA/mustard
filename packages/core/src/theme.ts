// 멀티 테마(#914) — 토큰 블록 방식. 각 테마는 name + base(light/dark)를 가진다.
// base=dark면 <html>.dark 세팅(기존 dark: 유틸·.dark .nunopi-* 규칙 그대로 작동),
// data-theme=<id>가 globals.css의 [data-theme] 블록을 골라 팔레트(zinc/white/bg/fg)를 재색조.
// Dark/Light는 기존 두 팔레트라 CSS 블록 없이 .dark 유무로만 갈린다.

export type ThemeId =
  | "mustard"
  | "mustard-light"
  | "dark"
  | "light"
  | "sepia"
  | "midnight"
  | "nord"
  | "solarized-light"
  | "solarized-dark"
  | "dracula"
  | "tokyo-night"
  | "tokyo-night-light"
  | "catppuccin-mocha"
  | "catppuccin-latte"
  | "gruvbox-dark"
  | "gruvbox-light"
  | "one-dark"
  | "monokai"
  | "rose-pine"
  | "github-dark"
  | "github-light";

export const THEME_KEY = "nunopi:theme";

export interface ThemeMeta {
  id: ThemeId;
  labelKey: string; // i18n 키
  base: "light" | "dark";
}

// 피커·검증에 쓰는 순서 있는 목록.
export const THEMES: ThemeMeta[] = [
  // #1283 Mustard 고유 테마(기본) — 로고 먹색·골드 기반.
  { id: "mustard", labelKey: "theme.mustard", base: "dark" },
  { id: "mustard-light", labelKey: "theme.mustardLight", base: "light" },
  { id: "dark", labelKey: "theme.dark", base: "dark" },
  { id: "light", labelKey: "theme.light", base: "light" },
  { id: "sepia", labelKey: "theme.sepia", base: "light" },
  { id: "midnight", labelKey: "theme.midnight", base: "dark" },
  { id: "nord", labelKey: "theme.nord", base: "dark" },
  { id: "solarized-light", labelKey: "theme.solarizedLight", base: "light" },
  { id: "solarized-dark", labelKey: "theme.solarizedDark", base: "dark" },
  // #1283 공개 팔레트 인기 테마 — 회색 단계만 재색조, 브랜드 액센트(머스타드)는 그대로.
  { id: "dracula", labelKey: "theme.dracula", base: "dark" },
  { id: "tokyo-night", labelKey: "theme.tokyoNight", base: "dark" },
  { id: "tokyo-night-light", labelKey: "theme.tokyoNightLight", base: "light" },
  { id: "catppuccin-mocha", labelKey: "theme.catppuccinMocha", base: "dark" },
  { id: "catppuccin-latte", labelKey: "theme.catppuccinLatte", base: "light" },
  { id: "gruvbox-dark", labelKey: "theme.gruvboxDark", base: "dark" },
  { id: "gruvbox-light", labelKey: "theme.gruvboxLight", base: "light" },
  { id: "one-dark", labelKey: "theme.oneDark", base: "dark" },
  { id: "monokai", labelKey: "theme.monokai", base: "dark" },
  { id: "rose-pine", labelKey: "theme.rosePine", base: "dark" },
  { id: "github-dark", labelKey: "theme.githubDark", base: "dark" },
  { id: "github-light", labelKey: "theme.githubLight", base: "light" },
];

// 깜빡임 방지 스크립트용 다크 테마 id(#1283 — 손으로 적던 목록이 THEMES와 어긋나지 않게).
export const DARK_THEME_IDS: ThemeId[] = THEMES.filter((t) => t.base === "dark").map((t) => t.id);

// 저장된 테마가 없을 때(#1283 — dark → mustard).
export const DEFAULT_THEME: ThemeId = "mustard";

export function isThemeId(v: string | null | undefined): v is ThemeId {
  return !!v && THEMES.some((t) => t.id === v);
}

export function themeBase(id: ThemeId): "light" | "dark" {
  return THEMES.find((t) => t.id === id)?.base ?? "dark";
}

// <html>에 data-theme 세팅 + base에 맞춰 .dark 토글. 클라이언트 전용(함수 안에서만 document 접근).
export function applyTheme(id: ThemeId): void {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  el.setAttribute("data-theme", id);
  el.classList.toggle("dark", themeBase(id) === "dark");
}

// #1509 시스템 따르기 — OS가 라이트면 light, 다크면 dark. 그 밖엔 고정 테마. 저장값은 믿지 않음(모르는 테마·밝기가 다른 테마면 기본)
export const SYSTEM_THEMES = { light: "mustard-light", dark: "mustard" } as const satisfies Record<"light" | "dark", ThemeId>;
export const slotTheme = (base: "light" | "dark", v: unknown): ThemeId => (typeof v === "string" && isThemeId(v) && themeBase(v) === base ? v : SYSTEM_THEMES[base]);
export function resolveTheme(s: { mode: unknown; fixed: ThemeId; light: unknown; dark: unknown }, osDark: boolean): ThemeId {
  return s.mode !== "system" ? s.fixed : osDark ? slotTheme("dark", s.dark) : slotTheme("light", s.light);
}

export function getStoredTheme(): ThemeId {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (isThemeId(v)) return v;
  } catch {
    /* ignore */
  }
  return DEFAULT_THEME;
}

export function setStoredTheme(id: ThemeId): void {
  try {
    localStorage.setItem(THEME_KEY, id);
  } catch {
    /* ignore */
  }
}

// ── 터미널 테마(#914·#922) — 앱 테마와 분리 가능하되 기본은 auto(앱 .dark 따라감).
// dark/light로 고정도 가능(설정). 터미널 색은 앱 토큰이 아닌 자체 고정 팔레트(차콜/Tango).
export type TerminalThemePref = "dark" | "gray" | "light" | "auto";
export const TERMINAL_THEME_KEY = "nunopi:terminal-theme";
export const TERMINAL_THEME_EVENT = "nunopi:terminal-theme-change"; // 설정 변경 → 열린 터미널에 브로드캐스트

export function getTerminalThemePref(): TerminalThemePref {
  try {
    const v = localStorage.getItem(TERMINAL_THEME_KEY);
    if (v === "dark" || v === "gray" || v === "light" || v === "auto") return v;
  } catch {
    /* ignore */
  }
  return "auto"; // 기본=앱 테마 따라감(#922). 라이트 앱 → 라이트 터미널(Tango).
}

export function setTerminalThemePref(p: TerminalThemePref): void {
  try {
    localStorage.setItem(TERMINAL_THEME_KEY, p);
  } catch {
    /* ignore */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(TERMINAL_THEME_EVENT));
}

export function isTerminalDark(pref: TerminalThemePref): boolean {
  if (pref === "auto") return typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  return pref === "dark" || pref === "gray"; // #956 gray도 어두운 테마
}
