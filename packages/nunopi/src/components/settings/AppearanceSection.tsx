"use client";
// 설정 > 화면 — 테마·화면 크기(줌)·글꼴. 고르면 저장하고 바로 적용.
import { IconChevronDown } from "@tabler/icons-react";
import { useSetting, getSetting, setSetting, slotTheme, themeBase, type ThemeMeta, APKEYS, APPEARANCE_DEFAULTS, type UiFontPref, applyUiZoom, applyUiFont, useT, THEMES, type ThemeId } from "@mustard/core";
import Changed from "./Changed";
import { SettingRow, Segmented } from "./settingsControls";

// 테마 미리보기 스와치(배경/도트) — 피커 버튼용. 실제 색은 globals.css [data-theme] 블록서 온다.
const THEME_SWATCH: Record<ThemeId, { bg: string; dot: string }> = {
  mustard: { bg: "#1c1c21", dot: "#f0c445" },
  "mustard-light": { bg: "#faf9f6", dot: "#d4a017" },
  dark: { bg: "#111219", dot: "#d4a017" },
  light: { bg: "#ffffff", dot: "#d4a017" },
  sepia: { bg: "#f4ecd8", dot: "#a67c11" },
  midnight: { bg: "#0b1020", dot: "#9aa8c8" },
  nord: { bg: "#2e3440", dot: "#88c0d0" },
  "solarized-light": { bg: "#fdf6e3", dot: "#b58900" },
  "solarized-dark": { bg: "#002b36", dot: "#2aa198" },
  dracula: { bg: "#282a36", dot: "#bd93f9" },
  "tokyo-night": { bg: "#1a1b26", dot: "#7aa2f7" },
  "tokyo-night-light": { bg: "#d5d6db", dot: "#34548a" },
  "catppuccin-mocha": { bg: "#1e1e2e", dot: "#cba6f7" },
  "catppuccin-latte": { bg: "#eff1f5", dot: "#8839ef" },
  "gruvbox-dark": { bg: "#282828", dot: "#fabd2f" },
  "gruvbox-light": { bg: "#fbf1c7", dot: "#b57614" },
  "one-dark": { bg: "#282c34", dot: "#61afef" },
  monokai: { bg: "#272822", dot: "#a6e22e" },
  "rose-pine": { bg: "#191724", dot: "#ebbcba" },
  "github-dark": { bg: "#0d1117", dot: "#2f81f7" },
  "github-light": { bg: "#ffffff", dot: "#0969da" },
};

const SLOT = { light: APKEYS.themeLight, dark: APKEYS.themeDark };

// 테마 고르는 칸들 — now = 시스템 따르기에서 지금 쓰이는 쪽
function ThemeGrid({ title, now, themes, value, onPick }: { title: string; now?: boolean; themes: ThemeMeta[]; value: ThemeId; onPick: (id: ThemeId) => void }) {
  const t = useT();
  return (
    <div className="space-y-1.5">
      <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{title}{now && <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">{t("settings.themeNow")}</span>}</span>
      <div role="radiogroup" aria-label={title} className="grid grid-cols-2 gap-1.5">
        {themes.map((opt) => {
          const selected = value === opt.id;
          const sw = THEME_SWATCH[opt.id];
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onPick(opt.id)}
              className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-[13px] font-medium transition ${
                selected
                  ? "border-mustard-500 bg-mustard-500/10 text-zinc-900 dark:text-zinc-50"
                  : "border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-zinc-600"
              }`}
            >
              <span
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-black/10 dark:border-white/10"
                style={{ background: sw.bg }}
                aria-hidden
              >
                <span className="h-2 w-2 rounded-full" style={{ background: sw.dot }} />
              </span>
              <span className="min-w-0 truncate">{t(opt.labelKey)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function AppearanceSection({ theme, onThemeChange }: { theme: ThemeId; onThemeChange: (next: ThemeId) => void }) {
  const t = useT();
  const apZoom = useSetting<number>(APKEYS.uiZoom, APPEARANCE_DEFAULTS.uiZoom);
  const apFont = useSetting<UiFontPref>(APKEYS.uiFont, APPEARANCE_DEFAULTS.uiFont);
  const mode = useSetting<unknown>(APKEYS.themeMode, APPEARANCE_DEFAULTS.themeMode) === "system" ? "system" : "fixed";
  const slots = { light: slotTheme("light", useSetting<unknown>(APKEYS.themeLight, "")), dark: slotTheme("dark", useSetting<unknown>(APKEYS.themeDark, "")) };
  // 처음 시스템 따르기를 켜면 지금 쓰던 테마가 그 밝기의 테마가 됨(갑자기 다른 테마로 안 바뀌게)
  const setMode = (m: "fixed" | "system") => {
    const mine = SLOT[themeBase(theme)];
    if (m === "system" && mode === "fixed" && !getSetting<unknown>(mine, "")) setSetting(mine, theme);
    setSetting(APKEYS.themeMode, m);
  };
  const setZoom = (v: number) => { const z = Math.min(1.4, Math.max(0.8, Math.round(v * 10) / 10)); setSetting(APKEYS.uiZoom, z); applyUiZoom(z); };
  const setFont = (f: UiFontPref) => { setSetting(APKEYS.uiFont, f); applyUiFont(f); };
  return (
    <section id="set-appearance" className="scroll-mt-4 space-y-3 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      <SettingRow name="settings.themeMode" title={t("settings.themeMode")} desc={t("settings.themeModeDesc")}>
        <Segmented options={["fixed", "system"] as const} value={mode} label={t("settings.themeMode")} render={(o) => t(`settings.themeMode.${o}`)} onChange={setMode} />
      </SettingRow>
      {mode === "system"
        ? (["light", "dark"] as const).map((b) => <ThemeGrid key={b} title={t(`settings.themeSlot.${b}`)} now={themeBase(theme) === b} themes={THEMES.filter((o) => o.base === b)} value={slots[b]} onPick={(id) => setSetting(SLOT[b], id)} />)
        : <ThemeGrid title={t("settings.theme")} themes={THEMES} value={theme} onPick={onThemeChange} />}
      {/* UI 줌(#937) */}
      <div className="space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.uiZoom")}<Changed name="settings.uiZoom" /></span>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setZoom(apZoom - 0.1)} aria-label={t("settings.uiZoomOut")}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">−</button>
          <span className="min-w-[3.5rem] text-center text-sm tabular-nums text-zinc-700 dark:text-zinc-200">{Math.round(apZoom * 100)}%</span>
          <button type="button" onClick={() => setZoom(apZoom + 0.1)} aria-label={t("settings.uiZoomIn")}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">＋</button>
          <button type="button" onClick={() => setZoom(1)}
            className="ml-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-[13px] text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">{t("settings.reset")}</button>
        </div>
        <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.uiZoomDesc")}</p>
      </div>
      {/* UI 폰트(#937) */}
      <div className="space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.uiFont")}<Changed name="settings.uiFont" /></span>
        <div className="relative">
          <select value={apFont} onChange={(e) => setFont(e.target.value as UiFontPref)}
            className="w-full appearance-none rounded-lg border border-zinc-200 bg-transparent px-3 py-1.5 pr-9 text-sm text-zinc-700 dark:border-zinc-700 dark:text-zinc-200">
            <option value="default">{t("settings.uiFontDefault")}</option>
            <option value="system">{t("settings.uiFontSystem")}</option>
            <option value="mono">{t("settings.uiFontMono")}</option>
          </select>
          <IconChevronDown size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400" aria-hidden />
        </div>
      </div>
    </section>
  );
}
