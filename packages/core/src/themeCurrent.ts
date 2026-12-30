"use client";
// 지금 쓸 앱 테마(#1509) — 하나로 고정하거나, 시스템을 따라 라이트·다크 테마를 바꿔 씀. 고르는 규칙은 theme.ts의 resolveTheme 하나
// (화면이 그려지기 전에 도는 layout의 스크립트는 import를 못 해서 같은 규칙을 따로 적음 — theme.check.ts가 결과를 맞대 봄).
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { applyTheme, DEFAULT_THEME, getStoredTheme, resolveTheme, setStoredTheme, themeBase, type ThemeId } from "./theme";
import { APKEYS, APPEARANCE_DEFAULTS, getSetting, setSetting, subscribeSettings } from "./settings";

const DARK_QUERY = "(prefers-color-scheme: dark)";
const picks = new Set<() => void>(); // 고정 테마는 설정 저장소 밖(nunopi:theme)이라 따로 알림

export const currentTheme = (): ThemeId => resolveTheme({
  mode: getSetting<unknown>(APKEYS.themeMode, APPEARANCE_DEFAULTS.themeMode), fixed: getStoredTheme(),
  light: getSetting<unknown>(APKEYS.themeLight, ""), dark: getSetting<unknown>(APKEYS.themeDark, ""),
}, matchMedia(DARK_QUERY).matches);

function subscribe(cb: () => void): () => void {
  const os = matchMedia(DARK_QUERY), off = subscribeSettings(cb);
  os.addEventListener("change", cb); picks.add(cb);
  return () => { off(); os.removeEventListener("change", cb); picks.delete(cb); };
}

// [지금 테마, 하나로 고르기] — 시스템을 따르던 중에 하나를 고르면 고정으로 바뀜. 설정을 되돌려도 여기서 다시 입힘
export function useTheme(): [ThemeId, (id: ThemeId) => void] {
  const theme = useSyncExternalStore(subscribe, currentTheme, () => DEFAULT_THEME);
  useEffect(() => { applyTheme(currentTheme()); }, [theme]); // theme이 아니라 다시 읽음 — 첫 렌더의 서버 값(기본 테마)이 번쩍이지 않게
  const pick = useCallback((id: ThemeId) => {
    setStoredTheme(id);
    if (getSetting<unknown>(APKEYS.themeMode, "fixed") !== "fixed") setSetting(APKEYS.themeMode, "fixed");
    picks.forEach((f) => f());
  }, []);
  return [theme, pick];
}

// 시스템 따르기 켜고 끄기 — 어느 쪽이든 지금 보이는 테마가 이어지게: 켜면 지금 테마가 그 밝기의 테마가 되고(정한 적 없을 때), 끄면 지금 테마로 고정
export function setThemeMode(mode: "fixed" | "system") {
  if (getSetting<unknown>(APKEYS.themeMode, "fixed") === mode) return;
  const now = currentTheme();
  if (mode === "fixed") setStoredTheme(now);
  else { const slot = themeBase(now) === "dark" ? APKEYS.themeDark : APKEYS.themeLight; if (!getSetting<unknown>(slot, "")) setSetting(slot, now); }
  setSetting(APKEYS.themeMode, mode);
}
