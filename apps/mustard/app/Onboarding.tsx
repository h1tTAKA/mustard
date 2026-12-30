"use client";

// 처음 설정(#902, #1503) — 언어·밝기 → 준비 확인(AI·GitHub 설치·로그인) → 학습 모듈 → 고급(CLI 경로).
// 처음 켤 때(mustard:onboarded 없음)와, 설정·시작 화면에서 다시 열 때(reopen) 같이 씀. 다시 열면 지금 값에서 시작하고, 바꾼 것만 저장.
// 막지 않음 — 준비가 덜 돼도 시작할 수 있음(부족한 것은 시작 화면이 다시 알려 줌).
import { useCallback, useEffect, useRef, useState } from "react";
import { I18nProvider, useLocale, useT, LOCALES, useTheme, useSetting, setSetting, APKEYS, APPEARANCE_DEFAULTS, themeBase, type Locale } from "@mustard/core";
import { isNunopiEnabled, setNunopiEnabled } from "@/lib/product";
import { IconChevronRight, IconMoon, IconSparkles, IconSun, IconDeviceDesktop, IconX } from "@tabler/icons-react";
import MustardMark from "@/components/brand/MustardMark";
import ReadyCheck from "@/components/setup/ReadyCheck";

type CliPaths = { claudeCode?: string; codex?: string; opencode?: string; gh?: string };
const CLI: { key: keyof CliPaths; label: string; ph: string }[] = [
  { key: "claudeCode", label: "Claude Code", ph: "claude" },
  { key: "codex", label: "Codex", ph: "codex" },
  { key: "opencode", label: "OpenCode", ph: "opencode" },
];
const seg = (on: boolean) => `flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] transition ${on ? "bg-white font-medium text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-50" : "text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200"}`;
const SEG = "inline-flex rounded-lg border border-zinc-200 bg-zinc-100 p-0.5 dark:border-zinc-800 dark:bg-zinc-900";

function OnboardingInner({ onDone, reopen }: { onDone: () => void; reopen: boolean }) {
  const { locale, setLocale } = useLocale();
  const t = useT();
  const [was] = useState(isNunopiEnabled);
  const [nunopi, setNunopi] = useState(was);
  const [theme, pickTheme] = useTheme(); // 첫 실행엔 아직 아무도 테마를 안 입혀서 여기서도 입힘
  const system = useSetting<"fixed" | "system">(APKEYS.themeMode, APPEARANCE_DEFAULTS.themeMode) === "system"; // #1509
  const [paths, setPaths] = useState<CliPaths | null>(null); // null = 아직 못 읽음(칸을 잠금 — 저장은 통째로 덮으므로, 못 읽은 채 저장하면 다른 경로가 지워짐)
  const [touched, setTouched] = useState(false); // 경로 칸을 고쳤나(안 고쳤으면 저장 안 함 — 저장해 둔 경로를 덮지 않게)
  const [restart, setRestart] = useState(false); // 새로 설치한 AI가 있음 → 다시 시작해야 봇·채팅이 씀
  // page.tsx가 client 마운트 후에만 렌더(SSR 없음) → window 참조 안전.
  const nd = window.nunopiDesktop;

  const loadPaths = useCallback(() => { void nd?.getRuntimePaths().then((p) => setPaths((prev) => prev ?? p)).catch(() => {}); }, [nd]);
  useEffect(loadPaths, [loadPaths]);

  // 설치·로그인이 도는 중이면 한 번 알리고, 한 번 더 눌러야 닫힘(닫으면 중간에 끊김)
  const [running, setRunning] = useState(false), [warned, setWarned] = useState(false);
  const warn = running && warned;
  const hold = () => { if (!running || warned) return false; setWarned(true); return true; };
  const onRunning = (on: boolean) => { setRunning(on); setWarned(false); };
  const close = () => { if (!hold()) onDone(); };
  const reloads = reopen && (restart || nunopi !== was); // 홈이 다시 뜸 → 쓰던 글이 사라지므로 단축키로는 안 함
  const finish = async () => {
    if (hold()) return;
    if (nd && touched && paths) { try { await nd.setRuntimePaths(paths); } catch { /* 자동 찾기로 */ } }
    if (nunopi !== was || !reopen) setNunopiEnabled(nunopi); // 언어·밝기는 고르는 즉시 저장됨
    try { localStorage.setItem("mustard:onboarded", "1"); } catch { /* ignore */ }
    if (restart && nd) { await nd.relaunch(); return; }
    if (reopen && nunopi !== was) { location.reload(); return; } // 학습 모듈은 홈이 통째로 바뀜
    onDone();
  };

  // ⌘⏎ = 시작, Esc = 닫기(다시 연 때만). 터미널·입력칸 안의 Esc는 그쪽 몫.
  const act = useRef({ finish, close, keyOk: true });
  useEffect(() => { act.current = { finish, close, keyOk: !running && !reloads }; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { if ((e.target as HTMLElement | null)?.closest?.(".xterm") || !act.current.keyOk) return; e.preventDefault(); void act.current.finish(); }
      else if (e.key === "Escape" && reopen && !(e.target as HTMLElement | null)?.closest?.("textarea, input")) { e.stopPropagation(); act.current.close(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [reopen]);

  const base = system ? "system" : themeBase(theme);
  return (
    <div role={reopen ? "dialog" : undefined} aria-modal={reopen || undefined} aria-label={reopen ? t("setup.title") : undefined}
      className="nunopi-scroll fixed inset-0 z-[95] overflow-y-auto bg-white text-zinc-900 dark:bg-[var(--ink)] dark:text-zinc-100">
      <div className="titlebar-drag fixed inset-x-0 top-0 z-10 flex h-10 items-center justify-end pr-3">
      {reopen && <button type="button" data-no-drag autoFocus onClick={close} aria-label={t("common.close")} title={t("common.close")} className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"><IconX size={18} stroke={2} aria-hidden /></button>}
      </div>
      <div className="flex min-h-full items-center justify-center px-5 py-14">
        <div className="w-full max-w-[560px]">
          <div className="mb-8 flex flex-col items-center text-center">
            <MustardMark size={48} />
            <h1 className="mt-3 text-balance text-xl font-semibold tracking-tight">{t(reopen ? "setup.title" : "setup.welcome")}</h1>
            <p className="mt-1.5 text-[13px] text-zinc-500 dark:text-zinc-400">{t("onboarding.welcome")}</p>
          </div>

          <div className="mb-7 flex flex-wrap items-center justify-center gap-2.5">
            <div className={SEG} role="group" aria-label={t("onboarding.langLabel")}>
              {LOCALES.map((l) => <button key={l.value} type="button" aria-pressed={locale === l.value} onClick={() => setLocale(l.value as Locale)} className={seg(locale === l.value)}>{l.label}</button>)}
            </div>
            {/* 다시 열 때는 뺌 — 테마는 설정에 21가지가 있고, 여기서 바꾸면 뒤의 홈이 모름 */}
            {!reopen && <div className={SEG} role="group" aria-label={t("setup.look")}>
              <button type="button" aria-pressed={base === "dark"} onClick={() => pickTheme("mustard")} className={seg(base === "dark")}><IconMoon size={14} stroke={1.8} aria-hidden />{t("setup.dark")}</button>
              <button type="button" aria-pressed={base === "light"} onClick={() => pickTheme("mustard-light")} className={seg(base === "light")}><IconSun size={14} stroke={1.8} aria-hidden />{t("setup.light")}</button>
              <button type="button" aria-pressed={system} onClick={() => setSetting(APKEYS.themeMode, "system")} className={seg(system)}><IconDeviceDesktop size={14} stroke={1.8} aria-hidden />{t("setup.system")}</button>
            </div>}
          </div>

          <div className="space-y-6">
            {nd && <ReadyCheck onInstalled={() => setRestart(true)} onRunning={onRunning} />}

            <div className="flex items-center gap-3 rounded-xl border border-zinc-200 px-3.5 py-3 dark:border-zinc-800">
              <IconSparkles size={18} stroke={1.75} className={`shrink-0 ${nunopi ? "text-mustard-500 dark:text-mustard-400" : "text-zinc-400 dark:text-zinc-500"}`} aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium">{t("onboarding.nunopiLabel")}</div>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-zinc-500 dark:text-zinc-400">{t("onboarding.nunopiDesc")}</p>
              </div>
              <button type="button" role="switch" aria-checked={nunopi} aria-label={t("onboarding.nunopiLabel")} onClick={() => setNunopi((v) => !v)}
                className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${nunopi ? "bg-mustard-600 dark:bg-mustard-400" : "bg-zinc-400 dark:bg-zinc-700"}`}>
                <span className={`absolute top-0.5 size-4 rounded-full bg-white shadow-sm transition-all ${nunopi ? "left-[18px]" : "left-0.5"}`} />
              </button>
            </div>

            {nd && (
              <details onToggle={() => { if (!paths) loadPaths(); }} className="group">
                <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded text-[12.5px] text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 [&::-webkit-details-marker]:hidden">
                  <IconChevronRight size={14} stroke={2} className="transition group-open:rotate-90" aria-hidden />{t("onboarding.cliLabel")}
                </summary>
                <p className="mb-2 mt-2 text-[11.5px] text-zinc-500 dark:text-zinc-400">{t("onboarding.cliDesc")}</p>
                <div className="space-y-1.5">
                  {CLI.map(({ key, label, ph }) => (
                    <label key={key} className="flex items-center gap-3">
                      <span className="w-24 shrink-0 text-[12px] text-zinc-500 dark:text-zinc-400">{label}</span>
                      <input type="text" value={paths?.[key] ?? ""} disabled={!paths} placeholder={ph} spellCheck={false} onChange={(e) => { setTouched(true); setPaths((prev) => ({ ...prev, [key]: e.target.value })); }}
                        className="h-8 min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-3 font-mono text-[12.5px] outline-none transition placeholder:text-zinc-400 focus:border-mustard-400/70 focus:ring-4 focus:ring-mustard-400/10 dark:border-zinc-700 dark:bg-zinc-900 dark:placeholder:text-zinc-500" />
                    </label>
                  ))}
                </div>
              </details>
            )}
          </div>

          <button type="button" onClick={() => void finish()} className="mt-8 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-mustard-500 text-sm font-semibold text-brown-900 transition hover:bg-mustard-400">
            {t(warn ? "setup.closeAnyway" : restart ? "setup.restart" : reopen ? "setup.done" : "onboarding.start")}{!running && !reloads && <kbd className="font-sans text-[11px] font-medium opacity-60">⌘⏎</kbd>}
          </button>
          <p role="status" className={`mt-2.5 text-center text-[11.5px] ${warn ? "font-medium text-amber-700 dark:text-amber-400" : "text-zinc-500 dark:text-zinc-400"}`}>{t(warn ? "setup.stillRunning" : restart ? "setup.restartWhy" : "setup.later")}{!warn && reloads && ` ${t("setup.losesDraft")}`}</p>
        </div>
      </div>
    </div>
  );
}

export default function Onboarding({ onDone, reopen = false }: { onDone: () => void; reopen?: boolean }) {
  return (
    <I18nProvider>
      <OnboardingInner onDone={onDone} reopen={reopen} />
    </I18nProvider>
  );
}
