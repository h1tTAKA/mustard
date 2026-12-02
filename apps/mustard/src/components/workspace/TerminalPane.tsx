"use client";
// 워크스페이스 터미널 멀티탭(#678) — 탭 바 + 활성 터미널. pty는 메인서 id별로 생존(#647 A안).
// 활성 탭만 렌더(전환 시 remount → scrollback 재생). 탭 목록은 레포별 localStorage 영속.
import { launchOpts, liftStoredArgs } from "@/lib/agentLaunch";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconPlus, IconX, IconTerminal2, IconMessageCircle, IconRobot } from "@tabler/icons-react";
import { useShortcut, useT, isCurrentTerminalDark, getSetting, CKEYS, CHATKEYS, CHAT_DEFAULTS, useConfirm, pickDefaultAgent, agentEnabled, sortAgents, markAgentUsed } from "@mustard/core";
import Terminal from "@/components/workspace/Terminal";
import ChatPane, { CHAT_HANDOFF_EVENT } from "@/components/workspace/ChatPane";
import { CHAT_FOCUS_EVENT } from "@/lib/browser/sendTarget";
import PaneStart from "@/components/workspace/PaneStart";
import HandToBot from "@/components/workspace/HandToBot";
import type { Provider } from "@/components/workspace/ChatComposer";
import { AgentLogo, AGENT_META, type AgentId } from "@/components/workspace/AgentLogo";
import { AgentStateIcon } from "@/components/workspace/AgentStateIcon";
import { clearUnread, isUnread, sessionState, useAgentSessionStates } from "@/lib/agentSessionStates";

interface Tab { id: string; title: string; customTitle?: string } // customTitle=유저 더블클릭 리네임(최우선, 영속)
const genId = () => globalThis.crypto?.randomUUID?.() ?? String(Math.random()).slice(2);
// 새 탭 번호 = 현재 안 쓰는 가장 낮은 양수(#756). 닫은 자리를 다시 채워 "터미널 4처럼 계속 증가" 방지.
// 제목 끝 숫자로 판별(모든 로케일 포맷이 "… {n}"이라 안전).
// #1125 저장된 기본 탭 이름("터미널 N" — 만들 때 언어로 굳음)은 번호만 살려 보여 줄 때 번역. 번호 없는 이름은 그대로.
const tabNum = (title: string) => title.match(/(\d+)\s*$/)?.[1];
function nextNum(tabs: Tab[]): number {
  const used = new Set<number>();
  for (const tb of tabs) { const m = tb.title.match(/(\d+)\s*$/); if (m) used.add(parseInt(m[1], 10)); }
  let n = 1; while (used.has(n)) n += 1;
  return n;
}

function loadTabs(store: string, firstTitle: string): { tabs: Tab[]; activeId: string } {
  const fresh = () => { const id = genId(); return { tabs: [{ id, title: firstTitle }], activeId: id }; };
  if (typeof localStorage === "undefined") return fresh();
  try {
    const raw = localStorage.getItem(store);
    if (!raw) return fresh();
    const p = JSON.parse(raw) as { tabs?: Tab[]; activeId?: string };
    if (!Array.isArray(p.tabs) || !p.tabs.length) return fresh();
    const tabs = p.tabs.filter((t) => t && typeof t.id === "string");
    if (!tabs.length) return fresh();
    const activeId = p.activeId && tabs.some((t) => t.id === p.activeId) ? p.activeId : tabs[0].id;
    return { tabs, activeId };
  } catch { return fresh(); }
}

// #989 알림 클릭 → 그 레포의 그 터미널 탭으로. 패널이 이미 떠 있으면 이벤트로, 아직 안 떴으면(첫 방문) 마운트 때 소비.
const FOCUS_EVENT = "mustard:focus-term";
const pendingFocus = new Map<string, { id: string; kind: "term" | "chat" }>(); // cwd → 탭 id(#1372 채팅 탭도)
export function requestTerminalFocus(cwd: string, termId: string, kind: "term" | "chat" = "term") {
  pendingFocus.set(cwd, { id: termId, kind });
  window.dispatchEvent(new CustomEvent(FOCUS_EVENT, { detail: { cwd } }));
}

export default function TerminalPane({ cwd, active: paneActive = true }: { cwd: string; active?: boolean }) {
  const t = useT();
  const termLabel = (title: string) => { const n = tabNum(title); return n ? t("workspace.terminalTab", { n }) : title; };
  const store = `nunopi:ws-terms:${cwd}`;
  const initial = useMemo(() => loadTabs(store, t("workspace.terminalTab", { n: 1 })), []); // eslint-disable-line react-hooks/exhaustive-deps -- 마운트 1회 복원(cwd 변경은 아래 이펙트)
  const [tabs, setTabs] = useState<Tab[]>(initial.tabs);
  const [activeId, setActiveId] = useState<string>(initial.activeId);
  const curStore = useRef(store);
  const modeKey = `nunopi:ws-termmode:${cwd}`;
  // 레포마다 마지막 모드, 처음이면 설정 > 채팅의 기본 화면
  const readMode = (k: string): "term" | "chat" => { try { const v = localStorage.getItem(k); return v === "chat" || v === "term" ? v : getSetting<string>(CHATKEYS.defaultView, CHAT_DEFAULTS.defaultView) === "chat" ? "chat" : "term"; } catch { return "term"; } };
  // 처음 여는 레포(탭 기록·모드 기록 둘 다 없음) + 설정이 '물어보기'면 시작 고르기 화면(PaneStart)
  const firstOpen = (st: string, mk: string) => { try { return !localStorage.getItem(st) && !localStorage.getItem(mk) && getSetting<string>(CHATKEYS.defaultView, CHAT_DEFAULTS.defaultView) === "ask"; } catch { return false; } };
  const [startState, setStartState] = useState(() => ({ key: store, on: firstOpen(store, modeKey) }));
  const starting = startState.key === store && startState.on;
  const [chatInit, setChatInit] = useState<{ provider: Provider; model?: string; text?: string } | undefined>(undefined);
  const [modeState, setModeState] = useState<{ key: string; mode: "term" | "chat" }>(() => ({ key: modeKey, mode: readMode(modeKey) }));
  const mode = modeState.key === modeKey ? modeState.mode : readMode(modeKey); // 레포(cwd)가 바뀌면 그 레포 모드
  const setMode = (m: "term" | "chat") => { setModeState({ key: modeKey, mode: m }); try { localStorage.setItem(modeKey, m); } catch { /* 저장 못 해도 동작 */ } };
  const confirm = useConfirm();

  // 폴더(cwd) 바뀌면 그 레포 탭셋 재로드(첫 마운트는 lazy init).
  useEffect(() => {
    if (curStore.current === store) return;
    curStore.current = store;
    setStartState({ key: store, on: firstOpen(store, `nunopi:ws-termmode:${cwd}`) }); // 탭 기록을 쓰기 전에 판정
    const d = loadTabs(store, t("workspace.terminalTab", { n: 1 }));
    setTabs(d.tabs); setActiveId(d.activeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- store 변경만
  }, [store]);

  // #989 알림 클릭 포커스 — 마운트 시 + 이벤트 시 대기 요청 소비(그 cwd에 그 탭이 있을 때만).
  useEffect(() => {
    const take = () => {
      const p = pendingFocus.get(cwd);
      if (!p) return;
      pendingFocus.delete(cwd);
      if (p.kind === "chat") { // #1372 채팅 탭으로 — 채팅 모드로 바꾸고 그 채팅을 활성으로(ChatPane이 이미 떠 있으면 이벤트로)
        try { localStorage.setItem(`nunopi:ws-chat-active:${cwd}`, p.id); } catch { /* 이벤트로 */ }
        setMode("chat");
        window.dispatchEvent(new CustomEvent(CHAT_FOCUS_EVENT, { detail: { cwd, id: p.id } }));
        return;
      }
      if (tabs.some((x) => x.id === p.id)) { setMode("term"); setActiveId(p.id); }
    };
    take();
    const h = (e: Event) => { if ((e as CustomEvent<{ cwd: string }>).detail?.cwd === cwd) take(); };
    window.addEventListener(FOCUS_EVENT, h);
    return () => window.removeEventListener(FOCUS_EVENT, h);
  }, [cwd, tabs]); // eslint-disable-line react-hooks/exhaustive-deps -- setMode는 cwd(modeKey)에만 기대고 cwd는 이미 있음

  // 탭 목록 영속.
  useEffect(() => {
    try { localStorage.setItem(store, JSON.stringify({ tabs, activeId })); } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 데이터 변경 시 저장(store는 클로저 현재값)
  }, [tabs, activeId]);

  function addTab() {
    const id = genId();
    // 번호는 functional update 안에서 최신 prev로 계산 — 연타 시 중복 번호 방지.
    setTabs((prev) => [...prev, { id, title: t("workspace.terminalTab", { n: nextNum(prev) }) }]);
    setActiveId(id);
  }
  async function closeTab(id: string) {
    // #929 실행 중(에이전트 돌아가는) 터미널은 설정이 켜져 있으면 닫기 전 확인.
    if (agentById[id] && getSetting<boolean>(CKEYS.confirmCloseTerminal, false)) {
      if (!(await confirm({ title: t("workspace.closeTermRunningTitle"), message: t("workspace.closeTermRunningMsg"), confirmText: t("workspace.closeTab"), tone: "warn" }))) return;
    }
    try { window.nunopiDesktop?.terminal?.kill({ id }); } catch { /* ignore */ } // pty 정리(좀비 방지)
    const next = tabs.filter((x) => x.id !== id);
    if (!next.length) { // 마지막 탭 → 새 빈 탭으로 대체 + 그 탭 활성(번호 1로 리셋)
      const nt = { id: genId(), title: t("workspace.terminalTab", { n: 1 }) };
      setTabs([nt]); setActiveId(nt.id);
      return;
    }
    setTabs(next);
    if (activeId === id) setActiveId(next[next.length - 1].id); // 활성 닫으면 마지막으로
  }

  const active = tabs.find((x) => x.id === activeId) ?? tabs[0];
  // #1217 지금 보이는 터미널 탭(레포 탭 활성 + 창 포커스)이면 "안 봄" 점을 지움 — 상태가 바뀔 때·창에 돌아올 때
  const sessVer = useAgentSessionStates(); // #1036 탭별 에이전트 상태가 바뀌면 다시 그림(WorkspaceTabs 폴링 결과 공유)
  useEffect(() => {
    const clear = () => { if (paneActive && active && document.hasFocus()) clearUnread(active.id); };
    clear();
    window.addEventListener("focus", clear);
    return () => window.removeEventListener("focus", clear);
  }, [paneActive, active, sessVer]);
  // 활성 터미널 탭이 오버플로로 스크롤 밖이면 안 보임(#801) — 활성 탭에 콜백 ref로 스크롤 인투 뷰.
  // (터미널 자동 펴기는 N/A: 접히면 pane·+버튼이 dock에서 제거돼 외부 "열기" 트리거가 없고, 재표시는 헤더 토글=이미 펴짐.)
  const scrollTabIntoView = useCallback((el: HTMLElement | null) => { el?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, []);

  // 탭별 실행 중 에이전트(#803) — main이 버퍼 파싱으로 판정한 agent id(node 래퍼 CLI도 잡음). 탭 이름·아이콘용.
  // pty는 push 이벤트가 없어(에이전트 실행/종료=프로세스 교체) 2s 폴링. list()는 전 세션 반환 → tab.id로 조회.
  const [agentById, setAgentById] = useState<Record<string, AgentId>>({});
  const [sessionTitleById, setSessionTitleById] = useState<Record<string, string>>({}); // #970 세션 제목(OSC 타이틀)
  useEffect(() => {
    const api = window.nunopiDesktop?.terminal;
    if (!api?.list) return;
    let alive = true;
    const tick = async () => {
      try {
        const ls = await api.list();
        // s.agent는 string|null(.cjs 경계라 타입 강제 불가) — AGENT_META 키로 검증한 값만 수용(미지 문자열→라벨/로고 조회 크래시 방지).
        if (!alive) return;
        setAgentById(Object.fromEntries(ls.filter((s) => s.agent && s.agent in AGENT_META).map((s) => [s.id, s.agent as AgentId])));
        // #970 세션 제목 — 빈 문자열은 제외(폴백=에이전트명 유지). 미판정 틱에 제목이 사라지지 않게 이전 것 보존.
        setSessionTitleById((prev) => { const next = { ...prev }; for (const s of ls) if (s.sessionTitle) next[s.id] = s.sessionTitle; return next; });
      } catch { /* ignore */ }
    };
    void tick();
    const iv = setInterval(tick, 2000);
    return () => { alive = false; clearInterval(iv); };
  }, []);

  // 탭 드래그 재정렬(#864) — 레포 탭처럼 순서 변경. 배열 순서=화면 순서, setTabs가 localStorage 영속.
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const reorderTabs = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    setTabs((prev) => {
      const from = prev.findIndex((x) => x.id === fromId);
      if (from < 0) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      const insertAt = next.findIndex((x) => x.id === toId); // 제거 후 재계산
      next.splice(insertAt < 0 ? next.length : insertAt, 0, moved); // 대상 앞에 삽입
      return next;
    });
  };

  // 더블클릭 리네임(#864) — 편집 중 탭 id + 입력값. 빈 값 확정 시 customTitle 해제(자동 이름 복귀).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const commitRename = (id: string) => {
    const v = editValue.trim();
    setTabs((prev) => prev.map((tb) => (tb.id === id ? { ...tb, customTitle: v || undefined } : tb)));
    setEditingId(null);
  };

  // ＋ 메뉴(#864) — 새 터미널 또는 에이전트 선택. 에이전트는 새 탭 생성 후 그 탭에 직접 실행(신원 확정).
  // ＋는 탭 옆(스크롤 안)에 두되, 드롭다운은 position:fixed로 띄워 overflow-x-auto 클리핑을 피한다(버튼 rect 기준 좌표).
  const [menuOpen, setMenuOpen] = useState(false);
  type TabMenu = { id: string; label: string; agent: string | null; x: number; y: number };
  const [tabMenu, setTabMenu] = useState<TabMenu | null>(null); // #1442 탭 오른쪽 클릭 메뉴
  const [handTo, setHandTo] = useState<TabMenu | null>(null); // 봇에게 넘기기 창
  const [menuPos, setMenuPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const plusRef = useRef<HTMLButtonElement>(null);
  const MENU_W = 190, MENU_H = 340; // 드롭다운 대략 크기(양축 화면밖 방지용 추정)
  // #1184 실행 메뉴 = 감지되고(ok) 켜진 에이전트만, 카탈로그 순서. 마운트·메뉴 열 때 받음(main 60초 캐시).
  const [agents, setAgents] = useState<AgentDetect[]>([]);
  const loadAgentState = () => { void window.nunopiDesktop?.detectAgents?.(false).then((r) => { if (r.ok) setAgents(r.list); }).catch(() => {}); };
  useEffect(() => { void window.nunopiDesktop?.detectAgents?.(false).then((r) => { if (r.ok) { setAgents(r.list); void liftStoredArgs(r.list.map((a) => a.id)); } }).catch(() => {}); }, []); // + 옛 추가 인자 → 권한(한 번)
  const menuAgents = sortAgents(agents.filter((a) => a.status === "ok" && agentEnabled(a.id))); // 기본 → 최근 쓴 순(우리 규칙)
  const defaultPick = pickDefaultAgent(menuAgents.map((a) => a.id), menuAgents.filter((a) => a.weak).map((a) => a.id)); // null = 셸만(또는 깔린 게 없음)
  const toggleMenu = () => {
    if (menuOpen) { setMenuOpen(false); return; }
    loadAgentState();
    const r = plusRef.current?.getBoundingClientRect();
    if (r) {
      const x = Math.max(4, Math.min(r.left, window.innerWidth - MENU_W - 4));
      const y = r.bottom + 4 + MENU_H > window.innerHeight ? Math.max(4, r.top - MENU_H - 4) : r.bottom + 4; // 아래 넘치면 위로
      setMenuPos({ x, y });
    }
    setMenuOpen(true);
  };
  const newTerminal = () => { setMenuOpen(false); addTab(); };
  // #1110 Crew 카드 넘겨받기 — 이 레포 카드면 새 탭에서 카드 작업 폴더로 이동해 그 에이전트 대화를 이어받음
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ root: string; worktree: string; provider: string }>).detail;
      if (!d || d.root !== cwd) return;
      const map: Record<string, [AgentId, string]> = { "claude-code": ["claude", "--continue"], codex: ["codex", "resume --last"], grok: ["grok", ""], cursor: ["cursor", ""], opencode: ["opencode", ""] };
      const [agent, args] = map[d.provider] ?? ["claude", "--continue"];
      const id = genId();
      setTabs((prev) => [...prev, { id, title: t("workspace.terminalTab", { n: nextNum(prev) }) }]);
      setActiveId(id);
      markAgentUsed(agent);
      void window.nunopiDesktop?.terminal?.launchAgent?.({ id, agent, dark: isCurrentTerminalDark(), ...launchOpts(agent, args), cwd: d.worktree });
    };
    window.addEventListener("mustard:crew-takeover", on);
    return () => window.removeEventListener("mustard:crew-takeover", on);
  }, [cwd, t]);
  // #1341 채팅 → 터미널 넘기기 — 채팅 에이전트는 서버가 이미 끔. 터미널 모드로 바꾸고 새 탭에서 같은 대화 resume
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ root: string; agent: string; args: string }>).detail;
      if (!d || d.root !== cwd) return;
      const id = genId();
      setModeState({ key: `nunopi:ws-termmode:${cwd}`, mode: "term" }); try { localStorage.setItem(`nunopi:ws-termmode:${cwd}`, "term"); } catch { /* 저장 못 해도 동작 */ }
      setTabs((prev) => [...prev, { id, title: t("workspace.terminalTab", { n: nextNum(prev) }) }]);
      setActiveId(id);
      markAgentUsed(d.agent);
      void window.nunopiDesktop?.terminal?.launchAgent?.({ id, agent: d.agent, dark: isCurrentTerminalDark(), ...launchOpts(d.agent, d.args) });
    };
    window.addEventListener(CHAT_HANDOFF_EVENT, on);
    return () => window.removeEventListener(CHAT_HANDOFF_EVENT, on);
  }, [cwd, t]);
  const launchInNewTab = (agent: string) => {
    setMenuOpen(false);
    markAgentUsed(agent);
    const id = genId();
    setTabs((prev) => [...prev, { id, title: t("workspace.terminalTab", { n: nextNum(prev) }) }]);
    setActiveId(id);
    // 터미널 테마(#922) + 권한·유저 인자(#927, #1184) 전달. main이 카탈로그로 명령 조립.
    void window.nunopiDesktop?.terminal?.launchAgent?.({ id, agent, dark: isCurrentTerminalDark(), ...launchOpts(agent) }); // main이 pty ensure 대기 후 커맨드 주입
  };
  // 기본 에이전트(#927) 빠른 실행 — 설정의 agent.default.
  // #1184 자동 = 감지되고 켜진 첫 에이전트(카탈로그 순서), 셸만(blank) = 새 터미널
  const launchDefaultAgent = () => {
    void (window.nunopiDesktop?.detectAgents?.(false) ?? Promise.resolve(null)).then((r) => {
      const ok = r && r.ok ? r.list.filter((a) => a.status === "ok" && agentEnabled(a.id)) : [];
      const pick = pickDefaultAgent(ok.map((a) => a.id), ok.filter((a) => a.weak).map((a) => a.id));
      if (pick) launchInNewTab(pick); else newTerminal();
    }).catch(() => newTerminal());
  };

  // #1027 터미널 탭 단축키 — 보이는(활성) 레포의 터미널 패널만 처리, 아니면 false로 다른 레포에 넘김.
  useShortcut(["term.new", "term.newAgent", "term.close", "term.next", "term.prev", ...Array.from({ length: 9 }, (_, i) => `term.goto${i + 1}`)], (d) => {
    if (!paneActive || !tabs.length || mode === "chat" || starting) return false; // 채팅 모드에선 안 보이는 터미널 탭을 건드리지 않음(리뷰)
    const i = Math.max(0, tabs.findIndex((x) => x.id === activeId));
    if (d.id === "term.new") addTab();
    else if (d.id === "term.newAgent") launchDefaultAgent();
    else if (d.id === "term.close") void closeTab(activeId);
    else if (d.id === "term.next") setActiveId(tabs[(i + 1) % tabs.length].id);
    else if (d.id === "term.prev") setActiveId(tabs[(i - 1 + tabs.length) % tabs.length].id);
    else if (d.arg) setActiveId((d.arg === 9 ? tabs[tabs.length - 1] : tabs[d.arg - 1] ?? tabs[tabs.length - 1]).id); // ⌘9 = 마지막(터미널 관례)
  });

  // #1341 터미널 ↔ 채팅 모드 — 칸 하나에 버튼 하나(유저 결정 11-14). 레포별로 기억. 터미널(pty)은 모드를 바꿔도 main에 살아 있음.
  // 버튼 하나 — 누르면 갈 모드를 보여 줌(터미널일 땐 '채팅으로', 채팅일 땐 '터미널로', 아이콘 머스타드)
  const modeToggle = (
    <button type="button" onClick={() => setMode(mode === "chat" ? "term" : "chat")}
      title={t(mode === "chat" ? "achat.switchToTerminal" : "achat.switchToChat")} aria-label={t(mode === "chat" ? "achat.switchToTerminal" : "achat.switchToChat")}
      className="my-auto mr-1 flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-zinc-500 transition hover:bg-white hover:text-mustard-600 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-mustard-400">
      {mode === "chat" ? <IconTerminal2 size={13} stroke={2} className="text-mustard-600 dark:text-mustard-400" aria-hidden /> : <IconMessageCircle size={13} stroke={2} className="text-mustard-600 dark:text-mustard-400" aria-hidden />}
      {t(mode === "chat" ? "achat.goTerminal" : "achat.goChat")}
    </button>
  );
  if (starting) return (
    <PaneStart agents={menuAgents.map((a) => ({ id: a.id, label: a.label }))} defaultPick={defaultPick}
      onTerminal={(agent) => {
        setStartState({ key: store, on: false }); setMode("term");
        if (agent && active) { markAgentUsed(agent); void window.nunopiDesktop?.terminal?.launchAgent?.({ id: active.id, agent, dark: isCurrentTerminalDark(), ...launchOpts(agent) }); } // 첫 탭에서 바로
      }}
      onChat={(provider, model, text) => { setStartState({ key: store, on: false }); setChatInit({ provider, model, text }); setMode("chat"); }} />
  );
  if (mode === "chat") return <ChatPane cwd={cwd} modeToggle={modeToggle} initial={chatInit} />;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 터미널 탭 바 — 에디터 탭 느낌(활성 상단 강조선·구분선·닫기). pr-6 외곽: 우상단 이동 그립 자리 예약(#716). */}
      <div className="flex shrink-0 items-stretch border-b border-zinc-200 bg-zinc-100/70 pr-[17px] dark:border-zinc-800 dark:bg-[var(--s-bar)]">
      <div className="nunopi-scroll flex min-w-0 flex-1 items-stretch overflow-x-auto">
        {tabs.map((tab) => {
          const on = tab.id === activeId;
          // 아이콘=에이전트 로고(실행 중)/터미널. 제목 우선순위(#970): 유저 리네임 > 세션 제목(OSC 타이틀) > 에이전트 라벨 > "터미널 N".
          const agent = agentById[tab.id] ?? null;
          const sessionTitle = sessionTitleById[tab.id];
          const label = tab.customTitle || sessionTitle || (agent ? AGENT_META[agent].label : termLabel(tab.title));
          const editing = editingId === tab.id;
          return (
            <div key={tab.id} ref={on ? scrollTabIntoView : undefined}
              draggable={!editing}
              onDragStart={(e) => { setDragId(tab.id); e.dataTransfer.effectAllowed = "move"; }}
              onDragOver={(e) => { if (dragId && dragId !== tab.id) { e.preventDefault(); setOverId(tab.id); } }}
              onDragLeave={() => setOverId((o) => (o === tab.id ? null : o))}
              onDrop={(e) => { e.preventDefault(); if (dragId) reorderTabs(dragId, tab.id); setDragId(null); setOverId(null); }}
              onDragEnd={() => { setDragId(null); setOverId(null); }}
              className={`group relative flex shrink-0 cursor-pointer items-center gap-1.5 border-r border-zinc-200 px-3 py-1.5 text-[12px] transition dark:border-zinc-800 ${on ? "bg-white text-zinc-800 dark:bg-[var(--s-pane)] dark:text-zinc-100" : "text-zinc-500 hover:bg-white/50 dark:text-zinc-400 dark:hover:bg-zinc-800/50"} ${dragId === tab.id ? "opacity-40" : ""}`}
              onClick={() => setActiveId(tab.id)}
              onContextMenu={(e) => { e.preventDefault(); setTabMenu({ id: tab.id, label, agent: agent ? AGENT_META[agent].label : null, x: Math.max(8, Math.min(e.clientX, window.innerWidth - 196)), y: Math.max(8, Math.min(e.clientY, window.innerHeight - 48)) }); }}>
              {on && <span className="absolute inset-x-0 top-0 h-0.5 bg-mustard-500" aria-hidden />}
              {overId === tab.id && <span className="absolute inset-y-0 left-0 w-0.5 bg-mustard-500" aria-hidden />}
              {agent && <AgentStateIcon state={sessionState(tab.id)} />}{/* #1036 에이전트 아이콘 왼쪽에 상태 */}
              {isUnread(tab.id) && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-mustard-500 dark:bg-mustard-400" title={t("tabs.unread")} aria-label={t("tabs.unread")} />}{/* #1217 안 본 사이 끝남·물어봄 */}
              {agent
                ? <span className="shrink-0"><AgentLogo agent={agent} size={13} /></span>
                : <IconTerminal2 size={13} stroke={2} className={`shrink-0 ${on ? "text-mustard-600 dark:text-mustard-400" : "text-zinc-400"}`} aria-hidden />}
              {editing ? (
                <input autoFocus value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => { if (e.key === "Enter") commitRename(tab.id); else if (e.key === "Escape") setEditingId(null); }}
                  onBlur={() => commitRename(tab.id)}
                  className="w-[130px] rounded border border-mustard-400 bg-white px-1 py-0 text-[12px] text-zinc-800 outline-none dark:bg-zinc-900 dark:text-zinc-100" />
              ) : (
                <span className="max-w-[200px] truncate whitespace-nowrap" title={label}
                  onDoubleClick={(e) => { e.stopPropagation(); setEditValue(tab.customTitle || sessionTitle || (agent ? AGENT_META[agent].label : "")); setEditingId(tab.id); }}>{label}</span>
              )}
              {tabs.length > 1 && (
                <button type="button" onClick={(e) => { e.stopPropagation(); void closeTab(tab.id); }}
                  className={`ml-1 shrink-0 rounded p-0.5 text-zinc-400 transition hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-700 dark:hover:text-zinc-200 ${on ? "" : "opacity-0 group-hover:opacity-100"}`} aria-label={t("workspace.terminalClose")}>
                  <IconX size={12} stroke={2.5} aria-hidden />
                </button>
              )}
            </div>
          );
        })}
        {/* ＋ 버튼 — 탭 옆(스크롤 안). 드롭다운은 아래 fixed로(클리핑 회피). */}
        <button ref={plusRef} type="button" onClick={toggleMenu} aria-label={t("workspace.terminalNew")}
          className="flex shrink-0 items-center px-2.5 text-zinc-400 transition hover:bg-white hover:text-mustard-600 dark:hover:bg-zinc-800 dark:hover:text-mustard-400">
          <IconPlus size={15} stroke={2.5} aria-hidden />
        </button>
      </div>
      {modeToggle}
      </div>
      {/* ＋ 드롭다운(#864) — position:fixed라 overflow-x-auto에 안 잘림. 버튼 rect 기준 좌표. */}
      {menuOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} aria-hidden />
          <div style={{ position: "fixed", left: menuPos.x, top: menuPos.y }}
            className="z-50 min-w-[180px] rounded-md border border-zinc-200 bg-white py-1 shadow-lg dark:border-zinc-700 dark:bg-[var(--s-pane)]">
            <button type="button" onClick={newTerminal}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800">
              <IconTerminal2 size={14} stroke={2} aria-hidden /><span className="whitespace-nowrap">{t("workspace.terminalNew")}</span>
            </button>
            {/* 기본 에이전트 빠른 실행(#927) — 설정 agent.default */}
            <button type="button" onClick={launchDefaultAgent}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800">
              {defaultPick ? <AgentLogo agent={defaultPick as AgentId} size={14} /> : <IconTerminal2 size={14} stroke={2} aria-hidden />}
              <span className="whitespace-nowrap">{t("workspace.launchDefaultAgent")}</span>
            </button>
            <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
            {menuAgents.map((a) => (
              <button key={a.id} type="button" onClick={() => launchInNewTab(a.id)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800">
                <AgentLogo agent={a.id as AgentId} size={14} />
                <span className="whitespace-nowrap">{a.label}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {/* #1442 탭 오른쪽 클릭 — 봇에게 넘기기 */}
      {tabMenu && !handTo && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setTabMenu(null)} onContextMenu={(e) => { e.preventDefault(); setTabMenu(null); }} aria-hidden />
          <div style={{ position: "fixed", left: tabMenu.x, top: tabMenu.y }} role="menu"
            className="z-50 min-w-[180px] rounded-md border border-zinc-200 bg-white py-1 shadow-lg dark:border-zinc-700 dark:bg-[var(--s-pane)]">
            <button type="button" role="menuitem" onClick={() => setHandTo(tabMenu)}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800">
              <IconRobot size={14} stroke={2} aria-hidden /><span className="whitespace-nowrap">{t("handToBot.menu")}</span>
            </button>
          </div>
        </>
      )}
      {handTo && <HandToBot root={cwd} tab={handTo.label} agent={handTo.agent} pos={{ x: handTo.x, y: handTo.y }} onClose={() => { setHandTo(null); setTabMenu(null); }} />}
      {/* 활성 터미널(id로 remount → 그 pty 재생) */}
      <div className="min-h-0 flex-1">
        {active && <Terminal key={active.id} id={active.id} cwd={cwd} />}
      </div>
    </div>
  );
}
