"use client";
// 레포 패널 봇 대화의 워커 줄(#1430 H12) — 이 레포 보드에서 이 봇이 맡은 카드(= 워커: 따로 된 worktree·브랜치 실행).
// 기본은 접힌 한 줄("워커 N · M 기다림"), 펼치면 행마다 점·제목·경과/상태. 관문이 있으면 [보기] → GatePanel(승인·반려·답·PR).
// 보이는 것: 안 끝난 것 전부 + 끝난 것 최근 3개. 결정은 앱 창 API(/api/crew/run, crossSite) 그대로.
import { useCallback, useEffect, useRef, useState } from "react";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import { useT, useToast } from "@mustard/core";
import type { CrewTask } from "@/lib/crew/crewTypes";
import { elapsed, isActiveRun, STATUS_DOT, useCrewRoles, useCrewRuns } from "./crewUi";
import { GatePanel } from "./TaskDialog";

const DONE_SHOWN = 3;

// 보드만 읽음(10초, 보일 때만). 워커가 있을 때만 아래 목록이 실행 상태를 읽음 — 워커 없는 봇 대화가 실행 기록을 계속 묻지 않게(리뷰).
export default function BotWorkers({ repo, botId }: { repo: string; botId: string }) {
  const [data, setData] = useState<{ repo: string; tasks: CrewTask[] } | null>(null); // 어느 레포 것인지 같이 — 레포가 바뀌면 옛 것은 안 그림(같은 봇이면 화면이 재사용됨, 리뷰)
  const seq = useRef(0);
  const pull = useCallback(() => {
    const n = ++seq.current;
    fetch(`/api/crew/board?root=${encodeURIComponent(repo)}`).then((r) => r.json()).then((j) => { if (n === seq.current && j?.ok) setData({ repo, tasks: j.board.tasks }); }).catch(() => {}); // 늦게 온 옛 응답은 버림(리뷰)
  }, [repo]);
  useEffect(() => {
    pull();
    const id = setInterval(() => { if (document.visibilityState === "visible") pull(); }, 10_000);
    return () => clearInterval(id);
  }, [pull]);
  if (!data || data.repo !== repo) return null;
  const mine = data.tasks.filter((x) => x.role === botId || x.pipeline?.includes(botId)).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!mine.length) return null; // 워커가 없으면 줄도 없음(좁은 칸)
  return <WorkerList key={repo} repo={repo} mine={mine} pull={pull} setTasks={(tasks) => setData((d) => (d?.repo === repo ? { repo, tasks } : d))} />;
}

function WorkerList({ repo, mine, pull, setTasks }: { repo: string; mine: CrewTask[]; pull: () => void; setTasks: (t: CrewTask[]) => void }) {
  const t = useT();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [gateOf, setGateOf] = useState<string | null>(null);
  const [roles] = useCrewRoles();
  const [runs] = useCrewRuns(repo, pull); // 실행 상태가 바뀌면 보드도 다시(엔진이 카드를 옮김)
  const live = mine.filter((x) => x.status !== "done"), done = mine.filter((x) => x.status === "done").slice(0, DONE_SHOWN);
  const waiting = live.filter((x) => x.gate).length;
  const runPost = async (body: Record<string, unknown>) => {
    const j = await (await fetch("/api/crew/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ root: repo, ...body }) })).json();
    if (!j?.ok) throw new Error(j?.error);
    return j;
  };
  const fail = (e: unknown) => toast(`${t("crew.runFailed")}: ${String((e as Error)?.message ?? e)}`, "error");
  const row = (x: CrewTask) => {
    const run = runs.get(x.id), active = isActiveRun(run);
    return (
      <div key={x.id} className="flex flex-col gap-1">
        <div className="flex min-w-0 items-center gap-1.5 px-2 py-0.5 text-[12px]">
          <span className={`size-1.5 shrink-0 rounded-full ${STATUS_DOT[x.status]} ${active ? "animate-pulse" : ""}`} aria-hidden />
          <span className="min-w-0 flex-1 truncate text-zinc-700 dark:text-zinc-200" title={x.title}>{x.title}</span>
          {x.gate ? (
            <button type="button" onClick={() => setGateOf(gateOf === x.id ? null : x.id)} aria-expanded={gateOf === x.id}
              className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-amber-700 transition hover:bg-amber-500/10 dark:text-amber-300">
              {t(`crew.gate.${x.gate.kind}`)}
            </button>
          ) : <span className="shrink-0 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">{active && run ? elapsed(run.startedAt) : t(`crew.col.${x.status}`)}</span>}
        </div>
        {gateOf === x.id && x.gate && (
          <GatePanel task={x} roles={roles} branch={run?.branch} className="mx-2 mb-1"
            onGate={(decision, text) => void runPost({ taskId: x.id, action: "gate", decision, text }).then((j) => { if (j.board) setTasks(j.board.tasks); setGateOf(null); }, fail)}
            onPr={() => runPost({ taskId: x.id, action: "pr" }).then((j) => { if (j.board) setTasks(j.board.tasks); }, fail)} />
        )}
      </div>
    );
  };
  return (
    <div className="shrink-0 border-b border-zinc-200 py-1 dark:border-zinc-800">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-1 px-2 py-0.5 text-left text-[11.5px] text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200">
        {open ? <IconChevronDown size={13} stroke={2} aria-hidden /> : <IconChevronRight size={13} stroke={2} aria-hidden />}
        <span className="min-w-0 truncate">{t("bots.workers.summary", { n: live.length })}{waiting ? ` · ${t("bots.workers.waiting", { n: waiting })}` : ""}</span>
      </button>
      {open && <div className="nunopi-scroll flex max-h-64 flex-col gap-0.5 overflow-y-auto pt-0.5">{live.map(row)}{done.length > 0 && <>{done.map(row)}</>}</div>}
    </div>
  );
}
