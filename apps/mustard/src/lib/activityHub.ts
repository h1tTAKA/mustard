// 학습 활동 실시간 연결을 창에 하나로 공유(#1486) — 레포마다 하나씩 열면 같은 주소 동시 연결 한도(6)가 차서
// 다른 요청이 오류도 없이 기다림(봇 화면이 빈 채로 멈추던 원인). 받은 이벤트를 레포별로 나눠 주고,
// 늦게 붙은 레포에는 그동안 받아 둔 최근 것을 먼저 흘려 줌(#1043 — 늦게 연 레포가 빈 채로 남지 않게).
import { matchesRoot, type ActivityEvent } from "./mcpActivity.ts";

type Source = { onopen: (() => void) | null; onerror: (() => void) | null; onmessage: ((m: { data: string }) => void) | null; close: () => void; readyState?: number };
export type ActivitySub = { root: string; onEvent: (e: ActivityEvent) => void; onUp: () => void; onDown: () => void };
const KEEP = 200, REPLAY = 100, REOPEN_MS = 3_000; // 서버 링(200)·예전 레포별 재생 수(100)와 같게

export function makeActivityHub(open: () => Source, reopenMs = REOPEN_MS) {
  const subs = new Set<ActivitySub>();
  let es: Source | null = null, up = false, buf: ActivityEvent[] = [];
  const start = () => {
    const s = open();
    es = s;
    s.onopen = () => { up = true; buf = []; for (const x of subs) x.onUp(); }; // 서버가 최근 것을 처음부터 다시 주므로 비움
    s.onerror = () => {
      up = false;
      for (const x of subs) x.onDown();
      // 브라우저가 다시 잇기를 포기한 연결(서버가 오류로 답함) — 하나를 같이 쓰니 여기서 새로 엶
      if (s.readyState === 2) setTimeout(() => { if (es === s && subs.size) start(); }, reopenMs);
    };
    s.onmessage = (m) => {
      let e: ActivityEvent;
      try { e = JSON.parse(m.data) as ActivityEvent; } catch { return; }
      if (!e?.target || typeof e.root !== "string") return;
      buf.push(e);
      if (buf.length > KEEP) buf.splice(0, buf.length - KEEP);
      for (const x of subs) if (matchesRoot(e.root, x.root)) x.onEvent(e);
    };
  };
  return (sub: ActivitySub): (() => void) => {
    subs.add(sub);
    if (!es) start();
    else if (up) { sub.onUp(); for (const e of buf.filter((x) => matchesRoot(x.root, sub.root)).slice(-REPLAY)) sub.onEvent(e); }
    return () => {
      subs.delete(sub);
      if (!subs.size) { es?.close(); es = null; up = false; buf = []; }
    };
  };
}

export const subscribeActivity = makeActivityHub(() => new EventSource("/api/repo/mcp/activity/stream") as unknown as Source);
