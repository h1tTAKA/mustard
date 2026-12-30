"use client";
// 봇 화면 읽기 공용(#1486) — 시간 제한 있는 읽기, 몇 초마다 다시 읽기, 읽는 중(뼈대)·실패(다시 시도) 표시.
// 요청이 안 끝나면(서버 멈춤·연결 한도) 빈 칸으로 남지 않고 실패로 보임.
import { useCallback, useEffect, useRef, useState } from "react";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useT } from "@mustard/core";

export const READ_MS = 10_000;
// #1507 설정 화면에서 봇을 고친 뒤 — 뒤에 떠 있던 봇 화면이 다시 읽게
export const BOTS_CHANGED = "mustard:bots-changed";
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 라우트마다 모양이 다름(pick이 고름)
export async function readJson(url: string): Promise<any> {
  const j = await fetch(url, { signal: AbortSignal.timeout(READ_MS) }).then((r) => r.json());
  if (!j?.ok) throw new Error(j?.error || "failed");
  return j;
}

// 만들기처럼 도중에 끊으면 안 되는 부탁 — 요청은 두고 기다리기만 그만둠(늦게 성공해도 다시 열면 그 대화를 찾음)
export const within = <T,>(p: Promise<T>, ms = 20_000): Promise<T | null> => Promise.race([p, new Promise<null>((r) => { setTimeout(() => r(null), ms); })]);

// 읽던 중이면 주기 읽기는 건너뜀(느린 응답이 쌓이거나, 새 요청이 앞 요청의 실패를 계속 가리지 않게). reload는 늘 새로.
// url이 바뀌면(다른 봇) 부모가 key로 새로 그림.
export function useRead<T>(url: string, pick: (j: any) => T, { active = true, every }: { active?: boolean; every?: number } = {}) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState(false);
  const raw = useRef(""); // 마지막으로 그린 값 — 몇 초마다 읽어도 같으면 다시 안 그림(긴 티켓·목록, #1490 리뷰)
  const seq = useRef(0), reading = useRef(false), pickRef = useRef(pick);
  useEffect(() => { pickRef.current = pick; });
  const reload = useCallback(() => {
    const my = ++seq.current;
    reading.current = true;
    void readJson(url).then((j) => { if (my === seq.current) { const v = pickRef.current(j), s = JSON.stringify(v); if (s !== raw.current) { raw.current = s; setData(v); } setError(false); } }, () => { if (my === seq.current) setError(true); })
      .finally(() => { if (my === seq.current) reading.current = false; });
  }, [url]);
  // 저장 응답으로 바로 바꿀 때 — 먼저 나간 읽기가 뒤늦게 옛 값으로 덮지 않게
  const put = useCallback((v: T) => { ++seq.current; reading.current = false; raw.current = JSON.stringify(v); setData(v); setError(false); }, []);
  useEffect(() => {
    if (!active) return;
    reload();
    window.addEventListener(BOTS_CHANGED, reload);
    const id = every ? setInterval(() => { if (document.visibilityState === "visible" && !reading.current) reload(); }, every) : undefined;
    return () => { window.removeEventListener(BOTS_CHANGED, reload); clearInterval(id); };
  }, [active, reload, every]);
  return { data, error, reload, put };
}

const BAR = "rounded bg-zinc-200/80 dark:bg-zinc-700/50";
export function Skeleton({ rows = 4, className = "px-3 py-3" }: { rows?: number; className?: string }) {
  const t = useT();
  return (
    <div role="status" aria-label={t("bots.loading")} className={`flex animate-pulse flex-col gap-3.5 motion-reduce:animate-none ${className}`}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-2.5">
          <span className={`size-3.5 shrink-0 ${BAR}`} />
          <span className={`h-2.5 ${BAR}`} style={{ width: `${[72, 54, 64, 42][i % 4]}%` }} />
        </div>
      ))}
    </div>
  );
}

export function ReadFailed({ text, onRetry, className = "px-4 py-5" }: { text: string; onRetry: () => void; className?: string }) {
  const t = useT();
  return (
    <div role="alert" className={`flex items-start gap-2 text-[12.5px] leading-snug text-zinc-500 dark:text-zinc-400 ${className}`}>
      <IconAlertTriangle size={14} stroke={2} className="mt-px shrink-0 text-amber-500" aria-hidden />
      <span className="min-w-0 flex-1">{text}</span>
      <button type="button" onClick={onRetry} className="shrink-0 font-medium text-mustard-700 underline-offset-2 hover:underline dark:text-mustard-300">{t("bots.retry")}</button>
    </div>
  );
}
// 아직 데이터가 없을 때 한 줄로 — 실패면 실패, 아니면 뼈대
export const Pending = ({ error, text, onRetry, rows, className }: { error: boolean; text: string; onRetry: () => void; rows?: number; className?: string }) =>
  error ? <ReadFailed text={text} onRetry={onRetry} className={className} /> : <Skeleton rows={rows} className={className} />;
