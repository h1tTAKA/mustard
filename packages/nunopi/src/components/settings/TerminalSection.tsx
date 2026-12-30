"use client";
// 설정 > 터미널(#926) — 글꼴·커서·링크·복사·스크롤·셸. 바꾸면 바로 반영(셸·이미지·스크롤백은 새 탭부터).
import { useState } from "react";
import { IconRotate, IconMinus, IconPlus } from "@tabler/icons-react";
import { useSetting, setSetting, TKEYS, TERMINAL_DEFAULTS, type TerminalCursorStyle, useT } from "@mustard/core";
import Changed from "./Changed";
import { listMonospaceFonts } from "./localFonts";
import { Switch } from "./settingsControls";
import TerminalSessionsSection from "./TerminalSessionsSection";
import TerminalKeyboardSection from "./TerminalKeyboardSection";
import GhosttyImportRow from "./GhosttyImportRow";
import TerminalRenderSection from "./TerminalRenderSection";
import TerminalThemeSection from "./TerminalThemeSection";

export default function TerminalSection() {
  const t = useT();
  const tFontSize = useSetting<number>(TKEYS.fontSize, TERMINAL_DEFAULTS.fontSize);
  const tFontFamily = useSetting<string>(TKEYS.fontFamily, TERMINAL_DEFAULTS.fontFamily);
  const [fontList, setFontList] = useState<string[]>([]); // #1224 설치된 고정폭 글꼴(입력칸 처음 누를 때 읽음)
  const tShellArgs = useSetting<string>(TKEYS.shellArgs, TERMINAL_DEFAULTS.shellArgs); // #1213
  const tShell = useSetting<string>(TKEYS.shell, TERMINAL_DEFAULTS.shell); // #1196
  const tOsc52 = useSetting<boolean>(TKEYS.osc52, TERMINAL_DEFAULTS.osc52);
  const tImages = useSetting<boolean>(TKEYS.images, TERMINAL_DEFAULTS.images);
  const tLineHeight = useSetting<number>(TKEYS.lineHeight, TERMINAL_DEFAULTS.lineHeight);
  const tCursorStyle = useSetting<TerminalCursorStyle>(TKEYS.cursorStyle, TERMINAL_DEFAULTS.cursorStyle);
  const tCursorBlink = useSetting<boolean>(TKEYS.cursorBlink, TERMINAL_DEFAULTS.cursorBlink);
  const tScrollback = useSetting<number>(TKEYS.scrollback, TERMINAL_DEFAULTS.scrollback);
  const [scrollbackCustom, setScrollbackCustom] = useState(false); // #1212 "사용자 지정"을 눌렀으면 숫자 칸(프리셋 값이 아니면 자동으로 보임)
  const showScrollbackInput = scrollbackCustom || ![5000, 10000, 25000, 50000].includes(tScrollback);
  const [scrollbackDraft, setScrollbackDraft] = useState<string | null>(null); // 치는 중에는 저장 안 함 — 칸을 벗어나거나 Enter 때 범위 맞춰 저장(리뷰)
  const commitScrollback = () => { if (scrollbackDraft === null) return; const n = Number(scrollbackDraft); if (scrollbackDraft.trim() && Number.isFinite(n)) setSetting(TKEYS.scrollback, Math.min(100000, Math.max(100, Math.round(n)))); setScrollbackDraft(null); };
  const tCopyOnSelect = useSetting<boolean>(TKEYS.copyOnSelect, TERMINAL_DEFAULTS.copyOnSelect);
  const tCopyTrim = useSetting<boolean>(TKEYS.copyTrimGutter, TERMINAL_DEFAULTS.copyTrimGutter); // #1212
  const tRightClickPaste = useSetting<boolean>(TKEYS.rightClickPaste, TERMINAL_DEFAULTS.rightClickPaste);
  const tMiddleClickPaste = useSetting<boolean>(TKEYS.middleClickPaste, TERMINAL_DEFAULTS.middleClickPaste);
  // 터미널 심화(#941)
  const tScrollSensitivity = useSetting<number>(TKEYS.scrollSensitivity, TERMINAL_DEFAULTS.scrollSensitivity);
  const tFastScroll = useSetting<number>(TKEYS.fastScrollSensitivity, TERMINAL_DEFAULTS.fastScrollSensitivity); // #1212
  const tTuiScroll = useSetting<number>(TKEYS.tuiScrollSensitivity, TERMINAL_DEFAULTS.tuiScrollSensitivity);
  const tFocusFollowsMouse = useSetting<boolean>(TKEYS.focusFollowsMouse, TERMINAL_DEFAULTS.focusFollowsMouse);
  const tLinkTarget = useSetting<"app" | "external">(TKEYS.linkTarget, TERMINAL_DEFAULTS.linkTarget); // #1193
  const tLinkClick = useSetting<"open" | "menu" | "off">(TKEYS.linkClick, TERMINAL_DEFAULTS.linkClick);
  return (
    <section id="set-terminal" className="scroll-mt-4 space-y-4 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      <GhosttyImportRow />{/* #1224 Ghostty 설정 한 번에 가져오기 */}
      <TerminalThemeSection />{/* #1215 다크용·라이트용 테마 카드 */}
      {/* 폰트 크기 */}
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.terminalFontSize")}<Changed name="settings.terminalFontSize" /></span>
        <input type="number" min={9} max={28} value={tFontSize}
          onChange={(e) => setSetting(TKEYS.fontSize, Math.min(28, Math.max(9, Number(e.target.value) || TERMINAL_DEFAULTS.fontSize)))}
          className="w-24 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-sm text-zinc-900 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50" />
      </div>
      {/* 셸(#1196) — 비우면 로그인 셸, 새 탭부터 */}
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.terminalShell")}<Changed name="settings.terminalShell" /></span>
        <input type="text" value={tShell} onChange={(e) => setSetting(TKEYS.shell, e.target.value)} placeholder={t("settings.terminalShellPh")} spellCheck={false}
          className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-[13px] text-zinc-900 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50" />
        <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.terminalShellHint")}</p>
      </label>
      {/* 셸 인자(#1213) — 한 줄에 하나, 새 탭부터 */}
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.terminalShellArgs")}<Changed name="settings.terminalShellArgs" /></span>
        <textarea rows={2} value={tShellArgs} onChange={(e) => setSetting(TKEYS.shellArgs, e.target.value)} placeholder="-l" spellCheck={false}
          className="w-full resize-y rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-[13px] text-zinc-900 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50" />
        <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.terminalShellArgsHint")}</p>
      </label>
      {/* 폰트 패밀리 */}
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.terminalFontFamily")}<Changed name="settings.terminalFontFamily" /></span>
        <input type="text" value={tFontFamily} onChange={(e) => setSetting(TKEYS.fontFamily, e.target.value)}
          placeholder={TERMINAL_DEFAULTS.fontFamily} list="mustard-terminal-fonts" spellCheck={false}
          onFocus={() => { if (!fontList.length) void listMonospaceFonts().then(setFontList); }}
          className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-[13px] text-zinc-900 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50" />
        {/* 마지막 쉼표 뒤를 치면 그 자리만 채움 — 앞쪽 글꼴 목록은 그대로(브라우저 자동완성은 값 전체로 거르므로 앞부분을 붙여 둠) */}
        <datalist id="mustard-terminal-fonts">{fontList.map((f) => { const head = tFontFamily.slice(0, tFontFamily.lastIndexOf(",") + 1).replace(/,\s*$/, ", "); return <option key={f} value={`${head}${/^[\w -]+$/.test(f) && !/^\d/.test(f) ? f : `"${f.replace(/"/g, "")}"`}`} />; })}</datalist>
      </label>
      {/* 행간 */}
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.terminalLineHeight")}<Changed name="settings.terminalLineHeight" /></span>
        <input type="number" min={0.8} max={2} step={0.1} value={tLineHeight}
          onChange={(e) => setSetting(TKEYS.lineHeight, Math.min(2, Math.max(0.8, Number(e.target.value) || TERMINAL_DEFAULTS.lineHeight)))}
          className="w-24 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-sm text-zinc-900 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50" />
      </div>
      {/* 커서 스타일 */}
      <div className="space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.terminalCursorStyle")}<Changed name="settings.terminalCursorStyle" /></span>
        <div className="inline-flex w-full rounded-xl border border-zinc-200 bg-zinc-100 p-0.5 dark:border-zinc-700 dark:bg-zinc-900">
          {(["bar", "block", "underline"] as const).map((cs) => (
            <button key={cs} type="button" onClick={() => setSetting(TKEYS.cursorStyle, cs)}
              className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition ${tCursorStyle === cs ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-50" : "text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200"}`}>
              {t(`settings.cursor.${cs}`)}
            </button>
          ))}
        </div>
      </div>
      {/* 링크 열기(#1193) — ⌘/Ctrl+클릭한 웹 주소를 어디서 열지 */}
      <div className="space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.terminalLinkTarget")}<Changed name="settings.terminalLinkTarget" /></span>
        <div className="inline-flex w-full rounded-xl border border-zinc-200 bg-zinc-100 p-0.5 dark:border-zinc-700 dark:bg-zinc-900">
          {(["app", "external"] as const).map((lt) => (
            <button key={lt} type="button" onClick={() => setSetting(TKEYS.linkTarget, lt)}
              className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition ${tLinkTarget === lt ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-50" : "text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200"}`}>
              {t(`settings.terminalLink.${lt}`)}
            </button>
          ))}
        </div>
        <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.terminalLinkHint")}</p>
      </div>
      {/* #1224 링크 클릭 동작 — 바로 열기/메뉴/열지 않음 */}
      <div className="space-y-1.5">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.terminalLinkClick")}<Changed name="settings.terminalLinkClick" /></span>
        <div className="inline-flex w-full rounded-xl border border-zinc-200 bg-zinc-100 p-0.5 dark:border-zinc-700 dark:bg-zinc-900">
          {(["open", "menu", "off"] as const).map((lc) => (
            <button key={lc} type="button" onClick={() => setSetting(TKEYS.linkClick, lc)}
              className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition ${tLinkClick === lc ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-50" : "text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200"}`}>
              {t(`settings.terminalLinkClick.${lc}`)}
            </button>
          ))}
        </div>
      </div>
      {/* 토글들 */}
      {([
        { key: TKEYS.cursorBlink, on: tCursorBlink, label: t("settings.terminalCursorBlink") },
        { key: TKEYS.copyOnSelect, on: tCopyOnSelect, label: t("settings.terminalCopyOnSelect") },
        { key: TKEYS.copyTrimGutter, on: tCopyTrim, label: t("settings.terminalCopyTrimGutter") }, // #1212
        { key: TKEYS.rightClickPaste, on: tRightClickPaste, label: t("settings.terminalRightClickPaste") },
        { key: TKEYS.middleClickPaste, on: tMiddleClickPaste, label: t("settings.terminalMiddleClickPaste") },
        { key: TKEYS.focusFollowsMouse, on: tFocusFollowsMouse, label: t("settings.terminalFocusFollowsMouse") },
        { key: TKEYS.osc52, on: tOsc52, label: t("settings.terminalOsc52") }, // #1196
        { key: TKEYS.images, on: tImages, label: t("settings.terminalImages") }, // #1196
      ]).map((row) => (
        <div key={row.key} className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{row.label}<Changed name={row.key} /></span>
          <Switch on={row.on} label={row.label} onChange={() => setSetting(row.key, !row.on)} />
        </div>
      ))}
      <TerminalRenderSection />{/* #1214 GPU·색상 대비 */}
      <TerminalKeyboardSection />{/* #1213 Option을 Alt로 — 맥에서만 보임 */}
      {/* 스크롤백(#1212) — 5k/10k/25k/50k/사용자 지정. 새 탭부터 */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.terminalScrollback")}<Changed name="settings.terminalScrollback" /></span>
            <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("settings.terminalScrollbackHint")}</p>
          </div>
          <div className="inline-flex shrink-0 rounded-xl border border-zinc-200 bg-zinc-100 p-0.5 dark:border-zinc-700 dark:bg-zinc-900" role="radiogroup" aria-label={t("settings.terminalScrollback")}>
            {[5000, 10000, 25000, 50000].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={!scrollbackCustom && tScrollback === n} onClick={() => { setScrollbackCustom(false); setScrollbackDraft(null); setSetting(TKEYS.scrollback, n); }}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${!scrollbackCustom && tScrollback === n ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-50" : "text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200"}`}>{n / 1000}k</button>
            ))}
            <button type="button" role="radio" aria-checked={showScrollbackInput} onClick={() => setScrollbackCustom(true)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${showScrollbackInput ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-50" : "text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200"}`}>{t("settings.scrollbackCustom")}</button>
          </div>
        </div>
        {showScrollbackInput && (
          <div className="flex justify-end">
            <input type="number" min={100} max={100000} step={100} value={scrollbackDraft ?? tScrollback} aria-label={t("settings.scrollbackCustom")}
              onChange={(e) => setScrollbackDraft(e.target.value)} onBlur={commitScrollback} onKeyDown={(e) => { if (e.key === "Enter") commitScrollback(); }}
              className="w-32 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-sm text-zinc-900 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50" />
          </div>
        )}
      </div>
      {/* 스크롤 속도(#941·#1212) — 줄마다 − 값 + 로 한 단계씩 + 전체 기본값 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0"><span className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.terminalScrollSpeed")}<Changed name="settings.terminalScrollSpeed" /></span><span className="block text-xs text-zinc-400 dark:text-zinc-500">{t("settings.scrollSpeedDesc")}</span></span>
          <button type="button" onClick={() => { setSetting(TKEYS.scrollSensitivity, TERMINAL_DEFAULTS.scrollSensitivity); setSetting(TKEYS.fastScrollSensitivity, TERMINAL_DEFAULTS.fastScrollSensitivity); setSetting(TKEYS.tuiScrollSensitivity, TERMINAL_DEFAULTS.tuiScrollSensitivity); }}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"><IconRotate size={12} stroke={2} aria-hidden />{t("settings.scrollSpeedReset")}</button>
        </div>
        <div className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {([
            { k: "normal", key: TKEYS.scrollSensitivity, v: tScrollSensitivity, min: 0.5, max: 3, step: 0.25 },
            { k: "fast", key: TKEYS.fastScrollSensitivity, v: tFastScroll, min: 1, max: 10, step: 1 },
            { k: "tui", key: TKEYS.tuiScrollSensitivity, v: tTuiScroll, min: 1, max: 10, step: 1 },
          ] as const).map((r) => {
            const go = (d: number) => setSetting(r.key, Math.min(r.max, Math.max(r.min, Math.round(r.v / r.step) * r.step + d * r.step)));
            const name = t(`settings.scrollSpeed3.${r.k}`);
            return (
              <div key={r.k} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <span className="min-w-0"><span className="block text-sm text-zinc-700 dark:text-zinc-300">{name}</span><span className="block text-xs text-zinc-400 dark:text-zinc-500">{t(`settings.scrollSpeed3.${r.k}Desc`)}</span></span>
                <span className="flex shrink-0 items-center rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800" role="group" aria-label={name}>
                  <button type="button" onClick={() => go(-1)} aria-disabled={r.v <= r.min} aria-label={`${name} −`} className="grid size-7 place-items-center rounded-md text-zinc-600 transition hover:bg-white aria-disabled:opacity-30 aria-disabled:hover:bg-transparent dark:text-zinc-300 dark:hover:bg-zinc-700"><IconMinus size={14} stroke={2} aria-hidden /></button>
                  <span className="w-12 text-center font-mono text-xs tabular-nums text-zinc-800 dark:text-zinc-100" aria-live="polite">{Number(r.v.toFixed(2))}x</span>
                  <button type="button" onClick={() => go(1)} aria-disabled={r.v >= r.max} aria-label={`${name} +`} className="grid size-7 place-items-center rounded-md text-zinc-600 transition hover:bg-white aria-disabled:opacity-30 aria-disabled:hover:bg-transparent dark:text-zinc-300 dark:hover:bg-zinc-700"><IconPlus size={14} stroke={2} aria-hidden /></button>
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <TerminalSessionsSection />{/* #1211 세션 관리 — 데스크톱 앱에서만 보임 */}
    </section>
  );
}
