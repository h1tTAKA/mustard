"use client";
// 설정 화면의 틀 — 왼쪽 메뉴·검색·이동. 칸마다의 내용은 *Section.tsx(#1507).
import { Fragment, useState, useEffect, useRef, type ComponentType, type ReactNode } from "react";
import { IconMessageCircle, IconMicrophone, IconLayoutKanban, IconKeyboard, IconCode, IconWorld, IconRefresh, IconArrowLeft, IconAdjustments, IconPalette, IconLanguage, IconRobot, IconSparkles, IconTerminal2, IconBell, IconShieldHalf, IconFolder, IconGitBranch, IconPlug, IconActivity, IconDeviceDesktop, IconBolt, IconSearch, IconX, IconMenu2, IconSitemap } from "@tabler/icons-react";
import { type AgentProviderKind, type AnalyzeMode, type ProviderSettings, useT, useAllSettings, OPEN_SETTINGS_EVENT, type ThemeId } from "@mustard/core";
import type { LearnProviderMode, ModeModels, ModeProviders } from "../../lib/modeProviders";
import { XIcon } from "../learning/icons";
import { searchSettings } from "./settingsSearchIndex";
import { useAgentForm } from "./agentForm";
import ShortcutsSection from "./ShortcutsSection";
import UpdateSection from "./UpdateSection";
import BrowserSection from "./BrowserSection";
import CodeDiffSection from "./CodeDiffSection";
import CrewPermSection from "./CrewPermSection";
import ComputerUseSection from "./ComputerUseSection";
import ChatSettingsSection from "./ChatSettingsSection";
import VoiceSection from "./VoiceSection";
import QuickCommandsSection from "./QuickCommandsSection";
import AppearanceSection from "./AppearanceSection";
import LanguageSection from "./LanguageSection";
import NotificationsSection, { canDockBadge } from "./NotificationsSection";
import ConfirmSection from "./ConfirmSection";
import TerminalSection from "./TerminalSection";
import WorkspaceSection from "./WorkspaceSection";
import GitSection from "./GitSection";
import AgentsSection from "./AgentsSection";
import CatchupSection from "./CatchupSection";
import ArchSection from "./ArchSection";
import IntegrationsSection from "./IntegrationsSection";
import LearningSection from "./LearningSection";
import ExclusionSection from "./ExclusionSection";
import ChangedSection, { changedSettings } from "./ChangedSection";
import { changedAgents } from "./settingsKeys";

interface SettingsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  variant?: "drawer" | "modal"; // drawer=우측 슬라이드(기본), modal=중앙 팝업(워크스페이스, #752)
  settings: ProviderSettings;
  onSave: (next: ProviderSettings) => void;
  excludedTerms?: string[];
  onRemoveExclusion?: (mode: AnalyzeMode, text: string) => void;
  theme: ThemeId;
  onThemeChange: (next: ThemeId) => void;
  // 학습 전용 설정 노출 여부(#896 서브6). false=Mustard-only → 카드애니·암기provider·제외용어 숨김.
  showLearning?: boolean;
  // 카드보기 날아오는 애니메이션 on/off (#641). 학습 전용(showLearning=false면 미사용).
  cardFlyAnimation?: boolean;
  onCardFlyAnimationChange?: (next: boolean) => void;
  // 학습모듈 모드별 provider(#985). id undefined = 기본값 따라감. 학습 전용.
  modeProviders?: ModeProviders;
  onModeProviderChange?: (mode: LearnProviderMode | "default", id: AgentProviderKind | undefined) => void;
  // 모드별 모델(#987). model undefined = 그 provider 기본 모델.
  modeModels?: ModeModels;
  onModeModelChange?: (mode: LearnProviderMode | "default", model: string | undefined) => void;
  // nunopi 학습 모듈 설치/사용 토글(#924) — 온보딩 외 설정서도. 핸들러 있으면 nunopi 섹션 노출.
  // apps/mustard는 isNunopiEnabled/setNunopiEnabled 주입(변경 시 reload로 게이트 반영). apps/nunopi 스탠드얼론은 미주입.
  nunopiEnabled?: boolean;
  onNunopiEnabledChange?: (on: boolean) => void;
  // 머스타드 전용 섹션(터미널·워크스페이스·Git·캐치업·연동) 표시(#1116). apps/nunopi 스탠드얼론은 false.
  workspaceSettings?: boolean;
  // 에이전트 CLI 상태 목록의 브랜드 로고(#1171) — AgentLogo는 apps 소유(패키지 경계)라 주입. 없으면 이름만.
  agentLogo?: (id: string) => ReactNode;
  // 앱이 끼워 넣는 페이지(#1507 봇·레포별) — label = 문구 키. 상수로 넘길 것.
  appPages?: { id: string; label: string; Icon: typeof IconPalette; Page: ComponentType; group?: string; needs?: string }[]; // group = 문구 키(없으면 봇·레포), needs = 있어야 보이는 데스크톱 기능
}

export default function SettingsDrawer({
  isOpen,
  onClose,
  variant = "drawer",
  settings,
  onSave,
  excludedTerms = [],
  onRemoveExclusion,
  theme,
  onThemeChange,
  showLearning = true,
  cardFlyAnimation = true,
  onCardFlyAnimationChange,
  modeProviders = {},
  onModeProviderChange,
  modeModels = {},
  onModeModelChange,
  nunopiEnabled,
  onNunopiEnabledChange,
  workspaceSettings = true,
  agentLogo,
  appPages = [],
}: SettingsDrawerProps) {
  const t = useT(), all = useAllSettings();
  const [activeSection, setActiveSection] = useState("set-appearance"); // 좌측 선택 = 우측 그 섹션만 렌더(#925). 훅은 early-return 위에.
  useEffect(() => { // #1359 openSettings(섹션) — 그 섹션으로 이동
    const on = (e: Event) => { const id = (e as CustomEvent<string>).detail; if (typeof id === "string" && id) setActiveSection(id); };
    window.addEventListener(OPEN_SETTINGS_EVENT, on);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, on);
  }, []);
  const form = useAgentForm({ settings, onSave, isOpen, active: activeSection === "set-agents" });

  // 설정 검색(#1195) — 사이드바 맨 위 검색칸. 결과를 고르면 그 섹션으로 가서 그 항목 줄로 스크롤 + 잠깐 강조.
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [jump, setJump] = useState<{ label: string; n: number } | null>(null); // 이동 후 찾을 항목 이름(n = 같은 항목 다시 눌러도 다시 강조)
  const [menu, setMenu] = useState(false); // #1507 좁은 창(720px 아래)에서 왼쪽 메뉴를 펼쳤나 — 넓은 창에서는 늘 보임
  const navRef = useRef<HTMLElement>(null), menuBtn = useRef<HTMLButtonElement>(null), toSearch = useRef(false);
  useEffect(() => { // 펼치면 메뉴 안으로 포커스, Esc = 접고 버튼으로 돌아감
    if (!menu) return;
    if (toSearch.current) { toSearch.current = false; searchRef.current?.focus(); }
    else if (!navRef.current?.contains(document.activeElement)) (navRef.current?.querySelector<HTMLElement>('[aria-current="true"]') ?? navRef.current?.querySelector("button"))?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenu(false); menuBtn.current?.focus(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);
  const go = (id: string) => { setActiveSection(id); setMenu(false); };
  const searchRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // ⌘F(Ctrl+F) = 검색칸 — 설정이 열려 있을 때만(설정은 전체 화면이라 터미널 ⌘F와 안 겹침)
  useEffect(() => {
    if (!isOpen) return;
    // 맥은 ⌘F만(Ctrl+F는 커서 이동), 그 밖은 Ctrl+F. 글자 말고 키 위치로(한글 입력 상태에서도). 다른 입력칸에 있으면 그 칸 기본 동작(리뷰)
    const mac = /Mac/i.test(navigator.platform);
    const onKey = (e: KeyboardEvent) => {
      if ((e.key.toLowerCase() !== "f" && e.code !== "KeyF") || e.shiftKey || e.altKey || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return;
      const tg = e.target as HTMLElement | null;
      if (tg && tg !== searchRef.current && (tg.closest("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, [contenteditable='true']"))) return;
      e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select();
      if (document.activeElement !== searchRef.current) { toSearch.current = true; setMenu(true); } // 접힌 메뉴라 포커스가 안 감 — 펴진 뒤에
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen]);
  // 이동한 섹션에서 그 항목 이름 글자를 가진 가장 안쪽 요소 → 그 줄로 스크롤·강조(항목마다 id를 박지 않음)
  useEffect(() => {
    if (!jump) return;
    let tries = 0, timer: ReturnType<typeof setTimeout> | undefined, flash: ReturnType<typeof setTimeout> | undefined, flashed: HTMLElement | null = null, added: string[] = [];
    // 섹션 내용이 늦게 그려질 수 있어(감지·불러오기) 1초 동안 몇 번 더 찾음(리뷰)
    const find = () => {
      const root = contentRef.current; if (!root) return;
      const want = jump.label.trim();
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let hit: HTMLElement | null = null;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const txt = (n.textContent ?? "").trim();
        if (txt === want || (!hit && txt.startsWith(want))) { hit = n.parentElement; if (txt === want) break; }
      }
      if (!hit) { if (++tries < 10) timer = setTimeout(find, 100); else root.scrollTo({ top: 0 }); return; }
      // 그 줄 = 항목 글자에서 위로 — 글자가 적고 자식이 몇 개 안 되는 블록까지만(묶음 전체를 강조하지 않게, 리뷰)
      let row: HTMLElement = hit;
      // 줄 모양(label·좌우 배치·목록 항목)을 만나면 거기서 멈춤(리뷰)
      while (!row.matches("label, li, .justify-between") && row.parentElement && row.parentElement !== root && row.parentElement.childElementCount <= 3 && (row.parentElement.textContent ?? "").length < 300) row = row.parentElement;
      row.scrollIntoView({ block: "center", behavior: "smooth" });
      // 줄에 딱 붙은 테두리 대신 바깥으로 번지는 은은한 머스타드빛 + 배경, 1.4초 뒤 스르륵 사라짐(유저: 테두리가 너무 딱 맞아 별로)
      // 줄에 원래 있던 클래스는 안 건드리게 — 새로 붙인 것만 기억했다가 그것만 뗌(리뷰)
      const GLOW = ["bg-mustard-400/10", "ring-[10px]", "ring-mustard-400/10"];
      added = ["rounded-xl", "transition-all", "duration-700", ...GLOW].filter((c) => !row.classList.contains(c));
      const glow = added.filter((c) => GLOW.includes(c)), rest = added.filter((c) => !GLOW.includes(c));
      row.classList.add(...added); flashed = row;
      flash = setTimeout(() => {
        row.classList.remove(...glow);
        flash = setTimeout(() => { row.classList.remove(...rest); flashed = null; }, 700);
      }, 1400);
    };
    const raf = requestAnimationFrame(find);
    return () => { cancelAnimationFrame(raf); if (timer) clearTimeout(timer); if (flash) clearTimeout(flash); flashed?.classList.remove(...added); }; // 다음 이동·닫기 때 강조 정리(리뷰)
  }, [jump]); // 결과를 고를 때만(jump가 바뀔 때만) 찾음 — 섹션을 옮겨도 옛 이름으로 다시 찾지 않게(리뷰). rAF라 섹션이 그려진 뒤 찾음

  if (!isOpen) return null;

  // 풀페이지 설정(#925) — 좌측 섹션 사이드바(스크롤 앵커) + 우측 내용. variant는 이제 무시(항상 풀페이지).
  // 좌측 nav 그룹(#983) — 순서 = 그룹 순서. 그룹 첫 항목 위에 헤더.
  const SECTIONS: { id: string; label: string; Icon: typeof IconPalette; show: boolean; group: string }[] = [
    { id: "set-appearance", label: t("settings.screen"), Icon: IconPalette, show: true, group: t("settings.groupGeneral") },
    { id: "set-language", label: t("settings.language"), Icon: IconLanguage, show: true, group: t("settings.groupGeneral") },
    { id: "set-notifications", label: t("settings.notifications"), Icon: IconBell, show: true, group: t("settings.groupGeneral") },
    { id: "set-confirm", label: t("settings.confirmations"), Icon: IconShieldHalf, show: true, group: t("settings.groupGeneral") },
    { id: "set-update", label: t("update.section"), Icon: IconRefresh, show: workspaceSettings && typeof window !== "undefined" && !!window.nunopiDesktop?.checkUpdate, group: t("settings.groupGeneral") }, // #1200
    { id: "set-terminal", label: t("settings.terminalSection"), Icon: IconTerminal2, show: workspaceSettings, group: t("settings.groupEnvironment") },
    { id: "set-workspace", label: t("settings.workspaceSection"), Icon: IconFolder, show: workspaceSettings, group: t("settings.groupEnvironment") },
    { id: "set-code", label: t("codeDiff.section"), Icon: IconCode, show: workspaceSettings, group: t("settings.groupEnvironment") }, // #1218
    { id: "set-git", label: t("settings.gitSection"), Icon: IconGitBranch, show: workspaceSettings, group: t("settings.groupEnvironment") },
    { id: "set-quick", label: t("quick.title"), Icon: IconBolt, show: workspaceSettings, group: t("settings.groupEnvironment") }, // #1194
    { id: "set-browser", label: t("browser.section"), Icon: IconWorld, show: workspaceSettings, group: t("settings.groupEnvironment") }, // #1209
    { id: "set-shortcuts", label: t("settings.shortcutsSection"), Icon: IconKeyboard, show: true, group: t("settings.groupEnvironment") }, // #1027
    ...appPages.filter((p) => !p.group).map((p) => ({ id: p.id, label: t(p.label), Icon: p.Icon, show: true, group: t("settings.groupBots") })),
    { id: "set-agents", label: t("settings.provider"), Icon: IconRobot, show: true, group: t("settings.groupAgents") },
    ...appPages.filter((p) => p.group).map((p) => ({ id: p.id, label: t(p.label), Icon: p.Icon, show: !p.needs || (typeof window !== "undefined" && !!(window.nunopiDesktop as unknown as Record<string, unknown> | undefined)?.[p.needs]), group: t(p.group!) })), // #1517
    { id: "set-catchup", label: t("settings.catchupSection"), Icon: IconActivity, show: workspaceSettings, group: t("settings.groupAgents") }, // #1049
    { id: "set-arch", label: t("settings.archSection"), Icon: IconSitemap, show: workspaceSettings, group: t("settings.groupAgents") }, // #1322
    { id: "set-integrations", label: t("settings.integrations"), Icon: IconPlug, show: workspaceSettings, group: t("settings.groupAgents") },
    { id: "set-crew", label: t("crewPerm.section"), Icon: IconLayoutKanban, show: workspaceSettings, group: t("settings.groupAgents") }, // #1279
    { id: "set-chat", label: t("chatSet.section"), Icon: IconMessageCircle, show: workspaceSettings, group: t("settings.groupAgents") }, // #1341 채팅 모드
    { id: "set-voice", label: t("voice.section"), Icon: IconMicrophone, show: workspaceSettings && typeof window !== "undefined" && !!(window as unknown as { nunopiDesktop?: { dictation?: unknown } }).nunopiDesktop?.dictation, group: t("settings.groupAgents") }, // #1341 받아쓰기
    { id: "set-computer", label: t("settings.computer"), Icon: IconDeviceDesktop, show: workspaceSettings && typeof window !== "undefined" && !!window.nunopiDesktop?.computer, group: t("settings.groupAgents") }, // #1175
    { id: "set-nunopi", label: t("settings.nunopiModule"), Icon: IconSparkles, show: !!onNunopiEnabledChange, group: t("settings.groupAgents") },
  ];
  // #1195 검색 결과 — 섹션 이름은 SECTIONS에서, 안 보이는 섹션은 뺌. 결과는 싸서 매 렌더 계산(이 아래는 훅을 못 씀).
  const hiddenRows = [...(workspaceSettings ? [] : ["settings.confirmSkipDeleteChat", "settings.confirmSkipDeleteAuto"]), ...(canDockBadge() ? [] : ["settings.dockBadge"])]; // #1509
  const hits = q.trim() ? searchSettings(q, (k) => t(k), (id) => SECTIONS.find((x) => x.id === id)?.label ?? id, (id, item) => !!SECTIONS.find((x) => x.id === id)?.show && !(item && hiddenRows.includes(item))) : [];
  const openHit = (h: { section: string; label: string }) => { go(h.section); setJump((p) => ({ label: h.label, n: (p?.n ?? 0) + 1 })); };
  const changed = changedSettings(all, (id) => !!SECTIONS.find((x) => x.id === id)?.show).length + (changedAgents(all).length ? 1 : 0); // #1507
  void variant;
  return (
    <div className="fixed inset-0 z-[90] flex bg-white text-zinc-900 dark:bg-[var(--ink)] dark:text-zinc-100">
      {/* 좌측 섹션 사이드바 — 상단 titlebar 공간(pt) 확보(macOS 신호등 버튼 겹침 방지) + 창 이동 드래그. */}
      {/* 좁은 창에서는 접어 두고 [메뉴]로 내용 위에 펼침(#1507) */}
      {menu && <div className="absolute inset-0 z-10 bg-black/40 min-[720px]:hidden" onClick={() => { setMenu(false); menuBtn.current?.focus(); }} aria-hidden />}
      <nav ref={navRef} onBlur={(e) => { if (menu && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setMenu(false); }}
        className={`titlebar-drag flex w-56 shrink-0 flex-col gap-0.5 border-r border-zinc-200 px-3 pb-3 pt-10 dark:border-zinc-800 max-[719px]:absolute max-[719px]:inset-y-0 max-[719px]:left-0 max-[719px]:z-20 max-[719px]:bg-white max-[719px]:shadow-xl max-[719px]:dark:bg-[var(--ink)] ${menu ? "" : "max-[719px]:hidden"}`}>
        <button type="button" onClick={onClose} className="mb-2 flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200">
          <IconArrowLeft size={16} stroke={2} aria-hidden /> {t("settings.backToApp")}
        </button>
        {/* 설정 검색(#1195) */}
        <label data-no-drag className="mb-2 flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1.5 focus-within:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900">
          <IconSearch size={14} className="shrink-0 text-zinc-400" aria-hidden />
          <input ref={searchRef} value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} placeholder={t("settings.searchPh")} aria-label={t("settings.search")}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return; // 한글 조합 중
              if (e.key === "ArrowDown") { e.preventDefault(); setSel((v) => Math.min(v + 1, Math.max(0, hits.length - 1))); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setSel((v) => Math.max(0, v - 1)); }
              else if (e.key === "Enter" && hits[sel]) { e.preventDefault(); openHit(hits[sel]); }
              else if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); setQ(""); }
            }}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-zinc-800 outline-none placeholder:text-zinc-400 dark:text-zinc-100" />
          {q ? <button type="button" onClick={() => { setQ(""); searchRef.current?.focus(); }} aria-label={t("settings.searchClear")} className="rounded p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"><IconX size={12} aria-hidden /></button>
            : <kbd className="shrink-0 rounded border border-zinc-300 px-1 font-mono text-[10px] text-zinc-400 dark:border-zinc-600">{typeof navigator !== "undefined" && /Mac/i.test(navigator.platform) ? "⌘F" : "Ctrl+F"}</kbd>}
        </label>
        {q.trim() ? (
          hits.length === 0 ? <p className="px-2.5 py-2 text-[12px] text-zinc-400 dark:text-zinc-500">{t("settings.searchNone")}</p> : (
            <div data-no-drag className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
              {hits.map((h, i) => {
                const sec = SECTIONS.find((x) => x.id === h.section);
                const newSec = i === 0 || hits[i - 1].section !== h.section;
                return (
                  <Fragment key={`${h.section}:${h.label}:${i}`}>
                    {/* 섹션 줄 — 왼쪽 메뉴와 같은 아이콘·이름, 누르면 그 섹션으로 */}
                    {newSec && sec && (
                      <button type="button" onClick={() => go(sec.id)}
                        className={`mt-1.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-semibold transition hover:bg-zinc-100 dark:hover:bg-zinc-800 ${activeSection === sec.id ? "text-zinc-900 dark:text-zinc-50" : "text-zinc-600 dark:text-zinc-300"}`}>
                        <sec.Icon size={16} stroke={1.75} className={`shrink-0 ${activeSection === sec.id ? "text-mustard-500" : "text-zinc-400 dark:text-zinc-500"}`} aria-hidden />{sec.label}
                      </button>
                    )}
                    {/* 항목 — 들여 쓰고 왼쪽 안내선, 고른 것은 안내선이 머스타드색 */}
                    <div className="ml-[17px] border-l border-zinc-200 pl-2 dark:border-zinc-700/80">
                      <button type="button" onClick={() => { setSel(i); openHit(h); }} onMouseEnter={() => setSel(i)}
                        className={`relative block w-full rounded-lg px-2.5 py-1.5 text-left transition ${i === sel ? "bg-zinc-100 dark:bg-zinc-800" : "hover:bg-zinc-100 dark:hover:bg-zinc-800"}`}>
                        {i === sel && <span className="absolute -left-[9px] top-1.5 bottom-1.5 w-0.5 rounded-full bg-mustard-500" aria-hidden />}
                        <span className="block truncate text-[12.5px] text-zinc-700 dark:text-zinc-200">{h.label}</span>
                        {h.desc && <span className="block truncate text-[11px] text-zinc-400 dark:text-zinc-500">{h.desc}</span>}
                      </button>
                    </div>
                  </Fragment>
                );
              })}
            </div>
          )
        ) : <div className="nunopi-scroll -mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1">{/* 창이 낮으면 메뉴만 스크롤 */}
        {/* #1507 바꾼 것만 모아 보기 — 있을 때만(보고 있는 중에는 0이 돼도 남김) */}
        {/* 바꾼 것이 없어도 보임 — 새 컴퓨터에서 설정 파일을 가져오는 곳 */}
        <button type="button" aria-current={activeSection === "set-changed"} onClick={() => go("set-changed")}
          className={`mb-1 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition ${activeSection === "set-changed" ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50" : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-50"}`}>
          <IconAdjustments size={16} stroke={1.75} className={`shrink-0 ${activeSection === "set-changed" ? "text-mustard-500" : "text-zinc-400 dark:text-zinc-500"}`} aria-hidden /> <span className="min-w-0 flex-1 truncate">{t("settings.changed")}</span>
          {changed > 0 && <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">{changed}</span>}
        </button>
        {SECTIONS.filter((s) => s.show).map((s, i, arr) => {
          const on = activeSection === s.id;
          const header = i === 0 || arr[i - 1].group !== s.group;
          return (
            <Fragment key={s.id}>
            {header && (
              <div className={`px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-400 dark:text-zinc-500 ${i === 0 ? "pt-1" : "pt-4"}`}>{s.group}</div>
            )}
            <button type="button" aria-current={on} onClick={() => go(s.id)}
              className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition ${on ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50" : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-50"}`}>
              <s.Icon size={16} stroke={1.75} className={`shrink-0 ${on ? "text-mustard-500" : "text-zinc-400 dark:text-zinc-500"}`} aria-hidden /> {s.label}
            </button>
            </Fragment>
          );
        })}</div>}
      </nav>
      {/* 우측 내용 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="titlebar-drag flex items-center justify-between gap-2 border-b border-zinc-200 px-6 py-4 dark:border-zinc-800 max-[719px]:px-4 max-[719px]:pt-10">
          <button ref={menuBtn} type="button" onClick={() => setMenu(true)} aria-label={t("settings.menu")} title={t("settings.menu")} aria-expanded={menu}
            className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 min-[720px]:hidden"><IconMenu2 size={16} stroke={2} aria-hidden /></button>
          <h2 className="min-w-0 flex-1 text-sm font-semibold text-zinc-900 dark:text-zinc-50">
            {t("settings.title")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            aria-label={t("settings.close")}
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        <div ref={contentRef} className="flex-1 overflow-y-auto px-6 py-5 max-[719px]:px-4">
        {/* 내용 폭 제한(#983) — 넓은 창서 카드가 끝까지 늘어나지 않게 가운데 정렬. */}
        <div className="mx-auto w-full max-w-3xl space-y-4">
          {/* 섹션 제목(#983) — 카드 밖 페이지 제목. 카드 안 중복 h3는 제거(하위 카드 제목은 유지). */}
          <h2 className="pb-1 text-xl font-semibold text-zinc-900 dark:text-zinc-50">
            {activeSection === "set-changed" ? t("settings.changed") : SECTIONS.find((s) => s.id === activeSection)?.label}
          </h2>
          {activeSection === "set-changed" && <ChangedSection sections={SECTIONS} onOpen={(section, label) => openHit({ section, label })} />}
          {appPages.map((p) => activeSection === p.id && <p.Page key={p.id} />)}
          {activeSection === "set-appearance" && <AppearanceSection theme={theme} onThemeChange={onThemeChange} />}
          {activeSection === "set-language" && <LanguageSection />}
          {activeSection === "set-notifications" && <NotificationsSection />}
          {activeSection === "set-confirm" && <ConfirmSection workspace={workspaceSettings} />}
          {activeSection === "set-update" && <UpdateSection />}
          {activeSection === "set-terminal" && <TerminalSection />}
          {activeSection === "set-workspace" && <WorkspaceSection />}
          {activeSection === "set-code" && <CodeDiffSection />}
          {activeSection === "set-git" && <GitSection modeProviders={modeProviders} />}
          {activeSection === "set-quick" && <section id="set-quick" className="scroll-mt-4"><QuickCommandsSection /></section>}
          {activeSection === "set-browser" && <BrowserSection />}
          {activeSection === "set-shortcuts" && <ShortcutsSection />}
          {activeSection === "set-agents" && <AgentsSection form={form} workspaceSettings={workspaceSettings} agentLogo={agentLogo} />}
          {activeSection === "set-catchup" && <CatchupSection modeProviders={modeProviders} />}
          {activeSection === "set-arch" && <ArchSection modeProviders={modeProviders} />}
          {activeSection === "set-integrations" && <IntegrationsSection modeProviders={modeProviders} />}
          {activeSection === "set-crew" && <CrewPermSection />}
          {activeSection === "set-chat" && <ChatSettingsSection />}
          {activeSection === "set-voice" && <VoiceSection />}
          {activeSection === "set-computer" && <section id="set-computer" className="scroll-mt-4"><ComputerUseSection /></section>}
          {activeSection === "set-nunopi" && (
            <LearningSection showLearning={showLearning} cardFlyAnimation={cardFlyAnimation} onCardFlyAnimationChange={onCardFlyAnimationChange} modeProviders={modeProviders} onModeProviderChange={onModeProviderChange}
              modeModels={modeModels} onModeModelChange={onModeModelChange} nunopiEnabled={nunopiEnabled} onNunopiEnabledChange={onNunopiEnabledChange} />
          )}
          {/* 제외 목록 — nunopi 설정 아래(유저 요청). 학습 기능이라 nunopi 학습 모듈 탭에(그 탭이 없는 단독 앱은 프로바이더 탭에). Mustard-only서 숨김. */}
          {showLearning && activeSection === (onNunopiEnabledChange ? "set-nunopi" : "set-agents") && <ExclusionSection excludedTerms={excludedTerms} onRemoveExclusion={onRemoveExclusion} />}

          {!appPages.some((p) => p.id === activeSection) && ( /* 봇·레포 설정은 파일에 저장됨(#1507) */
            <p className="text-xs text-zinc-400 dark:text-zinc-500">
              {t("settings.storageNote")}
            </p>
          )}
        </div>
        </div>

      </div>
    </div>
  );
}
