"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { IconBrandX, IconGauge, IconRefresh, IconSparkles, IconTerminal2 } from "@tabler/icons-react";
import { useT } from "@mustard/core";
import type { ProviderUsage, ProviderUsageResult, UsageWindow } from "@/lib/usage/types";

const STALE_MS = 30_000; // 최근 결과 재사용(호버/활성전환 시 과호출 방지)
const POLL_MS = 60_000;  // 활성 워크스페이스에서 자동 갱신 주기(5h/주간 윈도우라 분 단위면 충분)

function barColor(pct: number): string {
  if (pct >= 90) return "bg-rose-500";
  if (pct >= 70) return "bg-amber-500";
  return "bg-emerald-500";
}

// 리셋까지 남은 시간을 상대 표기("6d 23h" / "5h 43m" / "53m"). 절대 시각은 요일이 빠져 모호해 상대로(#735).
function remaining(resetsAt: number | null | undefined): string | null {
  if (resetsAt == null) return null;
  const ms = resetsAt - Date.now();
  if (ms <= 0) return "now";
  const totalMin = Math.floor(ms / 60000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

// 사용 한도 윈도우 한 줄 — 라벨 + %·리셋까지 남은 시간 + 진행 바.
function WinRow({ label, w }: { label: string; w: UsageWindow | null | undefined }) {
  if (!w) return null;
  const rem = remaining(w.resetsAt) ?? w.resetLabel;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-zinc-500 dark:text-zinc-400">{label}</span>
        <span className="font-medium text-zinc-700 dark:text-zinc-200">
          {Math.round(w.usedPercent)}%{rem ? <span className="ml-1 font-normal text-zinc-400 dark:text-zinc-500">· {rem}</span> : null}
        </span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-700">
        <div className={`h-full rounded-full transition-all ${barColor(w.usedPercent)}`} style={{ width: `${Math.min(100, Math.max(0, w.usedPercent))}%` }} />
      </div>
    </div>
  );
}

// provider 한 블록 — 아이콘+이름 + 윈도우들 또는 상태 메시지.
function ProviderBlock({ u, name, Icon, t }: { u: ProviderUsage; name: string; Icon: typeof IconSparkles; t: (k: string, v?: Record<string, string | number>) => string }) {
  const hasWindows = u.status === "ok" && (u.session || u.weekly || u.monthly || u.fableWeekly);
  // 상태 메시지 — 토큰이 낡음(Grok·Codex)·환경변수 토큰(Claude)은 "그 CLI 한번 돌려 갱신"(needsRefresh, #1447), 로그인됐으나 무료라 한도 없음(signedIn),
  // 로그인 안 됨(unavailable), 그 외 에러.
  const statusMsg = u.needsRefresh ? t("usage.cliRefresh", { cli: u.provider })
    : u.signedIn ? t("usage.grokNoQuota")
    : u.status === "unavailable" ? t("usage.unavailable")
    : t("usage.error");
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-zinc-700 dark:text-zinc-200">
        <Icon size={14} stroke={2} className="shrink-0 text-zinc-400" aria-hidden />
        {name}
      </div>
      {hasWindows ? (
        <div className="flex flex-col gap-2">
          <WinRow label={t("usage.session")} w={u.session} />
          <WinRow label={t("usage.weekly")} w={u.weekly} />
          <WinRow label={t("usage.monthly")} w={u.monthly} />
          <WinRow label={t("usage.fable")} w={u.fableWeekly} />
          {u.stale && <p className="text-[10.5px] text-zinc-400 dark:text-zinc-500">{t("usage.stale", { code: u.code ?? "" })}</p>}
        </div>
      ) : (
        <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
          {statusMsg}
          {u.code && <span className="ml-1 font-mono text-[10.5px]">({u.code}{u.keys?.length ? `: ${u.keys.join(", ")}` : ""})</span>}
        </p>
      )}
    </div>
  );
}

// 하단 바 우측 사용량 모니터(#735) — 아이콘 호버 시 Claude·Codex 한도 팝오버. 데스크톱에서만.
// active(=이 워크스페이스가 화면에 보임)일 때만 폴링 — keep-alive로 여러 탭 마운트 시 N중복 폴링 방지.
export default function UsageMonitor({ active = true }: { active?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);                             // 팝오버 위치 기준(버튼 래퍼)
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null); // fixed 좌표(뷰포트 클램프)
  const [data, setData] = useState<ProviderUsageResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fetchedAt = useRef(0);
  const [ready, setReady] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- 마운트 1회(데스크톱 API 판별은 클라에서만)
  useEffect(() => { setReady(true); }, []);

  const api = ready && typeof window !== "undefined" ? window.nunopiDesktop : undefined;

  // load는 참조 안정(useCallback []) — fetchedAt ref로 staleness 판정. 폴링 인터벌이 매번 재설정되지 않게.
  const load = useCallback(async (force: boolean) => {
    const fn = window.nunopiDesktop?.getProviderUsage;
    if (!fn) return;
    if (!force && Date.now() - fetchedAt.current < STALE_MS) return;
    setLoading(true);
    setErr(null);
    try {
      const r = await fn();
      setData(r);
      fetchedAt.current = Date.now();
    } catch (e) {
      // IPC 실패(예: 앱 완전 재시작 안 해 핸들러 없음) 등 — "loading"에 갇히지 않게 에러로 노출.
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // 활성 워크스페이스에서 자동 갱신 — 진입 즉시 1회 + POLL_MS마다.
  // 성능(#838): 사용량은 에이전트가 CLI로 토큰을 실제 소비할 때만 변함 → 주기마다 terminal.list(cheap 로컬 IPC)로
  // 실행 중 에이전트가 있을 때만 getProviderUsage(네트워크) 호출. idle엔 스킵(상시 네트워크 폴링 제거). 진입 1회는 유지.
  useEffect(() => {
    if (!active || !api?.getProviderUsage) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 비동기 로드(내부 setState는 이펙트 동기 실행 아님)
    void load(false);
    const id = setInterval(() => {
      const list = window.nunopiDesktop?.terminal?.list;
      if (!list) { void load(true); return; } // list 미지원이면 기존대로(안전)
      void list().then((ss) => { if (Array.isArray(ss) && ss.some((s) => s.agent)) void load(true); }).catch(() => {});
    }, POLL_MS);
    return () => clearInterval(id);
  }, [active, api, load]);

  if (ready && !api?.getProviderUsage) return null; // 웹 등 미지원(마운트 전엔 렌더해 깜빡임 방지)

  // 팝오버 위치 — 조상 overflow/좁은 패널서 왼쪽 잘림 방지. 버튼 기준 fixed + 뷰포트 클램프.
  const openPopover = () => {
    setOpen(true); void load(false);
    const el = wrapRef.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const W = 256, M = 8; // 팝오버 폭(w-64) · 화면 여백
    const left = Math.max(M, Math.min(r.right - W, window.innerWidth - W - M)); // 버튼 우측 정렬, 화면 안으로 클램프
    const bottom = Math.max(M, window.innerHeight - r.top + 6);                 // 버튼 위로
    setPos({ left, bottom });
  };

  return (
    <div ref={wrapRef} className="relative" onMouseEnter={openPopover} onMouseLeave={() => setOpen(false)}>
      <button type="button" title={t("usage.title")} aria-label={t("usage.title")}
        className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-300">
        <IconGauge size={14} stroke={2} aria-hidden />
      </button>
      {open && pos && (
        <div style={{ left: pos.left, bottom: pos.bottom }} className="fixed z-50 w-64 rounded-xl border border-zinc-200 bg-white p-3 shadow-xl dark:border-zinc-700 dark:bg-[var(--s-bar)]">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[12px] font-semibold text-zinc-700 dark:text-zinc-200">{t("usage.title")}</span>
            <button type="button" onClick={() => void load(true)} disabled={loading} title={t("usage.refresh")} aria-label={t("usage.refresh")}
              className="rounded p-0.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-600 disabled:opacity-50 dark:hover:bg-zinc-800 dark:hover:text-zinc-300">
              <IconRefresh size={13} stroke={2} className={loading ? "animate-spin" : ""} aria-hidden />
            </button>
          </div>
          {data ? (
            <div className="flex flex-col gap-3.5">
              <ProviderBlock u={data.claude} name="Claude" Icon={IconSparkles} t={t} />
              <div className="h-px bg-zinc-100 dark:bg-zinc-800" />
              <ProviderBlock u={data.codex} name="Codex" Icon={IconTerminal2} t={t} />
              {/* grok은 앱 재시작 전 옛 main이 반환 안 할 수 있음 — 없으면 블록 생략(undefined 접근 크래시 방어). */}
              {data.grok ? (
                <>
                  <div className="h-px bg-zinc-100 dark:bg-zinc-800" />
                  <ProviderBlock u={data.grok} name="Grok" Icon={IconBrandX} t={t} />
                </>
              ) : null}
            </div>
          ) : err ? (
            <div className="flex flex-col gap-1">
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t("usage.error")}</p>
              <p className="break-words text-[10px] text-zinc-400 dark:text-zinc-600">{err}</p>
            </div>
          ) : (
            <p className="text-[11px] text-zinc-400 dark:text-zinc-500">{t("usage.loading")}</p>
          )}
        </div>
      )}
    </div>
  );
}
