"use client";
// 봇 홈(#1397, 에픽 #1391 재정의 2) — 레포 없이 봇들만 보는 화면. 왼쪽 목록 · 가운데 · 오른쪽 [할 일 | 자동화 | 정보] 탭(#1404·#1406) 3단.
// 좁은 폭: 본문 폭을 재서 오른쪽 칸(900px 미만) → 왼쪽 칸(560px 미만) 순으로 붙박이에서 빠짐.
// 빠진 칸은 헤더 토글로 가운데 위에 덮어 열고, 가운데를 누르면 닫힘. 붙박이 칸의 토글은 그냥 접기/펴기.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { IconBell, IconBellOff, IconCopy, IconFileExport, IconFolder, IconMail, IconMailOpened, IconPencil, IconPinned, IconPinnedOff, IconPlayerPause, IconPlayerPlay, IconPlus, IconRobot, IconSettings, IconTrash, IconLayoutSidebarLeftExpand, IconLayoutSidebarLeftCollapse, IconLayoutSidebarRightExpand, IconLayoutSidebarRightCollapse } from "@tabler/icons-react";
import { useConfirm, useT, useToast } from "@mustard/core";
import { useFullscreen } from "@mustard/nunopi";
import type { BotActivity } from "./useBotActivity";
import BotSidebar, { type BotProject } from "./BotSidebar";
import BotInfo from "./BotInfo";
import BotItems from "./BotItems";
import BotSuggestions from "./BotSuggestions";
import { OPEN_BOT_EVENT } from "@/components/workspace/WorkspaceTabs";
import { BotExportDialog, BotImportDialog } from "./BotPackDialog";
import BotGroupChat from "./BotGroupChat";
import BotGroupDialog, { BotGroupInfo } from "./BotGroupDialog";
import BotChats from "./BotChats";
import BotFiles from "./BotFiles";
import BotAutomations from "./BotAutomations";
import BotChat from "./BotChat";
import BotHead, { BotTitle, PausedBanner } from "./BotHead";
import BotMenu, { type MenuAt, type MenuItem } from "./BotMenu";
import { needsOf } from "./botLine";
import BotDialog, { type BotFields, type CreateResult } from "./BotDialog";
import { botName, useBots, type Bot } from "./useBots";
import { readJson, ReadFailed, Skeleton } from "./botRead";

const SEL_KEY = "nunopi:bots-selected";
const TAB_KEY = "nunopi:bots-right-tab"; // 오른쪽 탭 기억(할 일 | 자동화 | 대화 | 파일 | 정보)
type Tab = "items" | "auto" | "chats" | "files" | "info";
export type GroupRow = { id: string; name: string; bots: string[]; reply: "mention" | "all"; updatedAt: number; answering: string[] };
const PIN_KEY = "nunopi:bots-pinned"; // 위에 고정한 봇 id(고정한 순서, #1488)
const TABS: Tab[] = ["items", "auto", "chats", "files", "info"];
// 휴지통 부탁 중인 삭제 폴더 — 삭제 직후 부탁과 "남은 폴더 다시 부탁"이 같은 폴더를 겹쳐 부탁하면 뒤쪽이 실패로 보임(리뷰).
// 겹치면 진행 중인 부탁을 같이 기다림(새로 안 보냄) → 누가 불러도 진짜 결과를 받음. 데스크톱이 아니면 null.
const trashing = new Map<string, Promise<{ ok: boolean }>>();
function trashOnce(p: string): Promise<{ ok: boolean }> | null {
  const ask = window.nunopiDesktop?.trashBotFolder;
  if (!ask) return null;
  let run = trashing.get(p);
  if (!run) { run = ask(p).finally(() => trashing.delete(p)); trashing.set(p, run); }
  return run;
}

const TOGGLE = "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";
const LEFT_MIN = 560, RIGHT_MIN = 900;

// ask(#1501) = 시작 화면에서 봇에게 맡긴 말. bot이 없으면(봇이 하나도 없음) 새 봇 창부터 열고, 만들면 그 봇에게 보냄.
// onAskTaken(보냄?) — false면 못 보냄·그만둠이라 시작 화면이 글을 그대로 둠.
export type BotAskIn = { bot: string | null; text: string; seq: number };
export default function BotHome({ modeSwitch, active, projects, onOpenProject, onOpenRepo, activity, ask, onAskTaken }: { modeSwitch: ReactNode; active: boolean; projects: BotProject[]; onOpenProject: (key: string) => void; onOpenRepo: (path: string) => void; activity?: BotActivity; ask?: BotAskIn | null; onAskTaken?: (sent: boolean) => void }) {
  const t = useT();
  const { bots, error, reload, op, trashLeft } = useBots(active);
  // 고른 봇 — 기억해 두고, 없어졌으면(빼기·다른 창) 맨 위 봇.
  const [picked, setPicked] = useState<string | null>(() => { try { return localStorage.getItem(SEL_KEY); } catch { return null; } });
  const [creating, setCreating] = useState(false); // 새 봇 창 열림
  const [editing, setEditing] = useState<string | null>(null); // 설정 창을 연 봇 id
  const [exporting, setExporting] = useState<string | null>(null), [importing, setImporting] = useState(false); // #1422 봇 파일 창(내보낼 봇 id)
  // #1488 목록·머리줄이 같이 쓰는 메뉴
  const [pinned, setPinned] = useState<string[]>(() => { try { const v = JSON.parse(localStorage.getItem(PIN_KEY) || "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } });
  const [fresh, setFresh] = useState(0); // 새 대화 누른 횟수
  const [renaming, setRenaming] = useState<string | null>(null);
  const [headMenu, setHeadMenu] = useState<MenuAt | null>(null);
  const confirm = useConfirm();
  // #1432 그룹 방 — 목록(보일 때 10초마다)·고른 방·만들기 창. 방을 고르면 가운데·오른쪽이 그 방으로, 봇을 고르면 풀림
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [groupSel, setGroupSel] = useState<string | null>(null);
  const [newGroup, setNewGroup] = useState(false);
  const loadGroups = useCallback(() => { readJson("/api/crew/bots/groups").then((j) => setGroups(j.groups)).catch(() => {}); }, []);
  useEffect(() => {
    if (!active) return;
    loadGroups();
    const id = setInterval(() => { if (document.visibilityState === "visible") loadGroups(); }, 10_000);
    return () => clearInterval(id);
  }, [active, loadGroups]);
  const [tab, setTabState] = useState<Tab>(() => { try { const v = localStorage.getItem(TAB_KEY) as Tab; return TABS.includes(v) ? v : "items"; } catch { return "items"; } });
  // 가운데에 연 자동화 실행 대화(#1406) — 봇이 바뀌면 안 보임(botId로 짝지음)
  const [view, setView] = useState<{ botId: string; chatId: string } | null>(null);
  // 제안 [시작](#1414) — Home Chat 입력창에 넣을 글(봇과 짝지음, seq로 같은 글도 다시)
  const [prefill, setPrefill] = useState<{ botId: string; text: string; seq: number; send?: boolean } | null>(null);
  const setTab = (v: Tab) => { setTabState(v); try { localStorage.setItem(TAB_KEY, v); } catch { /* ignore */ } };
  const toast = useToast();
  // 설정 중 봇이 사라지면(다른 창 삭제) 설정 상태도 비움 — 안 비우면 Esc가 막히고, 같은 id로 다시 만든 봇에 창이 저절로 열림(리뷰)
  useEffect(() => { if (editing && bots && !bots.some((b) => b.id === editing)) setEditing(null); }, [bots, editing]); // eslint-disable-line react-hooks/set-state-in-effect -- 목록이 바뀐 결과로 닫음
  // 지난번에 휴지통에 못 보낸 삭제 폴더 — 봇 홈을 다시 읽을 때 조용히 다시 부탁(실패해도 알림 안 함, 다음에 또)
  useEffect(() => { for (const p of trashLeft) void trashOnce(p)?.catch(() => {}); }, [trashLeft]);
  const pick = (id: string | null) => { setGroupSel(null); setPicked(id); try { if (id) localStorage.setItem(SEL_KEY, id); else localStorage.removeItem(SEL_KEY); } catch { /* ignore */ } };
  // #1501 시작 화면에서 맡긴 말 — 봇이 있으면 그 봇에게 바로, 없으면 새 봇을 만든 뒤에
  const [waiting, setWaiting] = useState<string | null>(null);
  const askSeq = useRef(0);
  /* eslint-disable react-hooks/set-state-in-effect -- 밖에서 온 부탁을 한 번 받음 */
  useEffect(() => {
    if (!ask || askSeq.current === ask.seq || (!bots && !error)) return;
    askSeq.current = ask.seq;
    if (!bots || (ask.bot && !bots.some((b) => b.id === ask.bot))) { toast(t("home.bot.notSent"), "error"); onAskTaken?.(false); return; } // 목록을 못 읽음·그사이 지워진 봇 — 나중에 몰래 보내거나 다른 봇에게 보내지 않음
    if (ask.bot) { pick(ask.bot); setView(null); setPrefill({ botId: ask.bot, text: ask.text, seq: ask.seq, send: true }); onAskTaken?.(true); }
    else { setWaiting(ask.text); setCreating(true); }
  }, [ask, bots, error]); // eslint-disable-line react-hooks/exhaustive-deps -- 부탁이 새로 오거나 목록을 처음 읽었을 때만
  /* eslint-enable react-hooks/set-state-in-effect */
  // #1422 팔레트 "봇 열기" — 고른 봇으로(목록에 아직 없으면 다시 읽음)
  useEffect(() => {
    const on = (e: Event) => { const id = (e as CustomEvent<string>).detail; if (typeof id === "string") { pick(id); reload(); } };
    window.addEventListener(OPEN_BOT_EVENT, on);
    return () => window.removeEventListener(OPEN_BOT_EVENT, on);
  }, [reload]); // pick은 매번 새로 만들어지지만 하는 일은 같음
  const bot = bots?.find((b) => b.id === picked) ?? bots?.[0] ?? null;
  // 삭제 → 서버가 비켜 둔 봇 폴더를 데스크톱에 휴지통으로 부탁(웹·실패면 봇 폴더 안 .deleted-* 로 남음 — 목록엔 안 보임)
  const remove = async (id: string): Promise<CreateResult> => {
    const r = await op({ op: "delete", id });
    if (typeof r !== "object") return r;
    if (r.trashed) void trashOnce(r.trashed)?.then((x) => { if (!x?.ok) toast(t("bots.trashFailed"), "error"); }, () => toast(t("bots.trashFailed"), "error"));
    return "ok";
  };
  const save = async (id: string, b: BotFields): Promise<CreateResult> => { const r = await op({ op: "update", id, ...b }); return typeof r === "object" ? "ok" : r; };
  // 새 봇 창에서 만들기 → 서버가 알려 준 새 봇 id를 고름
  const create = async (b: BotFields): Promise<CreateResult> => {
    const r = await op({ op: "create", name: b.name ?? "", mission: b.mission ?? "", provider: b.provider, model: b.model, color: b.color, repo: b.repo });
    if (typeof r !== "object") return r;
    if (r.created) { pick(r.created); if (waiting) { setView(null); setPrefill({ botId: r.created, text: waiting, seq: Date.now(), send: true }); setWaiting(null); onAskTaken?.(true); } }
    return "ok";
  };
  const openNew = () => { setWaiting(null); setCreating(true); };
  const group = groupSel ? groups.find((g) => g.id === groupSel) ?? null : null; // 지워졌으면(다른 창) 봇 화면으로
  const lookId = active && !group ? bot?.id ?? null : null;
  const look = activity?.look;
  useEffect(() => { look?.(lookId); }, [look, lookId]); // #1470 보고 있는 봇 = 읽음
  const fullscreen = useFullscreen(); // 신호등 자리 좌측 패딩(레포 헤더와 같은 규칙)
  const bodyRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1440);
  const [leftOver, setLeftOver] = useState(false), [rightOver, setRightOver] = useState(false);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = e.contentRect.width;
      if (w <= 0) return;
      setWidth(w);
      // 붙박이로 돌아가면 덮개 상태는 버림 — 다시 좁혔을 때 안 눌렀는데 덮개가 열리지 않게(리뷰)
      if (w >= LEFT_MIN) setLeftOver(false);
      if (w >= RIGHT_MIN) setRightOver(false);
    }); // 레포 모드(display:none)의 0은 무시 — 돌아올 때 양옆 칸이 한 번 빠졌다 붙지 않게(리뷰)
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const leftDocked = width >= LEFT_MIN, rightDocked = width >= RIGHT_MIN;
  // 붙박이일 땐 접기 상태, 빠졌을 땐 덮어 열기 상태 — 서로 따로(넓혔을 때 덮개가 남지 않게).
  const [leftShut, setLeftShut] = useState(false), [rightShut, setRightShut] = useState(false);
  const leftOn = leftDocked ? !leftShut : leftOver, rightOn = rightDocked ? !rightShut : rightOver;
  const toggleLeft = () => (leftDocked ? setLeftShut((v) => !v) : setLeftOver((v) => !v));
  const toggleRight = () => (rightDocked ? setRightShut((v) => !v) : setRightOver((v) => !v));
  const togglePin = (id: string) => setPinned((p) => { const n = p.includes(id) ? p.filter((x) => x !== id) : [...p, id]; try { localStorage.setItem(PIN_KEY, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  const pause = async (b: Bot, on: boolean) => { if (typeof (await op({ op: "pause", id: b.id, on })) !== "object") toast(t("bots.pauseFailed"), "error"); activity?.refresh(); };
  const rename = async (id: string, name: string | null) => { setRenaming(null); if (name && typeof (await op({ op: "update", id, name })) !== "object") toast(t("bots.renameFailed"), "error"); };
  const askRemove = async (b: Bot) => {
    if (!(await confirm({ title: botName(t, b), message: t("bots.deleteConfirm"), detail: t("bots.deleteDetail"), confirmText: t("bots.delete"), tone: "danger" }))) return;
    if ((await remove(b.id)) === "rejected") toast(t("bots.deleteFailed"), "error"); // 응답이 늦음(unknown)은 실패로 단정 안 함 — 다시 읽은 목록이 보여 줌(리뷰)
  };
  const copyPath = (b: Bot) => void navigator.clipboard.writeText(b.home).then(() => toast(t("bots.pathCopied"), "success"), () => toast(t("bots.copyFailed"), "error"));
  const menuFor = (b: Bot): MenuItem[] => {
    const pin = pinned.includes(b.id), unread = !!activity?.unread(b.id), off = !!activity?.muted[b.id];
    const I = { size: 14, stroke: 2 };
    return [
      { key: "pin", label: t(pin ? "bots.unpin" : "bots.pin"), icon: pin ? <IconPinnedOff {...I} /> : <IconPinned {...I} />, run: () => togglePin(b.id) },
      ...(activity && b.id !== lookId && activity.act[b.id]?.at ? [{ key: "read", label: t(unread ? "bots.markRead" : "bots.markUnread"), icon: unread ? <IconMailOpened {...I} /> : <IconMail {...I} />, run: () => activity.mark(b.id, unread) }] : []),
      ...(leftOn ? [{ key: "rename", label: t("bots.rename"), icon: <IconPencil {...I} />, run: () => setRenaming(b.id) }] : []),
      { key: "settings", gap: true, label: t("bots.settings.title"), icon: <IconSettings {...I} />, run: () => setEditing(b.id) },
      { key: "pause", label: t(b.paused ? "bots.resume" : "bots.pause"), icon: b.paused ? <IconPlayerPlay {...I} /> : <IconPlayerPause {...I} />, run: () => void pause(b, !b.paused) },
      ...(activity ? [{ key: "mute", label: t(off ? "bots.notify.unmute" : "bots.notify.mute"), icon: off ? <IconBell {...I} /> : <IconBellOff {...I} />, run: () => activity.toggleMute(b.id) }] : []),
      { key: "path", gap: true, label: t("bots.copyPath"), icon: <IconCopy {...I} />, run: () => copyPath(b) },
      { key: "export", label: t("bots.pack.export"), icon: <IconFileExport {...I} />, run: () => setExporting(b.id) },
      { key: "delete", gap: true, danger: true, label: t("bots.delete"), icon: <IconTrash {...I} />, run: () => void askRemove(b) },
    ];
  };
  const act = bot ? activity?.act[bot.id] : undefined;
  const left = <BotSidebar pinned={pinned} menuFor={menuFor} renaming={renaming} onRename={(id, n) => void rename(id, n)} activity={activity} bots={bots} error={error} selected={group ? null : bot?.id ?? null} onSelect={pick} onNew={openNew} onImport={() => setImporting(true)} onRetry={reload} projects={projects} onOpenProject={onOpenProject}
    groups={groups} selectedGroup={group?.id ?? null} onSelectGroup={setGroupSel} onNewGroup={(bots?.length ?? 0) >= 2 ? () => setNewGroup(true) : undefined} />;
  const center = group && bots ? <BotGroupChat key={group.id} groupId={group.id} bots={bots} /> : bot ? (<>
    {!!bot.paused && <PausedBanner onResume={() => void pause(bot, false)} />}
    <BotChat key={bot.id} bot={bot} view={view?.botId === bot.id ? view.chatId : null} onCloseView={() => setView(null)} prefill={prefill?.botId === bot.id ? prefill : undefined} onPrefillTaken={() => setPrefill(null)} fresh={fresh} onOpenRepo={onOpenRepo} />{/* #1401 Home Chat */}
  </>) : bots && bots.length === 0 ? (
    // 봇 없음 — 처음 보는 화면: 무엇인지 + [새 봇](만들기는 창으로)
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-mustard-500/10 text-mustard-600 dark:bg-mustard-400/10 dark:text-mustard-400"><IconRobot size={24} stroke={1.6} aria-hidden /></span>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">{t("bots.emptyCard.title")}</p>
        <p className="max-w-sm text-balance text-xs text-zinc-500 dark:text-zinc-400">{t("bots.emptyCard.desc")}</p>
      </div>
      <button type="button" onClick={openNew}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-mustard-500 px-3.5 text-[12.5px] font-semibold text-brown-900 transition hover:bg-mustard-400">
        <IconPlus size={14} stroke={2.2} aria-hidden /> {t("bots.new.title")}
      </button>
    </div>
  ) : error ? <div className="flex flex-1 items-center justify-center p-8"><ReadFailed text={t("bots.loadFailed")} onRetry={reload} className="max-w-sm" /></div>
    : <Skeleton rows={6} className="mx-auto w-full max-w-xl px-6 py-10" />; // 읽는 중
  const tabBtn = (v: Tab) => (
    <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)} title={t(`bots.tab.${v}`)}
      className={`flex h-7 min-w-0 flex-auto items-center justify-center gap-1 whitespace-nowrap rounded-md px-1 text-[12px] font-medium transition ${tab === v ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50" : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"}`}>
      <span className="min-w-0 truncate">{t(`bots.tab.${v}`)}</span>
      {v === "items" && needsOf(act) > 0 && <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-amber-500 px-1 text-[10.5px] font-bold tabular-nums text-zinc-950" aria-label={t("bots.needsCount", { n: needsOf(act) })}>{needsOf(act)}</span>}
    </button>
  );
  const right = group && bots ? <BotGroupInfo key={group.id} group={group} bots={bots} onChanged={loadGroups} onDeleted={() => { setGroupSel(null); loadGroups(); }} /> : bot ? (
    <>
      <BotHead name={botName(t, bot)} color={bot.color} act={act} onEdit={() => setEditing(bot.id)} onMenu={setHeadMenu} />
      <div role="tablist" className="flex shrink-0 items-center gap-1 border-b border-zinc-200 px-2 py-1.5 dark:border-zinc-800">{TABS.map(tabBtn)}</div>
      {tab === "items"
        ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <BotSuggestions key={`sug-${bot.id}`} botId={bot.id} active={active} onStart={(text) => { setView(null); setPrefill({ botId: bot.id, text, seq: Date.now() }); }} />
            <BotItems key={`items-${bot.id}`} botId={bot.id} botName={botName(t, bot)} active={active} act={act} onOpenChat={(chatId, isHome) => setView(isHome ? null : { botId: bot.id, chatId })} onOpenAuto={() => setTab("auto")} />
          </div>
        )
        : tab === "auto" ? <BotAutomations key={bot.id} botId={bot.id} active={active} onOpenChat={(chatId) => setView({ botId: bot.id, chatId })} />
        : tab === "chats" ? <BotChats key={bot.id} home={bot.home} active={active} current={view?.botId === bot.id ? view.chatId : null} onOpen={(chatId, isHome) => setView(isHome ? null : { botId: bot.id, chatId })} onNew={() => { setView(null); setFresh((n) => n + 1); }} />
        : tab === "files" ? <BotFiles key={bot.id} botId={bot.id} home={bot.home} active={active} />
        : <BotInfo bot={bot} onDelete={() => void askRemove(bot)} onExport={() => setExporting(bot.id)} muted={!!activity?.muted[bot.id]} onMute={activity ? () => activity.toggleMute(bot.id) : undefined} />}
    </>
  ) : bots || error ? null : <Skeleton rows={6} className="px-4 py-5" />; // 봇이 없거나 못 읽었으면 칸을 안 그림(가운데가 말함)
  const rightShown = rightOn && !!right; // 열 것이 없으면(봇 없음·못 읽음) 닫힌 것으로 보이고 토글도 꺼짐(리뷰)
  const over = "absolute inset-y-0 z-20 shadow-lg";
  // 덮어 연 칸은 Esc로 닫힘(리뷰)
  useEffect(() => {
    if ((!leftOver && !rightOver) || creating || editing) return; // 새 봇·설정 창이 열려 있으면 Esc는 창 몫(같이 닫히지 않게, 리뷰)
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setLeftOver(false); setRightOver(false); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leftOver, rightOver, creating, editing]);
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <header className={`titlebar-drag flex h-10 shrink-0 items-center gap-2 border-b border-zinc-200 pr-2 dark:border-zinc-800 ${fullscreen ? "pl-2" : "pl-[78px]"}`}>
        {modeSwitch}
        <button type="button" onClick={toggleLeft} aria-pressed={leftOn} title={t("bots.leftPanel")} aria-label={t("bots.leftPanel")} className={TOGGLE}>
          {leftOn ? <IconLayoutSidebarLeftCollapse size={18} stroke={2} aria-hidden /> : <IconLayoutSidebarLeftExpand size={18} stroke={2} aria-hidden />}
        </button>
        <div className="flex min-w-0 flex-1 items-center">
          {!rightShown && group && <span className="min-w-0 truncate pl-1 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">{group.name}</span>}
          {!rightShown && !group && bot && <BotTitle name={botName(t, bot)} color={bot.color} act={act} />}
          {/* #1505 기본 레포 — 누르면 그 레포로 */}
          {!group && bot?.repo && (
            <button type="button" onClick={() => onOpenRepo(bot.repo!)} title={bot.repoGone ? `${t("home.gone")} — ${bot.repo}` : t("bots.repo.open", { name: bot.repo })}
              className={`ml-1.5 flex h-6 min-w-0 max-w-[14rem] shrink items-center gap-1 rounded-md px-1.5 text-[12px] font-medium transition hover:bg-zinc-100 dark:hover:bg-zinc-800 ${bot.repoGone ? "text-amber-700 dark:text-amber-400" : "text-zinc-600 dark:text-zinc-300"}`}>
              <IconFolder size={14} stroke={1.8} className="shrink-0" aria-hidden /><span className="min-w-0 truncate">{bot.repo.split("/").pop()}</span>
            </button>
          )}
        </div>
        <button type="button" onClick={toggleRight} disabled={!right} aria-pressed={rightShown} title={t("bots.rightPanel")} aria-label={t("bots.rightPanel")} className={`${TOGGLE} disabled:pointer-events-none disabled:opacity-40`}>
          {rightShown ? <IconLayoutSidebarRightCollapse size={18} stroke={2} aria-hidden /> : <IconLayoutSidebarRightExpand size={18} stroke={2} aria-hidden />}
        </button>
      </header>
      <div ref={bodyRef} className="relative flex min-h-0 flex-1">
        {leftOn && (
          <aside className={`flex w-64 shrink-0 flex-col border-r border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-[var(--s-pane)] ${leftDocked ? "" : `${over} left-0`}`}>
            {left}
          </aside>
        )}
        <main className="flex min-w-0 flex-1 flex-col bg-white dark:bg-[var(--s-pane)]" onPointerDown={() => { setLeftOver(false); setRightOver(false); }}>{center}</main>
        {rightShown && (
          <aside className={`flex w-80 shrink-0 flex-col border-l border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[var(--s-pane)] ${rightDocked ? "" : `${over} right-0`}`}>
            {right}
          </aside>
        )}
      </div>
      {creating && <BotDialog onClose={() => { setCreating(false); if (waiting) { setWaiting(null); onAskTaken?.(false); } }} submit={create} note={waiting ? t("home.bot.newNote", { text: waiting.length > 80 ? `${waiting.slice(0, 80)}…` : waiting }) : undefined} />}
      {newGroup && bots && <BotGroupDialog bots={bots} onClose={() => setNewGroup(false)} onCreated={(id) => { setNewGroup(false); loadGroups(); setGroupSel(id); }} />}
      {(() => { const b = exporting ? bots?.find((x) => x.id === exporting) : undefined; return b && <BotExportDialog bot={b} name={botName(t, b)} onClose={() => setExporting(null)} />; })()}
      {headMenu && bot && <BotMenu at={headMenu} label={botName(t, bot)} items={menuFor(bot)} onClose={() => setHeadMenu(null)} />}
      {importing && <BotImportDialog onClose={() => setImporting(false)} onCreated={(id) => { setImporting(false); reload(); pick(id); }} />}
      {(() => { const eb = editing ? bots?.find((b) => b.id === editing) : undefined; // 설정 중 봇이 사라지면(다른 창 삭제) 창도 닫힘
        return eb && <BotDialog key={eb.id} bot={eb} nameHint={botName(t, eb)} onClose={() => setEditing(null)} submit={(f) => save(eb.id, f)} />; })()}
    </div>
  );
}
