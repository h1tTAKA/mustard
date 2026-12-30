"use client";
/* eslint-disable @next/next/no-img-element -- 로컬 API 이미지(최적화 불필요, 데스크톱 오프라인) */
// 채팅 한 세션 화면(#1341) — 타임라인(SSE) + 입력 카드(ChatComposer).
// 도구는 카드 없이 흐린 한 줄(연달으면 한 문장 요약으로 묶음), 진행은 글자 위 빛(mustard-shimmer), 실패만 빨간 배지.
// 끝난 턴은 '내 말 · N초 동안 작업 › · 마지막 답'으로 접힘(펼치기 가능). 일하는 중 보낸 말은 대기열(쉬면 하나씩 보냄).
// ⌘F 찾기(CSS 하이라이트), 내 말 hover = 복사·다시 보내기·고쳐 쓰기, 답 hover = 복사, 코드 블록 hover = 복사.
import { PROMPT_EVENT } from "@/lib/autoBranch";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import BotOfferCard from "@/components/bots/BotOfferCard";
import { IconX, IconChevronRight, IconChevronDown, IconChevronUp, IconShieldQuestion, IconAlertTriangle, IconCopy, IconRefresh, IconPencil, IconCheck, IconSend, IconMessageCircle, IconTerminal2, IconFileText, IconPencilCode, IconWorld, IconTool, IconServer, IconFolder, IconGitBranch, IconArrowForwardUp, IconClockPlay } from "@tabler/icons-react";
import { Skeleton } from "@/components/bots/botRead";
import { useT, useToast, Markdown, useSetting, getSetting, CHATKEYS, CHAT_DEFAULTS } from "@mustard/core";
import type { ChatItem } from "@/lib/chat/chatTimeline";
import { editDiffOf, type EditDiff } from "@/lib/chat/editDiff";
import ChatAskCard from "@/components/workspace/ChatAskCard";
import type { Answers } from "@/lib/chat/askQuestion";
import { putBack } from "@/lib/chat/sendQueue";
import ChatComposer, { P, post, type AppCommand, type Img, type Meta, type PROVIDERS } from "@/components/workspace/ChatComposer";

function toolSummary(input?: string): string {
  if (!input) return "";
  try {
    const o = JSON.parse(input) as Record<string, unknown>;
    const v = o.command ?? o.file_path ?? o.path ?? o.pattern ?? o.url ?? o.query ?? o.description;
    return typeof v === "string" ? v.replace(/\s+/g, " ") : "";
  } catch { return input.slice(0, 120); }
}
type Kind = "run" | "edit" | "read" | "web" | "other";
const kindOf = (name: string): Kind =>
  /^(Bash|shell|exec_command|local_shell|BashOutput)$/i.test(name) ? "run"
  : /^(Edit|Write|MultiEdit|NotebookEdit|apply_patch)$/i.test(name) ? "edit"
  : /^(Read|Grep|Glob|LS|NotebookRead)$/i.test(name) ? "read"
  : /^(WebFetch|WebSearch)$/i.test(name) || /browser_/.test(name) ? "web" : "other";
const imgUrl = (name: string) => `/api/chat/image?name=${encodeURIComponent(name)}`;
async function readImg(name: string): Promise<Img> {
  const r = await fetch(imgUrl(name), { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(String(r.status));
  const b = await r.blob();
  const url = await new Promise<string>((ok, no) => { const rd = new FileReader(); rd.onload = () => ok(String(rd.result)); rd.onerror = no; rd.readAsDataURL(b); });
  return { url, mime: b.type, base64: url.slice(url.indexOf(",") + 1) };
}
const COL = "mx-auto w-full max-w-[var(--chat-width,46rem)] px-3 sm:px-4";
const KIND_ICON = { run: IconTerminal2, edit: IconPencilCode, read: IconFileText, web: IconWorld, other: IconTool };
// #1461 수정 diff — 줄마다 +/− 색, "@" 줄은 건너뛴 자리·파일 머리
function DiffLines({ d }: { d: EditDiff }) {
  return (
    <div className="nunopi-scroll max-h-72 overflow-auto bg-black/[.02] py-1 dark:bg-white/[.02]">
      {d.lines.map((l, k) => (
        <div key={k} className={`flex whitespace-pre px-2 ${l.t === "+" ? "bg-emerald-500/[.10] text-emerald-800 dark:text-emerald-300" : l.t === "-" ? "bg-red-500/[.10] text-red-800 dark:text-red-300" : l.t === "@" ? "text-zinc-400 dark:text-zinc-500" : ""}`}>
          <span className="w-4 shrink-0 select-none text-zinc-400">{l.t === "@" ? "" : l.t}</span><span>{l.s || " "}</span>
        </div>
      ))}
    </div>
  );
}
type ToolItem = Extract<ChatItem, { k: "tool" }>;
type Row = { k: "item"; i: number } | { k: "tools"; ids: number[] } | { k: "fold"; key: string; ms?: number; tools: number };
type Queued = { id: number; text: string; images: Img[]; n?: number }; // n = 보냈다가 되돌아온 글의 보낸 순번
let sendSeq = 0;
// 채팅별로 잠시 들고 있는 것(#1451) — 탭을 바꾸면 이 화면이 지워졌다 다시 그려져 안의 상태(대기열·쓰던 글·스크롤)가 말없이 사라지던 것.
// 메모리만(앱을 끄면 사라짐 — 지금과 같음). paused = 멈춤을 눌러 대기열을 붙잡은 상태.
type Stash = { queue: Queued[]; paused: boolean; text: string; images: Img[]; scroll: number | null };
const stashes = new Map<string, Stash>();
const stashOf = (id: string): Stash => stashes.get(id) ?? { queue: [], paused: false, text: "", images: [], scroll: null };
const dropped = new Set<string>(); // 닫거나 지운 채팅 — 그 뒤 떠날 때 뒷정리(스크롤 적기)가 다시 만들지 않게(리뷰)
export const dropStash = (id: string) => { stashes.delete(id); dropped.add(id); }; // 탭을 닫거나 지우면(리뷰)
const stash = (id: string, p: Partial<Stash>) => {
  if (dropped.has(id)) return; // 들고 있을 게 없으면 지움(닫은 채팅이 쌓이지 않게, 리뷰)
  const n = { ...stashOf(id), ...p };
  if (!n.queue.length && !n.text && !n.images.length && n.scroll == null) stashes.delete(id); else stashes.set(id, n);
};
// 못 보낸 글을 돌려받을 곳(#1505) — 지금 떠 있는 그 채팅 화면. 보내는 사이 떠났다 돌아오면 새 화면이 받음(없으면 stash에)
const takeBack = new Map<string, (q: Queued & { n: number }) => void>();
const addImages = new Map<string, (imgs: Img[]) => void>(); // #1509 지금 떠 있는 입력창 — 고쳐 쓰기에서 늦게 읽힌 그림을 받음(대화를 옮겼다 돌아온 뒤여도)
const sentCount = new Map<string, number>(); // 입력창에서 보낸 횟수 — 화면이 다시 떠도 이어 셈
const secs = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);

// 화면 줄 만들기 — 턴(내 말부터 다음 내 말 전까지)마다, 끝난 옛 턴은 접고, 연달은 도구는 묶음
function buildRows(items: ChatItem[], open: Set<string>, unfoldAll: boolean): Row[] {
  const starts: number[] = [];
  items.forEach((it, i) => { if (it.k === "user" && (i === 0 || items[i - 1].k !== "user")) starts.push(i); });
  if (!starts.length || starts[0] !== 0) starts.unshift(0);
  const rows: Row[] = [];
  const pushRange = (ids: number[]) => {
    for (const i of ids) {
      const last = rows[rows.length - 1];
      if (items[i].k === "tool") { if (last?.k === "tools" && last.ids[last.ids.length - 1] === i - 1) last.ids.push(i); else rows.push({ k: "tools", ids: [i] }); }
      else rows.push({ k: "item", i });
    }
  };
  starts.forEach((s, n) => {
    const e = n + 1 < starts.length ? starts[n + 1] : items.length;
    const ids = Array.from({ length: e - s }, (_, k) => s + k);
    const ended = ids.some((i) => ["done", "stopped", "error"].includes(items[i].k));
    const key = `f${s}`;
    const lastText = [...ids].reverse().find((i) => items[i].k === "text");
    const users = ids.filter((i) => items[i].k === "user");
    const notes = ids.filter((i) => items[i].k === "note"); // #1406 자동화 노트는 접지 않음(사람이 봐야 하는 결과)
    const hidden = ids.filter((i) => items[i].k !== "user" && i !== lastText && items[i].k !== "done" && items[i].k !== "perm" && items[i].k !== "note");
    if (n + 1 < starts.length && ended && hidden.length > 0 && !open.has(key) && !unfoldAll) {
      const done = ids.map((i) => items[i]).find((it) => it.k === "done") as Extract<ChatItem, { k: "done" }> | undefined;
      pushRange(users);
      rows.push({ k: "fold", key, ms: done?.ms, tools: hidden.filter((i) => items[i].k === "tool").length });
      for (const i of notes) if (lastText === undefined || i < lastText) rows.push({ k: "item", i });
      if (lastText !== undefined) rows.push({ k: "item", i: lastText });
      for (const i of notes) if (lastText !== undefined && i > lastText) rows.push({ k: "item", i });
    } else pushRange(ids);
  });
  return rows;
}

export default function ChatSession({ root, meta, providers, onMeta, onAppCommand, prefill, onPrefillTaken, emptyText, place }: {
  root: string; meta: Meta; providers: typeof PROVIDERS; onMeta: (m: Partial<Meta>) => void; onAppCommand: (c: AppCommand) => void;
  emptyText?: { title: string; sub: string; icon?: ReactNode }; // icon = 가운데 그림(봇 아바타, #1488)
  place?: string; // 아래 줄에 폴더 이름 대신 보일 것(봇 폴더는 bot-xxxx라 알아볼 수 없음, #1488)
  // #1416 빈 채팅 가운데 문구(봇 대화는 실행 AI 이름 대신 봇 이름·설명)
  prefill?: { text: string; seq: number; send?: boolean }; onPrefillTaken?: () => void; // #1414 밖에서 입력창에 넣을 글(봇 제안 [시작]) — 넣으면 바로 비움(다시 그려져도 또 안 들어가게)
}) {
  const t = useT(), toast = useToast();
  const id = meta.id;
  const [items, setItems] = useState<ChatItem[] | null>(null);
  const [streaming, setStreaming] = useState("");
  const [busy, setBusy] = useState(false);
  const [busySince, setBusySince] = useState(0);
  const [now, setNow] = useState(0);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [atBottom, setAtBottom] = useState(true);
  useEffect(() => { dropped.delete(id); }, [id]); // 기록에서 다시 연 채팅은 다시 보관(맨 앞 효과라 아래 보관보다 먼저)
  const [queue, setQueue] = useState<Queued[]>(() => stashOf(meta.id).queue);
  const [paused, setPaused] = useState(() => stashOf(meta.id).paused); // 멈춤 뒤 대기열 붙잡음(#1451)
  useEffect(() => { stash(id, { queue, paused: paused && queue.length > 0 }); }, [id, queue, paused]);
  useEffect(() => { if (paused && !queue.length) setPaused(false); }, [paused, queue.length]); // eslint-disable-line react-hooks/set-state-in-effect -- 비면 붙잡기도 풂(다음에 쌓인 건 보통처럼)
  const [draft, setDraft] = useState<string | { text: string; images: Img[] } | undefined>(undefined);
  // 고쳐 쓰기 — 그림도 같이, 입력창에 쓰던 글·그림은 뒤에 남김
  const edit = (text: string, images: Img[] = []) => { const cur = stashOf(id); setDraft({ text: [text, cur.text].filter((x) => x.trim()).join("\n"), images: [...images, ...cur.images] }); };
  // 보낸 글 고쳐 쓰기 — 글은 바로 넣고, 붙였던 그림은 서버에서 다시 읽어 뒤따라 붙임(늦거나 실패해도 글은 남음). 이미 넣은 글이면 또 넣지 않음
  useEffect(() => {
    const f = (imgs: Img[]) => { const cur = stashOf(id); setDraft({ text: cur.text, images: [...imgs, ...cur.images] }); };
    addImages.set(id, f);
    return () => { if (addImages.get(id) === f) addImages.delete(id); };
  }, [id]);
  const editSent = async (text: string, names: string[] = []) => {
    const cur = stashOf(id).text;
    if (text && (cur === text || cur.startsWith(`${text}\n`))) return;
    const at = sentCount.get(id);
    edit(text);
    const imgs = (await Promise.all(names.map((n) => readImg(n).catch(() => null)))).filter((x) => x !== null);
    if (imgs.length < names.length) toast(t("achat.editImageFailed", { n: names.length - imgs.length }), "error");
    if (!imgs.length || sentCount.get(id) !== at || !stashOf(id).text.startsWith(text)) return; // 그새 보냈거나 지웠으면 안 붙임(다음 글에 딸려 가지 않게)
    const f = addImages.get(id);
    if (f) f(imgs); else stash(id, { images: [...imgs, ...stashOf(id).images] }); // 그새 탭을 옮겼으면 돌아왔을 때 보이게
  };
  const tookSeq = useRef(0); // 같은 글을 두 번 보내지 않게
  // send(#1501 시작 화면에서 맡기기) = 대기열에 넣음 — 기록을 다 읽고 쉬고 있을 때 나감(일하는 중이면 끝난 뒤)
  useEffect(() => { if (!prefill || tookSeq.current === prefill.seq) return; tookSeq.current = prefill.seq; if (prefill.send) setQueue((q) => [...q, { id: ++qid.current, text: prefill.text, images: [] }]); else setDraft(prefill.text); onPrefillTaken?.(); }, [prefill?.seq]); // eslint-disable-line react-hooks/exhaustive-deps, react-hooks/set-state-in-effect -- seq가 바뀔 때만 한 번
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [find, setFind] = useState<{ q: string; idx: number; n: number } | null>(null);
  const [where, setWhere] = useState<{ host: string; folder: string; worktree: boolean; branch: string } | null>(null);
  useEffect(() => { void fetch(`/api/chat/context?root=${encodeURIComponent(root)}`).then((r) => r.json()).then((j) => { if (j?.ok) setWhere(j); }).catch(() => {}); }, [root, busy]); // 일이 끝날 때 브랜치가 바뀌었을 수 있어 다시
  const scrollRef = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const stick = useRef(true);
  const qid = useRef(Math.max(0, ...stashOf(meta.id).queue.map((q) => q.id)));
  // 스크롤 위치 — 맨 아래가 아니었으면 떠날 때 기억하고, 돌아와 처음 그릴 때 되돌림(#1451)
  const restored = useRef(false);
  const scrollTop = useRef(0); // 스크롤할 때마다 적어 둠 — 화면이 떼어진 뒤엔 scrollTop이 0이라 떠날 때 못 읽음(리뷰)
  useEffect(() => () => { stash(id, { scroll: stick.current ? null : scrollTop.current }); }, [id]);
  const onMetaRef = useRef(onMeta);
  useEffect(() => { onMetaRef.current = onMeta; });

  // 보일 때만 스트림 — 숨은 레포·모드의 채팅까지 연결을 잡으면 브라우저의 서버당 연결 한도(6)가 차서 다른 요청이 안 나감(봇 화면이 빈 채로 멈춤).
  // 다시 보이면 서버가 처음에 주는 snapshot으로 그대로 복원. 한계: 숨은 동안엔 대기열이 안 보내짐(보이면 이어서). 보이는 채팅마다 연결 하나라 화면을 나눠 여럿을 한꺼번에 보면 한도에 닿을 수 있음 — 그땐 학습 스트림처럼 하나로 공유(activityHub).
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const [shown, setShown] = useState(false);
  const [stuck, setStuck] = useState(false), [again, setAgain] = useState(0); // #1486 첫 기록이 10초 안에 안 옴 → 빈 칸 대신 다시 시도
  useEffect(() => {
    if (!rootEl) return;
    const io = new IntersectionObserver(([e]) => setShown(e.isIntersecting));
    io.observe(rootEl);
    return () => io.disconnect();
  }, [rootEl]);
  useEffect(() => {
    if (!shown) return;
    const late = setTimeout(() => setStuck(true), 10_000);
    const es = new EventSource(`/api/chat/stream?root=${encodeURIComponent(root)}&id=${encodeURIComponent(id)}`);
    es.onmessage = (e) => {
      let p: { type: string; items?: ChatItem[]; i?: number; item?: ChatItem; streaming?: string; busy?: boolean };
      try { p = JSON.parse(e.data); } catch { return; }
      if (p.type === "snapshot") { clearTimeout(late); setStuck(false); setItems(p.items ?? []); setStreaming(p.streaming ?? ""); setBusy(!!p.busy); if (p.busy) setBusySince((s) => s || Date.now()); else setBusySince(0); } // 다시 보여도 돌던 턴의 시간은 이어서(리뷰)
      else if (p.type === "item" && typeof p.i === "number" && p.item) {
        const { i, item } = p;
        setItems((prev) => { const next = (prev ?? []).slice(); next[i] = item; return next; });
        if (item.k === "user") onMetaRef.current({ ...(i === 0 ? { title: item.text.replace(/\s+/g, " ").trim().slice(0, 40) } : {}), count: 1 + i });
      }
      else if (p.type === "delta") setStreaming(p.streaming ?? "");
      else if (p.type === "busy") { setBusy(!!p.busy); setBusySince(p.busy ? Date.now() : 0); onMetaRef.current({ busy: !!p.busy }); }
      else if (p.type === "gone") { clearTimeout(late); setStuck(true); es.close(); }
    };
    return () => { clearTimeout(late); es.close(); };
  }, [root, id, shown, again]);
  // 숨은 동안 — 스트림 대신 5초마다 목록에서 busy·개수만 읽어 탭의 돌기 표시를 맞춤(끝났는데 계속 돌거나, 숨은 채 시작했는데 안 돌지 않게, 리뷰)
  useEffect(() => {
    if (shown || items === null) return;
    let alive = true; // 다시 보이면 늦게 온 응답이 snapshot을 덮지 않게(리뷰)
    const iv = setInterval(() => {
      void fetch(`/api/chat/sessions?root=${encodeURIComponent(root)}`).then((x) => x.json()).then((r) => {
        const m = alive && r?.ok ? (r.chats as Meta[]).find((c) => c.id === id) : undefined;
        if (!m) return;
        setBusy(m.busy); setBusySince((s) => (m.busy ? s || Date.now() : 0));
        onMetaRef.current({ busy: m.busy, count: m.count });
      }).catch(() => {});
    }, 5000);
    return () => { alive = false; clearInterval(iv); };
  }, [shown, items === null, root, id]); // eslint-disable-line react-hooks/exhaustive-deps -- items는 처음 읽었는지만
  useEffect(() => { if (!busy) return; const iv = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(iv); }, [busy]);
  useEffect(() => {
    if (items === null || restored.current) return;
    restored.current = true;
    const at = stashOf(id).scroll;
    if (at != null) { stick.current = false; setAtBottom(false); requestAnimationFrame(() => { if (scrollRef.current) scrollRef.current.scrollTop = at; }); } // eslint-disable-line react-hooks/set-state-in-effect -- 처음 그릴 때 한 번
  }, [items, id]);
  useEffect(() => { const el = scrollRef.current; if (el && stick.current && !find) el.scrollTop = el.scrollHeight; }, [items, streaming, busy, find]);
  const toBottom = () => { const el = scrollRef.current; if (el) { stick.current = true; el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); } };

  const queueOn = useSetting<boolean>(CHATKEYS.queueWhileBusy, CHAT_DEFAULTS.queueWhileBusy); // 설정 > 채팅
  const showWhere = useSetting<boolean>(CHATKEYS.showWhere, CHAT_DEFAULTS.showWhere); // #1509
  const scrollOn = useSetting<boolean>(CHATKEYS.scrollOnSend, CHAT_DEFAULTS.scrollOnSend);
  useLayoutEffect(() => { // 그려지자마자 — 등록 전에 실패가 끝나 stash로 새지 않게
    const f = (q: Queued & { n: number }) => { setQueue((all) => putBack(all, q)); setPaused(true); };
    takeBack.set(id, f);
    return () => { if (takeBack.get(id) === f) takeBack.delete(id); };
  }, [id]);
  const sendNow = useCallback(async (text: string, images: Img[], again?: number) => {
    if (scrollOn) stick.current = true;
    setNote("");
    const n = again ?? ++sendSeq; // 되돌아온 글을 다시 보낼 땐 처음 순번 그대로(또 실패해도 순서가 안 뒤집힘, #1509)
    const r = await post("/api/chat/send", { root, id, text, images: images.map(({ base64, mime }) => ({ base64, mime })), autoContinue: getSetting(CHATKEYS.autoContinue, CHAT_DEFAULTS.autoContinue) });
    if (r?.ok) { window.dispatchEvent(new CustomEvent(PROMPT_EVENT, { detail: { root, text } })); return; } // #1307
    setNote(r?.error === "handed-off" ? t("achat.handedOff") : r?.error === "hidden-only" ? t("achat.hiddenOnly") : r?.error ? String(r.error) : t("achat.notSent"));
    // #1505 서버가 받기 전에 막힘(연결 끊김·넘긴 대화) — 글이 어디에도 안 남으므로 대기열 앞쪽에 붙잡아 둠(다시 보내기·고치기는 대기열 버튼으로)
    if (!r?.kept && r?.error !== "hidden-only") {
      const back = { id: -n, n, text, images }; // 음수 — 대기열 순번과 안 겹침
      const f = takeBack.get(id);
      if (f) f(back);
      else stash(id, { queue: putBack(stashOf(id).queue, back), paused: true }); // 보내는 사이 다른 대화로 감 — 돌아오면 대기열에 있게
    }
  }, [root, id, scrollOn, t]);
  // 일하는 중이면 대기열(⌘Enter면 바로) — 쉬게 되면 맨 앞 하나를 보냄
  const onSend = (text: string, images: Img[], immediate: boolean) => {
    sentCount.set(id, (sentCount.get(id) ?? 0) + 1);
    if (busy && !immediate && queueOn) { setQueue((q) => [...q, { id: ++qid.current, text, images }]); return; }
    void sendNow(text, images);
  };
  const flushing = useRef(false); // 대기열에서 하나 보냄 → 일 시작(busy)이 올 때까지 다음 것은 기다림(리뷰: 둘이 한 턴에 붙던 문제)
  useEffect(() => { if (busy) flushing.current = false; }, [busy]);
  useEffect(() => {
    if (!shown || busy || paused || flushing.current || !queue.length || items === null) return; // 숨은 동안엔 안 보냄(busy가 낡았을 수 있음) // 멈춘 뒤엔 붙잡음(#1451 — 방향이 틀려 멈췄는데 다음 지시가 바로 나가던 것)
    const [head, ...rest] = queue;
    flushing.current = true;
    setQueue(rest); // 쉬게 되면 대기열 맨 앞을 보냄
    void sendNow(head.text, head.images, head.n).then(() => { setTimeout(() => { flushing.current = false; }, 15_000); }); // busy가 끝내 안 오면(보내기 실패) 15초 뒤 풀림
  }, [shown, busy, paused, queue, items, sendNow]);
  const stop = () => { if (queue.length) setPaused(true); flushing.current = false; void post("/api/chat/stop", { root, id }); };
  const [whyAt, setWhyAt] = useState({ perm: "", text: "" }); // #1465 거절 이유(선택) — 카드마다(다음 카드에 옛 글이 남지 않게)
  const answerAsk = (permId: string, allow: boolean, why?: string, answers?: Answers, plan = false) => { // #1469 질문·계획 카드
    void post("/api/chat/answer", { root, id, permId, allow, ...(why ? { why } : {}), ...(answers ? { answers } : {}) }).then((r) => { if (r?.ok && plan && allow && meta.mode === "plan") onMeta({ mode: "default" }); }); // 서버가 바꾼 모드를 칩에도(리뷰)
  };
  const answer = (permId: string, allow: boolean, withWhy = false) => { const w = withWhy && whyAt.perm === permId ? whyAt.text.trim() : ""; void post("/api/chat/answer", { root, id, permId, allow, ...(!allow && w ? { why: w } : {}) }); setWhyAt({ perm: "", text: "" }); }; // Esc는 이유 없이(리뷰)
  const setOptions = async (o: Partial<Pick<Meta, "provider" | "model" | "effort" | "mode">>) => {
    const r = await post("/api/chat/sessions", { root, op: "options", id, ...o, ...("effort" in o && o.effort === undefined ? { effort: null } : {}) });
    if (r?.ok && r.chat) onMeta(r.chat as Meta);
  };
  const copy = (key: string, text: string) => { void navigator.clipboard?.writeText(text).then(() => { setCopied(key); setTimeout(() => setCopied((c) => (c === key ? null : c)), 1200); }).catch(() => {}); };
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const appCommand = (c: AppCommand) => { if (c === "find") { setFind({ q: "", idx: 0, n: 0 }); setTimeout(() => findRef.current?.focus(), 0); } else onAppCommand(c); };

  // ⌘F 찾기 — 타임라인 글에서 맞는 곳을 CSS 하이라이트로(접힌 턴은 찾는 동안 펼침)
  useEffect(() => {
    const H = (globalThis as unknown as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
    const HL = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!H || !HL) return;
    H.delete("mustard-find"); H.delete("mustard-find-cur");
    const el = scrollRef.current;
    if (!find?.q || !el) return;
    const q = find.q.toLowerCase(), ranges: Range[] = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n && ranges.length < 500; n = walk.nextNode()) {
      const s = (n.textContent ?? "").toLowerCase();
      for (let k = s.indexOf(q); k >= 0 && ranges.length < 500; k = s.indexOf(q, k + q.length)) { const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k + q.length); ranges.push(r); }
    }
    if (ranges.length) {
      const cur = ranges[Math.min(find.idx, ranges.length - 1)];
      H.set("mustard-find", new HL(...ranges)); H.set("mustard-find-cur", new HL(cur));
      cur.startContainer.parentElement?.scrollIntoView({ block: "center" });
    }
    if (ranges.length !== find.n) setFind((f) => (f ? { ...f, n: ranges.length } : f)); // eslint-disable-line react-hooks/set-state-in-effect -- 찾은 개수 표시
    return () => { H.delete("mustard-find"); H.delete("mustard-find-cur"); };
  }, [find, items]);

  const history = useMemo(() => (items ?? []).flatMap((it) => (it.k === "user" && it.text ? [it.text] : [])), [items]);
  const ctx = useMemo(() => {
    const d = (items ?? []).findLast((it) => it.k === "done" && !!it.ctx && !!it.win) as Extract<ChatItem, { k: "done" }> | undefined;
    return d ? { used: d.ctx!, win: d.win! } : undefined;
  }, [items]);
  const finding = !!find?.q;
  const rows = useMemo(() => buildRows(items ?? [], open, finding), [items, open, finding]);
  const empty = items !== null && !items.length && !busy;
  const lastText = useMemo(() => (items ?? []).findLastIndex((it) => it.k === "text"), [items]);
  const pendingPerm = useMemo(() => { const l = items ?? []; const i = l.findLastIndex((it) => it.k === "perm" && it.state === "pending"); return i >= 0 ? (l[i] as Extract<ChatItem, { k: "perm" }>) : null; }, [items]);

  const iconBtn = "flex size-7 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-black/[.05] hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-white/[.08] dark:hover:text-zinc-200";
  const toolRow = (it: ToolItem, key: string) => {
    const on = open.has(key), sum = toolSummary(it.input), running = it.result === undefined && busy;
    const diff = kindOf(it.name) === "edit" ? editDiffOf(it.name, it.input) : null; // #1461
    return (
      <div key={key} className="flex flex-col">
        <button type="button" onClick={() => toggle(key)} aria-expanded={on}
          className="group/row flex min-h-[26px] min-w-0 items-center gap-2 text-left text-[13px] text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-100">
          {(() => { const I = KIND_ICON[kindOf(it.name)]; return <I size={16} stroke={1.6} className="shrink-0" aria-hidden />; })()}
          <span className={`shrink-0 ${running ? "mustard-shimmer" : ""}`}>{it.name}</span>
          {sum && <span className={`min-w-0 truncate font-mono text-[12px] text-zinc-400 dark:text-zinc-500 ${running ? "mustard-shimmer" : ""}`}>{sum}</span>}
          {diff && (diff.add > 0 || diff.del > 0) && <span className="shrink-0 font-mono text-[11px] tabular-nums"><span className="text-emerald-600 dark:text-emerald-400">+{diff.add}</span> <span className="text-red-500 dark:text-red-400">−{diff.del}</span>{diff.all && <span className="text-zinc-400"> · {t("achat.replaceAll")}</span>}</span>}
          {it.error && <span className="shrink-0 rounded-full bg-red-500/10 px-1.5 text-[11px] text-red-600 dark:text-red-400">{t("achat.failed")}</span>}
          <IconChevronRight size={12} stroke={2} className={`shrink-0 transition ${on ? "rotate-90 opacity-100" : "opacity-0 group-hover/row:opacity-100"}`} aria-hidden />
        </button>
        {on && (
          <div className="mb-1 ml-6 mt-1 flex max-h-64 flex-col overflow-hidden rounded-lg border border-black/[.08] font-mono text-[12px] leading-[18px] text-zinc-600 dark:border-white/[.08] dark:text-zinc-300">
            {diff ? <DiffLines d={diff} /> : it.input && <pre className="nunopi-scroll max-h-40 overflow-auto whitespace-pre-wrap break-all bg-black/[.03] px-3 py-2 dark:bg-white/[.03]">{kindOf(it.name) === "run" && sum ? `$ ${sum}` : it.input}</pre>}
            {it.result !== undefined && <pre className={`nunopi-scroll max-h-[400px] overflow-auto whitespace-pre-wrap break-all border-t border-black/[.08] px-3 py-2 dark:border-white/[.08] ${it.error ? "text-red-600 dark:text-red-400" : ""}`}>{it.result || "—"}</pre>}
          </div>
        )}
        {it.images?.length ? <div className="mb-1 mt-1.5 flex flex-wrap gap-2">{it.images.map((n) => <a key={n} href={imgUrl(n)} target="_blank" rel="noreferrer"><img src={imgUrl(n)} alt="" className="max-h-72 rounded-xl ring-1 ring-inset ring-black/[.08] dark:ring-white/[.08]" /></a>)}</div> : null}
      </div>
    );
  };
  const toolGroup = (ids: number[]) => {
    const tools = ids.map((i) => items![i] as ToolItem);
    if (tools.length === 1) return toolRow(tools[0], `t${ids[0]}`);
    const key = `g${ids[0]}`, on = open.has(key);
    const running = busy && tools.some((x) => x.result === undefined);
    const cnt: Record<Kind, number> = { run: 0, edit: 0, read: 0, web: 0, other: 0 };
    for (const x of tools) cnt[kindOf(x.name)]++;
    const parts = (["edit", "run", "read", "web", "other"] as Kind[]).filter((k) => cnt[k]).map((k) => t(`achat.sum.${k}`, { n: cnt[k] }));
    const live = running ? tools.find((x) => x.result === undefined) : undefined;
    return (
      <div key={key} className="flex flex-col">
        <button type="button" onClick={() => toggle(key)} aria-expanded={on}
          className="group/row flex min-h-[26px] min-w-0 items-center gap-2 text-left text-[13px] text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-100">
          {running ? <IconTool size={16} stroke={1.6} className="shrink-0" aria-hidden /> : <IconCheck size={16} stroke={1.8} className="shrink-0" aria-hidden />}
          <span className={`min-w-0 truncate ${running ? "mustard-shimmer" : ""}`}>{parts.join(" · ")}{live ? ` · ${live.name}` : ""}</span>
          {tools.some((x) => x.error) && <span className="shrink-0 rounded-full bg-red-500/10 px-1.5 text-[11px] text-red-600 dark:text-red-400">{t("achat.failed")}</span>}
          <IconChevronRight size={12} stroke={2} className={`shrink-0 transition ${on ? "rotate-90 opacity-100" : "opacity-0 group-hover/row:opacity-100"}`} aria-hidden />
        </button>
        {on && <div className="ml-1 mt-0.5 flex flex-col border-l border-black/[.08] pl-4 dark:border-white/[.08]">{tools.map((x, k) => toolRow(x, `t${ids[k]}`))}</div>}
        {!on && tools.some((x) => x.images?.length) && (
          <div className="mt-1.5 flex flex-wrap gap-2">{tools.flatMap((x) => x.images ?? []).map((n) => <a key={n} href={imgUrl(n)} target="_blank" rel="noreferrer"><img src={imgUrl(n)} alt="" className="max-h-72 rounded-xl ring-1 ring-inset ring-black/[.08] dark:ring-white/[.08]" /></a>)}</div>
        )}
      </div>
    );
  };

  const render = (it: ChatItem, i: number) => {
    switch (it.k) {
      case "user": return (
        <div key={i} className={`group/msg flex flex-col items-end gap-1 ${i ? "mt-2" : ""}`}>
          {it.images?.length ? <div className="flex flex-wrap justify-end gap-2">{it.images.map((n) => <img key={n} src={imgUrl(n)} alt="" className="max-h-48 rounded-xl border border-black/[.08] dark:border-white/[.08]" />)}</div> : null}
          {it.text && <div className="max-w-[80%] whitespace-pre-wrap break-words rounded-xl border border-black/[.07] bg-black/[.04] px-3.5 py-2.5 chat-text text-sm text-zinc-800 dark:border-white/[.08] dark:bg-white/[.06] dark:text-zinc-100">{it.text}</div>}
          <div className="flex gap-0.5 opacity-0 transition group-hover/msg:opacity-100 focus-within:opacity-100">
            <button type="button" className={iconBtn} title={t("achat.copy")} aria-label={t("achat.copy")} onClick={() => copy(`u${i}`, it.text)}>{copied === `u${i}` ? <IconCheck size={14} stroke={2} /> : <IconCopy size={14} stroke={1.8} />}</button>
            <button type="button" className={iconBtn} title={t("achat.edit")} aria-label={t("achat.edit")} onClick={() => void editSent(it.text, it.images)}><IconPencil size={14} stroke={1.8} /></button>
            <button type="button" className={iconBtn} title={t("achat.retry")} aria-label={t("achat.retry")} onClick={() => onSend(it.text, [], false)}><IconRefresh size={14} stroke={1.8} /></button>
          </div>
        </div>);
      case "text": return (
        <div key={i} className="group/msg flex flex-col gap-0.5">
          <div className="chat-text max-w-full text-sm text-zinc-800 dark:text-zinc-100"><Markdown copyCode>{it.text}</Markdown></div>
          <div className={`-ml-1.5 flex transition ${i === lastText && !busy ? "" : "opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100"}`}>
            <button type="button" className={iconBtn} title={t("achat.copy")} aria-label={t("achat.copy")} onClick={() => copy(`a${i}`, it.text)}>{copied === `a${i}` ? <IconCheck size={14} stroke={2} /> : <IconCopy size={14} stroke={1.8} />}</button>
          </div>
        </div>);
      case "tool": return null;
      case "perm": return it.state === "pending" ? null : ( // 묻는 카드는 입력 카드 자리에, 답한 뒤엔 한 줄 기록만
        <div key={i} className="flex min-h-[26px] items-center gap-2 text-[13px] text-zinc-500 dark:text-zinc-400">
          <IconShieldQuestion size={16} stroke={1.6} className="shrink-0" aria-hidden />
          <span className="shrink-0">{t(it.kind === "question" ? (it.state === "allowed" ? "achat.askDone" : "achat.askSkipped") : it.kind === "plan" ? (it.state === "allowed" ? "achat.planOkDone" : "achat.planKept") : it.state === "allowed" ? "achat.allowed" : "achat.denied")}</span>
          {it.kind === "question" ? it.answers && <span className="min-w-0 truncate text-[12px] text-zinc-500 dark:text-zinc-400" title={Object.entries(it.answers).map(([q, a]) => `${q} → ${[a].flat().join(", ")}`).join("\n")}>{Object.values(it.answers).map((a) => [a].flat().join(", ")).join(" · ")}</span>
            : !it.kind && <span className="min-w-0 truncate font-mono text-[12px] text-zinc-400 dark:text-zinc-500">{it.tool} {toolSummary(it.input)}</span>}
          {it.why && <span className="min-w-0 shrink truncate text-[12px] text-zinc-500 dark:text-zinc-400" title={it.why}>“{it.why}”</span>}
        </div>);
      case "done": return (
        <div key={i} className="-mt-2 text-[12.5px] tabular-nums text-zinc-400 dark:text-zinc-500">
          {it.ms != null ? t("achat.workedFor", { t: secs(it.ms) }) : t("achat.done")}
          {it.outTok != null && ` · ${it.outTok.toLocaleString()} tok`}
        </div>);
      case "error": return <div key={i} className="flex items-start gap-2.5 rounded-md border border-black/[.08] bg-zinc-100/20 p-3 text-[13px] text-zinc-700 dark:border-white/[.08] dark:bg-white/[.02] dark:text-zinc-300"><IconAlertTriangle size={15} stroke={1.8} className="mt-0.5 shrink-0 text-red-500" aria-hidden /><span className="whitespace-pre-wrap break-all">{it.text}</span></div>;
      case "note": if (it.code === "offer") return <BotOfferCard key={i} root={root} id={it.text} />; // #1426 새 봇 제안
        return ( // #1406 봇 자동화 결과 — 봇은 주인 다음 메시지에 같이 받음
        <div key={i} className={`flex flex-col gap-1 rounded-lg border px-3 py-2 ${it.tone === "warn" ? "border-amber-500/30 bg-amber-500/[.06]" : "border-black/[.08] bg-zinc-50 dark:border-white/[.08] dark:bg-white/[.03]"}`}>
          <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-zinc-500 dark:text-zinc-400">
            {it.code?.startsWith("req") ? <IconArrowForwardUp size={14} stroke={1.8} className={`shrink-0 ${it.tone === "warn" ? "text-amber-500" : ""}`} aria-hidden /> : <IconClockPlay size={14} stroke={1.8} className={`shrink-0 ${it.tone === "warn" ? "text-amber-500" : ""}`} aria-hidden />}
            <span className="min-w-0 truncate font-medium text-zinc-700 dark:text-zinc-200">{it.code === "permBusy" ? t("achat.permBusyTitle") : it.code === "cont" ? t("achat.contTitle") : it.code === "hidden" ? t("achat.hiddenTitle") : it.code === "tidy" || it.code === "tidyOff" ? t("bots.tidy.title") : it.code === "look" || it.code === "lookOff" ? t("bots.look.title") : it.code === "reqIn" ? t("bots.req.in", { name: it.title }) : it.code === "reqOut" ? t("bots.req.out", { name: it.title }) : it.code === "reqStatus" ? t("bots.req.status", { name: it.title }) : it.code === "waitingLong" ? t("bots.items.waitingLongTitle") : it.title}</span>
            <span className="shrink-0 tabular-nums">· {new Date(it.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
          </div>
          {it.code === "paused" ? <p className="text-[12.5px] text-zinc-600 dark:text-zinc-300">{t("bots.auto.pausedNote")}</p>
            : it.code === "tidy" ? <p className="text-[12.5px] text-zinc-600 dark:text-zinc-300">{t("bots.tidy.note", { merged: it.text.split(",")[0] ?? 0, retired: it.text.split(",")[1] ?? 0 })}</p>
            : it.code === "tidyOff" ? <p className="text-[12.5px] text-zinc-600 dark:text-zinc-300">{t("bots.tidy.offNote", { why: it.text })}</p>
            : it.code === "look" ? <p className="text-[12.5px] text-zinc-600 dark:text-zinc-300">{t("bots.look.note", { n: it.text })}</p>
            : it.code === "waitingLong" ? <p className="whitespace-pre-line text-[12.5px] text-zinc-600 dark:text-zinc-300">{t("bots.items.waitingLongNote", { list: it.text })}</p>
            : it.code === "lookOff" ? <p className="text-[12.5px] text-zinc-600 dark:text-zinc-300">{t("bots.look.offNote", { why: it.text })}</p>
            : it.code === "permBusy" ? <p className="text-[12.5px] text-zinc-600 dark:text-zinc-300">{t("achat.permBusy", { tool: it.text })}</p>
            : it.code === "cont" ? (() => { // #1467 사용 한도 뒤 이어가기 — 기다림이면 [안 함]
              const [at, st] = it.text.split(":"), when = new Date(Number(at)).toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
              const waiting = !st && !(items ?? []).slice(i + 1).some((x) => x.k === "user");
              return <div className="flex flex-wrap items-center gap-x-2 text-[12.5px] text-zinc-600 dark:text-zinc-300">
                <span>{t(st === "off" ? "achat.contOff" : st === "sent" ? "achat.contSent" : waiting ? "achat.contAt" : "achat.contOff", { t: when })}</span>
                {waiting && <button type="button" onClick={() => void post("/api/chat/sessions", { root, op: "cont-off", id })} className="rounded-md px-1.5 py-0.5 font-medium text-mustard-700 hover:bg-mustard-500/10 dark:text-mustard-300">{t("achat.contCancel")}</button>}
              </div>; })()
            : it.code === "hidden" ? <p className="text-[12.5px] text-zinc-600 dark:text-zinc-300">{t("achat.hidden", { n: it.text })}</p>
            : it.code === "reqOut" && !it.text && it.tone !== "warn" ? <p className="text-[12.5px] text-zinc-600 dark:text-zinc-300">{t("bots.req.quiet")}</p>
            : it.text && <div className="max-h-60 overflow-y-auto text-[13px] leading-relaxed text-zinc-700 [overflow-wrap:anywhere] dark:text-zinc-200">{it.tone === "warn" ? <span className="whitespace-pre-wrap">{t("bots.auto.failedNote", { why: it.text })}</span> : <Markdown>{it.text}</Markdown>}</div>}
          {it.tone !== "warn" && it.code !== "tidy" && it.code !== "look" && it.code !== "permBusy" && it.code !== "cont" && it.code !== "hidden" && <p className="text-[11px] text-zinc-400 dark:text-zinc-500">{t("bots.auto.noteHint")}</p>}
        </div>);
      case "stopped": return <div key={i} className="text-[12.5px] text-zinc-400 dark:text-zinc-500">{t("achat.stopped")}</div>;
      case "bg": return <div key={i} className="truncate text-[12.5px] text-zinc-400 dark:text-zinc-500">{t(it.state === "failed" ? "achat.bgFailed" : it.state === "stopped" ? "achat.bgStopped" : "achat.bgDone")}{it.text && ` · ${it.text}`}</div>;
    }
  };

  const composer = (
    <ChatComposer root={root} meta={meta} providers={providers} busy={busy} history={history} ctx={ctx} initialText={stashOf(id).text} initialImages={stashOf(id).images} onText={(text, images) => stash(id, { text, images })}
      onSend={onSend} onStop={stop} onOptions={(o) => void setOptions(o)} onAppCommand={appCommand} draft={draft} onDraftTaken={() => setDraft(undefined)} />
  );

  if (items === null) return ( // 보이는지 재는 자리(첫 snapshot 전)
    <div ref={setRootEl} className={`flex h-full min-h-0 justify-center ${stuck ? "items-center" : ""}`}>
      {!stuck && <Skeleton rows={6} className={`w-full max-w-xl px-6 py-10 ${place ? "" : "nunopi-late"}`} />}{/* 컴퓨터가 바쁘면 몇 초 걸림 — 빈 칸으로 두지 않게(#1490). 일반 채팅은 늦을 때만 */}
      {stuck && (
        <p role="alert" className="text-[13px] text-zinc-500 dark:text-zinc-400">{t("achat.loadFailed")}{" "}
          <button type="button" onClick={() => { setStuck(false); setAgain((n) => n + 1); }} className="font-medium text-mustard-700 underline-offset-2 hover:underline dark:text-mustard-300">{t("bots.retry")}</button>
        </p>
      )}
    </div>
  );
  return (
    <div ref={setRootEl} className="relative flex h-full min-h-0 flex-col"
      onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") { e.preventDefault(); appCommand("find"); } }}>
      {find && (
        <div className="absolute right-4 top-2 z-30 flex items-center gap-1 rounded-full bg-white py-1 pl-3 pr-1 shadow-[0_0_0_1px_rgba(0,0,0,0.06),0_4px_16px_rgba(0,0,0,0.1)] dark:bg-zinc-800 dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08),0_4px_16px_rgba(0,0,0,0.4)]">
          <input ref={findRef} value={find.q} placeholder={t("achat.find")} onChange={(e) => setFind({ q: e.target.value, idx: 0, n: find.n })}
            onKeyDown={(e) => { if (e.key === "Enter") setFind({ ...find, idx: find.n ? (find.idx + (e.shiftKey ? find.n - 1 : 1)) % find.n : 0 }); else if (e.key === "Escape") setFind(null); }}
            className="w-40 bg-transparent text-[13px] text-zinc-800 outline-none placeholder:text-zinc-400 dark:text-zinc-100" />
          <span className="min-w-[36px] text-right text-[11.5px] tabular-nums text-zinc-400">{find.q ? `${find.n ? find.idx + 1 : 0}/${find.n}` : ""}</span>
          <button type="button" className={iconBtn} aria-label="prev" onClick={() => setFind({ ...find, idx: find.n ? (find.idx + find.n - 1) % find.n : 0 })}><IconChevronUp size={14} /></button>
          <button type="button" className={iconBtn} aria-label="next" onClick={() => setFind({ ...find, idx: find.n ? (find.idx + 1) % find.n : 0 })}><IconChevronDown size={14} /></button>
          <button type="button" className={iconBtn} aria-label={t("achat.close")} onClick={() => setFind(null)}><IconX size={14} /></button>
        </div>
      )}
      <div ref={scrollRef} onScroll={(e) => { const el = e.currentTarget; const b = el.scrollHeight - el.scrollTop - el.clientHeight < 40; stick.current = b; scrollTop.current = el.scrollTop; setAtBottom(b); }}
        className="nunopi-scroll min-h-0 flex-1 overflow-y-auto">
        {empty ? (
          // 빈 채팅 — 입력 카드는 늘 아래, 가운데엔 아이콘 원 + 제목 + 부제
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            {emptyText?.icon ?? <span className="flex size-12 items-center justify-center rounded-full bg-mustard-500/10 text-mustard-600 dark:bg-mustard-400/10 dark:text-mustard-400"><IconMessageCircle size={24} stroke={1.6} aria-hidden /></span>}
            <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">{emptyText ? emptyText.title : t("achat.emptyTitle", { agent: P(meta.provider).label })}</p>
            <p className="max-w-sm text-balance text-xs text-zinc-500 dark:text-zinc-400">{emptyText ? emptyText.sub : t("achat.emptySub", { agent: P(meta.provider).label })}</p>
          </div>
        ) : (
          <div className={`${COL} flex flex-col gap-5 pb-5 pt-10`}>
            {rows.map((r) => r.k === "tools" ? toolGroup(r.ids)
              : r.k === "fold" ? (
                <button key={r.key} type="button" onClick={() => toggle(r.key)}
                  className="flex min-h-8 items-center gap-1.5 border-b border-black/[.07] text-[13px] text-zinc-500 transition hover:text-zinc-800 dark:border-white/[.07] dark:text-zinc-400 dark:hover:text-zinc-200">
                  <IconChevronRight size={13} stroke={2} className="shrink-0" aria-hidden />
                  {r.ms != null ? t("achat.workedFor", { t: secs(r.ms) }) : t("achat.done")}{r.tools ? ` · ${t("achat.sum.other", { n: r.tools })}` : ""}
                </button>)
              : render(items[r.i], r.i))}
            {streaming && <div className="chat-text max-w-full text-sm text-zinc-800 dark:text-zinc-100"><Markdown>{streaming}</Markdown></div>}
            {busy && !streaming && <span className="mustard-shimmer self-start text-[13px] tabular-nums text-zinc-500 dark:text-zinc-400">{t("achat.working")} {busySince ? secs(Math.max(0, (now || busySince) - busySince)) : ""}</span>}
          </div>
        )}
      </div>
      <div className={`relative ${COL} shrink-0 pb-4 pt-2`}>
        <div className="pointer-events-none absolute inset-x-0 -top-10 h-10 bg-gradient-to-t from-white to-transparent dark:from-[var(--s-pane)]" aria-hidden />
        {!atBottom && !empty && (
          <button type="button" onClick={toBottom} aria-label={t("achat.toBottom")}
            className="absolute -top-10 left-1/2 z-10 flex size-8 -translate-x-1/2 items-center justify-center rounded-full border border-black/[.08] bg-white text-zinc-600 transition hover:text-zinc-900 dark:border-white/[.1] dark:bg-zinc-800 dark:text-zinc-300 dark:hover:text-white">
            <IconChevronDown size={16} stroke={2} aria-hidden />
          </button>
        )}
        {/* 대기열 — 카드 하나(머리: 대기 N개·모두 지우기), 쉬면 위에서부터 하나씩 보냄 */}
        {queue.length > 0 && (
          <div className="mb-2 divide-y divide-black/[.06] overflow-hidden rounded-lg border border-black/[.09] bg-white text-[13px] dark:divide-white/[.06] dark:border-white/[.09] dark:bg-white/[.03]">
            <div className="flex items-center px-3 py-1.5 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="mr-auto">{paused ? t("achat.queuePaused", { n: queue.length }) : t("achat.queuedN", { n: queue.length })}</span>
              {paused && <button type="button" onClick={() => { flushing.current = false; setPaused(false); }} className="rounded px-1.5 py-0.5 font-medium text-mustard-700 hover:bg-mustard-500/10 dark:text-mustard-300">{t("achat.queueResume")}</button>}
              <button type="button" onClick={() => setQueue([])} className="rounded px-1.5 py-0.5 hover:bg-black/[.05] hover:text-zinc-800 dark:hover:bg-white/[.08] dark:hover:text-zinc-200">{t("achat.clearQueue")}</button>
            </div>
            {queue.map((q) => (
              <div key={q.id} className="flex items-center gap-2 py-1 pl-3 pr-1 text-zinc-700 dark:text-zinc-300">
                <span className="min-w-0 flex-1 truncate">{q.text || "🖼"}</span>
                <button type="button" className={iconBtn} title={t("achat.edit")} aria-label={t("achat.edit")} onClick={() => { setQueue((x) => x.filter((y) => y.id !== q.id)); edit(q.text, q.images); }}><IconPencil size={13} stroke={1.8} /></button>
                <button type="button" onClick={() => { setQueue((x) => x.filter((y) => y.id !== q.id)); void sendNow(q.text, q.images, q.n); }}
                  className="flex h-6 items-center gap-1 rounded-md px-2 text-xs text-zinc-600 hover:bg-black/[.05] dark:text-zinc-300 dark:hover:bg-white/[.08]"><IconSend size={12} stroke={1.8} aria-hidden />{t("achat.sendNow")}</button>
                <button type="button" className={iconBtn} title={t("achat.removeQueued")} aria-label={t("achat.removeQueued")} onClick={() => setQueue((x) => x.filter((y) => y.id !== q.id))}><IconX size={13} stroke={2} /></button>
              </div>
            ))}
          </div>
        )}
        {note && <p className="mb-1.5 px-1 text-xs text-red-600 dark:text-red-400">{note}</p>}
        {meta.handedOff && (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-mustard-400/40 bg-mustard-500/[.06] px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300">
            <IconTerminal2 size={14} stroke={1.8} className="shrink-0 text-mustard-600 dark:text-mustard-400" aria-hidden />
            <span className="min-w-0 flex-1">{t("achat.handedOffBanner")}</span>
            <button type="button" onClick={async () => { const r = await post("/api/chat/sessions", { root, op: "resume-here", id }); if (r?.ok && r.chat) onMeta(r.chat as Meta); }}
              className="shrink-0 rounded-md px-2 py-0.5 font-medium text-mustard-700 hover:bg-mustard-500/10 dark:text-mustard-300">{t("achat.resumeHere")}</button>
          </div>
        )}
        {/* 권한 묻기 — 입력 카드 자리에 카드로(답하면 타임라인엔 한 줄 기록). Esc = 거절 */}
        {pendingPerm?.kind ? <ChatAskCard key={pendingPerm.id} kind={pendingPerm.kind} input={pendingPerm.input} onAnswer={(allow, why, answers) => answerAsk(pendingPerm.id, allow, why, answers, pendingPerm.kind === "plan")} />
        : pendingPerm ? (
          <div className="rounded-lg border border-black/[.11] bg-white px-4 py-3 shadow-xs dark:border-white/[.09] dark:bg-white/[.04]" tabIndex={-1}
            onKeyDown={(e) => { if (e.key === "Escape") answer(pendingPerm.id, false); }}>
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-800 dark:text-zinc-100"><IconShieldQuestion size={16} stroke={1.6} className="text-mustard-600 dark:text-mustard-400" aria-hidden />{t("achat.permAsk", { tool: pendingPerm.tool })}</div>
            <code className="nunopi-scroll mt-2 block max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-md bg-black/[.04] px-2.5 py-1.5 font-mono text-xs text-zinc-600 dark:bg-white/[.05] dark:text-zinc-300">{toolSummary(pendingPerm.input) || pendingPerm.input}</code>
            <div className="mt-3 flex gap-2">
              <button type="button" autoFocus onClick={() => answer(pendingPerm.id, true)} className="rounded-md bg-zinc-900 px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white">{t("achat.allow")}</button>
              <input value={whyAt.perm === pendingPerm.id ? whyAt.text : ""} onChange={(e) => setWhyAt({ perm: pendingPerm.id, text: e.target.value })} placeholder={t("achat.denyWhy")} aria-label={t("achat.denyWhy")}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && whyAt.perm === pendingPerm.id && whyAt.text.trim()) { e.preventDefault(); answer(pendingPerm.id, false, true); } }}
                className="min-w-0 flex-1 rounded-md border border-black/[.11] bg-transparent px-2.5 py-1.5 text-sm text-zinc-800 outline-none placeholder:text-zinc-400 focus:border-mustard-500/60 dark:border-white/[.12] dark:text-zinc-100" />
              <button type="button" onClick={() => answer(pendingPerm.id, false, true)} className="rounded-md border border-black/[.11] px-4 py-1.5 text-sm font-semibold text-zinc-700 transition hover:bg-black/[.04] dark:border-white/[.12] dark:text-zinc-200 dark:hover:bg-white/[.06]">{t("achat.deny")} <span className="ml-1 text-xs font-normal text-zinc-400">Esc</span></button>
            </div>
          </div>
        ) : composer}
        {/* 상태 줄 — 기기 · 폴더(워크트리) · 브랜치, 누르면 복사, 좁으면 기기부터 숨김 */}
        {where && showWhere && (
          <div className="mt-1 flex h-[22px] min-w-0 items-center gap-3 px-3 text-[11px] text-zinc-500 dark:text-zinc-400">
            {where.host && <button type="button" onClick={() => copy("host", where.host)} title={where.host} className="hidden min-w-0 items-center gap-1 hover:text-zinc-800 sm:flex dark:hover:text-zinc-200"><IconServer size={12} stroke={1.8} className="shrink-0" aria-hidden /><span className="truncate">{copied === "host" ? t("achat.copied") : where.host}</span></button>}
            <button type="button" onClick={() => copy("folder", root)} title={root} className="flex min-w-0 items-center gap-1 hover:text-zinc-800 dark:hover:text-zinc-200"><IconFolder size={12} stroke={1.8} className="shrink-0" aria-hidden /><span className="truncate">{copied === "folder" ? t("achat.copied") : place ?? where.folder}</span><span className="shrink-0 text-zinc-400 dark:text-zinc-500">· {t(where.worktree ? "achat.whereWorktree" : "achat.whereFolder")}</span></button>
            {where.branch && <button type="button" onClick={() => copy("branch", where.branch)} title={where.branch} className="flex min-w-0 items-center gap-1 hover:text-zinc-800 dark:hover:text-zinc-200"><IconGitBranch size={12} stroke={1.8} className="shrink-0" aria-hidden /><span className="truncate font-mono">{copied === "branch" ? t("achat.copied") : where.branch}</span></button>}
          </div>
        )}
      </div>
    </div>
  );
}
