"use client";
// 봇 홈 오른쪽 칸 [자동화](#1406 H6) — 봇이 도구(bot_automation_*)로 만든 자동화 목록 → 열면 상세(언제·다음·할 일 글·최근 실행).
// 주인은 여기서 지금 실행·멈춤/다시 켜기·삭제, 실행 기록의 [대화]로 그 실행 대화를 가운데에 엶. 만들기는 봇에게 말로(폼 없음).
// 보이는 동안 몇 초마다 다시 읽음(실행 상태가 바뀜). 좁은 폭(w-72) 기준.
import { useCallback, useEffect, useRef, useState } from "react";
import { IconChevronLeft, IconMessage, IconPlayerPause, IconPlayerPlay, IconTrash } from "@tabler/icons-react";
import { useConfirm, useT, useToast } from "@mustard/core";
import { fmtDateTime } from "@/lib/relTime";
import type { Automation, AutomationRun, When } from "@/lib/crew/crewBotAutomations";

type Row = Automation & { nextAt: number | null };
const POLL_MS = 4_000;
const when = (at: number) => fmtDateTime(new Date(at).toISOString());
type T = ReturnType<typeof useT>;

// 언제 요약 — "평일 09:00, 14:00" / "3시간마다 · 08:00–20:00" / "12월 2일 오전 9:00"
function whenText(t: T, w: When): string {
  if (w.kind === "once") return w.at ? when(w.at) : t("bots.auto.badWhen"); // at 0 = 손으로 고친 파일의 틀린 언제(멈춤)
  if (w.kind === "event") { // #1408 "GitHub o/r · 새 이슈 · "@mustard" 포함" / "Linear · 나에게 배정"
    const what = w.source === "github" && w.event === "labeled" ? t("bots.auto.ev.labeled", { label: w.label ?? "" }) : t(`bots.auto.ev.${w.event}`);
    const src = w.source === "github" ? `GitHub ${w.repo}` : w.source === "linear" ? "Linear" : "Jira";
    return [w.once ? t("bots.auto.ev.wait") : "", src, what, w.source === "github" && w.branch ? w.branch : "", w.contains ? t("bots.auto.ev.contains", { text: w.contains }) : ""].filter(Boolean).join(" · ");
  }
  if (w.kind === "hook") return t("bots.auto.hook"); // #1438 로컬 웹훅
  const names = t("bots.auto.dayNames").split(",");
  const d = w.days.join("");
  const days = d === "0123456" ? "" : d === "12345" ? t("bots.auto.weekdays") : d === "06" ? t("bots.auto.weekends") : w.days.map((x) => names[x]).join("·");
  const body = w.kind === "daily" ? w.times.join(", ") : t("bots.auto.everyHours", { n: w.hours }) + (w.start === "00:00" && w.end === "23:59" ? "" : ` · ${w.start}–${w.end}`);
  return [w.kind === "daily" && !days ? t("bots.auto.daily") : days, body].filter(Boolean).join(" ");
}
// 실행 상태 한 줄 — 건너뜀 이유는 아는 것만 말로
function runText(t: T, r: AutomationRun): string {
  if (r.status === "skipped") {
    const m = /^missed:(\d+)$/.exec(r.reason ?? "");
    return m ? t("bots.auto.run.missed", { n: m[1] }) : r.reason === "still-running" ? t("bots.auto.run.overlap") : t("bots.auto.run.skipped");
  }
  if (r.status === "failed") return t("bots.auto.failedNote", { why: r.reason ?? "" });
  if (r.status === "done") return r.result ?? "";
  return t(`bots.auto.run.${r.status}`);
}
const RUN_DOT: Record<AutomationRun["status"], string> = {
  running: "bg-mustard-500 animate-pulse",
  done: "bg-emerald-500",
  quiet: "border border-zinc-400 dark:border-zinc-500",
  skipped: "bg-zinc-300 dark:bg-zinc-600",
  failed: "bg-rose-500",
};
const RunDot = ({ s }: { s: AutomationRun["status"] }) => <span className={`mt-[5px] h-2 w-2 shrink-0 rounded-full ${RUN_DOT[s]}`} aria-hidden />;
const running = (a: Automation) => a.runs.some((r) => r.status === "running");
// 목록 둘째 줄 — 실행 중 / 다음 시각 / 멈춘 이유
function stateText(t: T, a: Row): string {
  if (running(a)) return t("bots.auto.run.running");
  if (a.enabled && a.when.kind === "event") return a.error ? t("bots.auto.ev.error", { why: a.error }) : a.when.once && a.when.until ? t("bots.auto.ev.until", { at: when(a.when.until) }) : t("bots.auto.ev.waiting");
  if (a.enabled) return a.nextAt ? t("bots.auto.next", { at: when(a.nextAt) }) : "";
  return t(`bots.auto.paused.${a.paused ?? "manual"}`);
}

export default function BotAutomations({ botId, active, onOpenChat }: { botId: string; active: boolean; onOpenChat: (chatId: string) => void }) {
  const t = useT();
  const toast = useToast();
  const [items, setItems] = useState<Row[] | null>(null); // null = 아직 못 읽음
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<string | null>(null); // 연 자동화 id
  const seq = useRef(0);
  const reload = useCallback(() => {
    const my = ++seq.current;
    fetch(`/api/crew/bots/automations?bot=${encodeURIComponent(botId)}`).then((r) => r.json()).then((j) => {
      if (my !== seq.current) return; // 늦게 온 옛 응답은 버림
      if (!j?.ok) throw new Error(j?.error);
      setItems(j.automations); setError(false);
    }).catch(() => { if (my === seq.current) setError(true); });
  }, [botId]);
  useEffect(() => {
    if (!active) return;
    reload();
    const id = setInterval(() => { if (document.visibilityState === "visible") reload(); }, POLL_MS);
    return () => clearInterval(id);
  }, [active, reload]);

  // 실패 문구는 서버 이유를 붙여 보여 줌(이미 실행 중 등)
  const post = async (body: Record<string, unknown>): Promise<boolean> => {
    try {
      const j = await fetch("/api/crew/bots/automations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ bot: botId, ...body }), signal: AbortSignal.timeout(20_000) }).then((r) => r.json());
      if (!j?.ok) throw new Error(j?.error);
      reload();
      return true;
    } catch (e) { toast(t("bots.auto.actionFailed", { why: String((e as Error)?.message ?? "") }), "error"); reload(); return false; }
  };

  const a = open ? items?.find((x) => x.id === open) : undefined;
  if (a) return <AutomationDetail botId={botId} a={a} onBack={() => setOpen(null)} post={post} onOpenChat={onOpenChat} />;
  if (!items) return error ? <p className="px-4 py-5 text-[12.5px] text-zinc-400 dark:text-zinc-500">{t("bots.auto.loadFailed")}</p> : null;
  if (!items.length) return <p className="px-4 py-5 text-[12.5px] leading-relaxed text-zinc-400 dark:text-zinc-500">{t("bots.auto.empty")}</p>;
  // 켜진 것 먼저(다음 시각 순), 멈춘 것은 아래 이름 순·흐리게
  const sorted = [...items].sort((x, y) => Number(!x.enabled) - Number(!y.enabled) || (x.enabled ? (x.nextAt ?? Infinity) - (y.nextAt ?? Infinity) : x.name.localeCompare(y.name)));
  return (
    <ul className="nunopi-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-2">
      {sorted.map((x) => (
        <li key={x.id}>
          <button type="button" onClick={() => setOpen(x.id)}
            className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800 ${x.enabled || running(x) ? "" : "opacity-55"}`}>
            <span className={`mt-[5px] h-2 w-2 shrink-0 rounded-full ${running(x) ? RUN_DOT.running : x.enabled ? "bg-mustard-500" : x.paused === "failing" ? "bg-rose-500" : "border border-zinc-400 dark:border-zinc-500"}`} aria-hidden />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-zinc-800 dark:text-zinc-100" title={x.name}>{x.name}</span>
                <span className="max-w-[45%] shrink-0 truncate text-[11px] text-zinc-400 dark:text-zinc-500">{whenText(t, x.when)}</span>
              </span>
              <span className={`truncate text-[11px] ${x.paused === "failing" ? "text-rose-600 dark:text-rose-400" : "text-zinc-400 dark:text-zinc-500"}`}>{stateText(t, x)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function AutomationDetail({ a, botId, onBack, post, onOpenChat }: { a: Row; botId: string; onBack: () => void; post: (b: Record<string, unknown>) => Promise<boolean>; onOpenChat: (chatId: string) => void }) {
  const t = useT();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false); // 다시 그리기 전에 두 번 눌러도 한 번만(H5 리뷰 교훈)
  const act = async (body: Record<string, unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    await post({ id: a.id, ...body });
    lock.current = false; setBusy(false);
  };
  const remove = async () => {
    if (!(await confirm({ title: a.name, message: t("bots.auto.deleteConfirm"), confirmText: t("bots.delete"), tone: "danger" }))) return;
    if (await post({ op: "remove", id: a.id })) onBack();
  };
  const isRunning = running(a);
  const btn = "inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 px-2 text-[11.5px] text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800";
  const runs = [...a.runs].reverse();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-2 border-b border-zinc-200 px-3 py-3 dark:border-zinc-800">
        <button type="button" onClick={onBack}
          className="inline-flex items-center gap-0.5 self-start rounded-md py-0.5 pr-1.5 text-[11.5px] text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200">
          <IconChevronLeft size={14} stroke={2} aria-hidden /> {t("bots.tab.auto")}
        </button>
        <div className="text-[13.5px] font-semibold leading-snug text-zinc-900 [overflow-wrap:anywhere] dark:text-zinc-50">{a.name}</div>
        <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400">{whenText(t, a.when)}{stateText(t, a) && ` · ${stateText(t, a)}`}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={btn} disabled={busy || isRunning} onClick={() => void act({ op: "run" })}>
            <IconPlayerPlay size={13} stroke={2} aria-hidden /> {t("bots.auto.runNow")}
          </button>
          {a.paused !== "ended" && (
            <button type="button" className={btn} disabled={busy} onClick={() => void act({ op: "set", enabled: !a.enabled })}>
              {a.enabled ? <IconPlayerPause size={13} stroke={2} aria-hidden /> : <IconPlayerPlay size={13} stroke={2} aria-hidden />} {t(a.enabled ? "bots.auto.pause" : "bots.auto.resume")}
            </button>
          )}
          <button type="button" className={`${btn} ml-auto px-1.5`} disabled={busy} onClick={() => void remove()} title={t("bots.delete")} aria-label={t("bots.delete")}>
            <IconTrash size={13} stroke={2} aria-hidden />
          </button>
        </div>
      </div>
      <div className="nunopi-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
        {a.when.kind === "hook" && <HookInfo botId={botId} id={a.id} hookKey={a.when.key} />}
        <section className="flex flex-col gap-1">
          <h3 className="text-[11px] font-medium text-zinc-400 dark:text-zinc-500">{t("bots.auto.prompt")}</h3>
          <p className="whitespace-pre-wrap text-[12px] leading-relaxed text-zinc-700 [overflow-wrap:anywhere] dark:text-zinc-200">{a.prompt}</p>
        </section>
        <section className="flex flex-col gap-1">
          <h3 className="text-[11px] font-medium text-zinc-400 dark:text-zinc-500">{t("bots.auto.recent")}</h3>
          {!runs.length && <p className="text-[12px] text-zinc-400 dark:text-zinc-500">{t("bots.auto.noRuns")}</p>}
          <ol className="flex flex-col gap-2">
            {runs.map((r) => (
              <li key={r.id} className="flex items-start gap-2">
                <RunDot s={r.status} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[11px] text-zinc-400 dark:text-zinc-500">{when(r.at)}{r.manual && ` · ${t("bots.auto.manual")}`}</span>
                  <span className={`line-clamp-3 whitespace-pre-wrap text-[12px] leading-snug [overflow-wrap:anywhere] ${r.status === "failed" ? "text-rose-600 dark:text-rose-400" : r.status === "done" ? "text-zinc-700 dark:text-zinc-200" : "text-zinc-500 dark:text-zinc-400"}`}>{runText(t, r)}</span>
                </div>
                {r.chatId && (
                  <button type="button" onClick={() => onOpenChat(r.chatId!)} title={t("bots.auto.openChat")} aria-label={t("bots.auto.openChat")}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200">
                    <IconMessage size={14} stroke={2} aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}

// #1438 웹훅 주소·key·curl 예시 — 같은 컴퓨터에서만(127.0.0.1). key는 기본 가림, [보기]·[복사].
function HookInfo({ botId, id, hookKey }: { botId: string; id: string; hookKey: string }) {
  const t = useT();
  const toast = useToast();
  const [show, setShow] = useState(false);
  const url = `${typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:59720"}/api/crew/bots/hook?bot=${encodeURIComponent(botId)}&id=${encodeURIComponent(id)}`;
  const curl = `curl -X POST '${url}' -H 'Authorization: Bearer ${hookKey}' -d 'build finished: OK'`;
  const copy = (v: string) => void navigator.clipboard.writeText(v).then(() => toast(t("bots.auto.hookCopied"), "success"), () => toast(t("bots.auto.hookCopyFailed"), "error"));
  const btn = "shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-mustard-700 transition hover:bg-mustard-500/10 dark:text-mustard-300";
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-[11px] font-medium text-zinc-400 dark:text-zinc-500">{t("bots.auto.hookTitle")}</h3>
      <p className="text-[11.5px] leading-snug text-zinc-500 dark:text-zinc-400">{t("bots.auto.hookHelp")}</p>
      <div className="flex min-w-0 items-center gap-1"><code className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-700 dark:text-zinc-200" title={url}>{url}</code><button type="button" className={btn} onClick={() => copy(url)}>{t("bots.auto.hookCopy")}</button></div>
      <div className="flex min-w-0 items-center gap-1"><code className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-700 dark:text-zinc-200">{show ? hookKey : "•".repeat(12)}</code>
        <button type="button" className={btn} onClick={() => setShow((v) => !v)}>{t(show ? "bots.auto.hookHide" : "bots.auto.hookShow")}</button>
        <button type="button" className={btn} onClick={() => copy(hookKey)}>{t("bots.auto.hookCopy")}</button></div>
      <button type="button" className={`${btn} self-start`} onClick={() => copy(curl)}>{t("bots.auto.hookCopyCurl")}</button>
    </section>
  );
}
