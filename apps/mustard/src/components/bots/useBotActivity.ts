// #1470 봇 활동 훅 — 몇 초마다 /api/crew/bots/activity. 상태 점·정렬 재료 + 알림(봇이 나를 부름·답을 마침).
// 워크스페이스 맨 위에서 늘 돌림(봇 화면을 한 번도 안 열어도 알림). 봇 화면이 보일 땐 4초, 아니면 15초.
// 안 읽음 = 주인 대화가 마지막으로 본 뒤 바뀜(본 때는 이 기기 localStorage). 알림 끄기도 봇마다 localStorage.
import { useCallback, useEffect, useRef, useState } from "react";
import type { BotAct } from "@/app/api/crew/bots/activity/route";

export type { BotAct };
export type BotActivity = ReturnType<typeof useBotActivity>;
const SEEN_KEY = "nunopi:bots-seen", MUTE_KEY = "nunopi:bots-muted";
const readMap = <V,>(k: string): Record<string, V> => { try { const v = JSON.parse(localStorage.getItem(k) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } };
const writeMap = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 넘김 */ } };
type T = (k: string, v?: Record<string, string | number>) => string;

export function useBotActivity(fast: boolean, t: T) {
  const [act, setAct] = useState<Record<string, BotAct>>({});
  const [seen, setSeen] = useState<Record<string, number>>(() => readMap<number>(SEEN_KEY));
  const [muted, setMuted] = useState<Record<string, boolean>>(() => readMap<boolean>(MUTE_KEY));
  const [looking, setLooking] = useState<string | null>(null); // 봇 화면에서 지금 보고 있는 봇(안 보이면 null)
  const prev = useRef<Record<string, BotAct> | null>(null);
  const live = useRef({ fast, t, looking, muted });
  useEffect(() => { live.current = { fast, t, looking, muted }; }); // 타이머가 옛 값을 잡지 않게

  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const j = await fetch("/api/crew/bots/activity").then((r) => r.json());
        if (stop || !j?.ok) return;
        const next = j.act as Record<string, BotAct>, before = prev.current, { t: tr, looking: here, muted: off } = live.current;
        if (before) for (const [id, a] of Object.entries(next)) { // 처음 읽은 건 알림 안 함(앱을 켤 때 몰려 오지 않게)
          const p = before[id];
          if (!p || off[id]) continue;
          const title = a.name || (a.builtin ? tr(`crew.role.${id}`) : id);
          if ((a.ask && !p.ask) || a.needs > p.needs) void window.nunopiDesktop?.notify({ title, body: tr("bots.notify.needs"), suppressWhileFocused: here === id });
          else if (p.busy && !a.busy && a.at > p.at) void window.nunopiDesktop?.notify({ title, body: tr("bots.notify.done"), suppressWhileFocused: here === id });
        }
        if (!before) setSeen((s) => { // 처음 본 봇은 지금까지를 읽은 것으로(설치 직후 전부 '안 읽음'이 되지 않게)
          const miss = Object.entries(next).filter(([id]) => s[id] === undefined);
          if (!miss.length) return s;
          const n = { ...s, ...Object.fromEntries(miss.map(([id, a]) => [id, a.at])) }; writeMap(SEEN_KEY, n); return n;
        });
        prev.current = next;
        setAct(next);
      } catch { /* 다음에 다시 */ } finally { if (!stop) timer = setTimeout(tick, live.current.fast ? 4_000 : 15_000); }
    };
    void tick();
    return () => { stop = true; clearTimeout(timer); };
  }, []);
  // 보고 있는 봇은 읽음으로(새 답도 바로)
  const at = looking ? act[looking]?.at : undefined;
  useEffect(() => {
    if (!looking || at === undefined || (seen[looking] ?? 0) >= at) return;
    const n = { ...seen, [looking]: at }; writeMap(SEEN_KEY, n); setSeen(n); // eslint-disable-line react-hooks/set-state-in-effect -- 보고 있는 봇의 새 답을 읽음으로
  }, [looking, at, seen]);
  const toggleMute = useCallback((id: string) => setMuted((m) => { const n = { ...m }; if (n[id]) delete n[id]; else n[id] = true; writeMap(MUTE_KEY, n); return n; }), []);
  const unread = useCallback((id: string) => { const a = act[id]; return !!a && a.at > (seen[id] ?? 0) && looking !== id; }, [act, seen, looking]);
  return { act, unread, muted, toggleMute, look: setLooking };
}

// 줄 상태 — 나 필요 > 안 읽음 > 일하는 중 > 조용
export type BotTier = "needs" | "unread" | "busy" | "idle";
export const tierOf = (a: BotAct | undefined, unread: boolean): BotTier => (!a ? "idle" : a.ask || a.needs > 0 ? "needs" : unread ? "unread" : a.busy ? "busy" : "idle");
export const TIER_RANK: Record<BotTier, number> = { needs: 0, unread: 1, busy: 2, idle: 3 };
