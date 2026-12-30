"use client";
// 준비 확인(#1503) — AI 도구·GitHub의 설치·로그인 상태와 [설치]·[로그인]. 버튼은 아래 터미널에서 그 명령을 실행(무엇이 도는지 보이게).
// 다시 확인: 처음 / 창으로 돌아올 때 / 명령이 끝나 셸로 돌아왔을 때 / 버튼. 확인은 로그인 셸을 띄워 느리므로 겹치지 않게 하나씩.
import { useCallback, useEffect, useRef, useState } from "react";
import { IconAlertTriangle, IconBrandGithub, IconCircleCheckFilled, IconCircleDashed, IconLoader2, IconRefresh, IconX } from "@tabler/icons-react";
import { useT } from "@mustard/core";
import { AgentLogo, type AgentId } from "@/components/workspace/AgentLogo";
import Terminal from "@/components/workspace/Terminal";
import { agentRow, githubRow, sawDone, withDone, type ReadyRow } from "@/lib/readiness";

const SHOWN = ["claude", "codex"]; // 봇·채팅이 바로 쓰는 둘. 나머지 AI는 설정 > 에이전트
const newId = () => `setup:${crypto.randomUUID()}`; // 열 때마다 새 터미널

export default function ReadyCheck({ onInstalled, onRunning }: { onInstalled?: () => void; onRunning?: (on: boolean) => void }) {
  const t = useT();
  const nd = window.nunopiDesktop;
  const [agents, setAgents] = useState<ReadyRow[] | null>(null);
  const [gh, setGh] = useState<ReadyRow | null>(null);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [cwd, setCwd] = useState("");
  const [run, setRun] = useState<{ id: string; row: ReadyRow } | null>(null);
  const [live, setLive] = useState(false); // 명령이 도는 중(이때 닫으면 설치가 중간에 끊김)
  const [runErr, setRunErr] = useState(false);
  const gen = useRef(0), busy = useRef(false), again = useRef(false), lastFocus = useRef(0), before = useRef<ReadyRow[] | null>(null);
  const cb = useRef({ onInstalled, onRunning });
  useEffect(() => { cb.current = { onInstalled, onRunning }; });
  useEffect(() => { cb.current.onRunning?.(live); }, [live]);

  const check = useCallback(async (force: boolean) => {
    if (!nd) return;
    if (busy.current) { again.current ||= force; return; } // 도는 중이면 끝난 뒤 한 번만 더
    const my = gen.current; // 화면이 내려갔다 다시 뜨면 옛 확인의 결과는 버림
    busy.current = true; setChecking(true);
    let f = force;
    do {
      f ||= again.current; again.current = false;
      const home = await nd.repoGet?.home().catch(() => "") ?? "";
      // AI 먼저 — 설치 직후 로그인 셸 PATH를 새로 받아야 gh도 찾음
      const r = await (nd.detectAgents?.(f) ?? Promise.reject(new Error("no api"))).catch(() => null);
      const g = await (nd.github?.auth(home || "/") ?? Promise.reject(new Error("no api"))).catch(() => null);
      if (my !== gen.current) return;
      if (home) setCwd(`${home}/.nunopi`); // 한 번 못 읽었다고 비우지 않음 — 비우면 도는 터미널이 꺼짐
      if (r?.ok) {
        const rows = SHOWN.flatMap((id) => { const a = r.list.find((x) => x.id === id); return a ? [agentRow(a)] : []; });
        // 없던(깨졌던) AI가 새로 생김 → 앱을 다시 시작해야 봇·채팅도 그 경로를 씀
        if (before.current?.some((b) => (b.state === "missing" || b.state === "broken") && rows.some((x) => x.id === b.id && !["missing", "broken"].includes(x.state)))) cb.current.onInstalled?.();
        before.current = rows; setAgents(rows);
      }
      setFailed(!r?.ok);
      setGh(githubRow(g?.state ?? "error"));
    } while (again.current);
    busy.current = false; setChecking(false);
  }, [nd]);
  const running = useRef(false);
  useEffect(() => { running.current = !!run; }, [run]);
  useEffect(() => {
    busy.current = false; again.current = false;
    void check(false); // eslint-disable-line react-hooks/set-state-in-effect -- 처음 한 번 확인
    // 창으로 돌아옴 — 로그인 창(브라우저)에서 왔을 수 있을 때만 새로, 아니면 1분 기억한 결과로
    const on = () => { if (Date.now() - lastFocus.current < 3_000) return; lastFocus.current = Date.now(); void check(running.current); };
    window.addEventListener("focus", on);
    return () => { gen.current++; window.removeEventListener("focus", on); }; // eslint-disable-line react-hooks/exhaustive-deps -- 번호표(화면 요소 아님)
  }, [check]);

  // 실행 — 셸이 준비되면 명령을 한 번 넣고, 끝났다는 글이 찍히거나 처음 셸로 돌아오면(⌃C) 다시 확인. 닫으면 그 터미널을 끔.
  useEffect(() => {
    if (!run || !cwd || !nd?.terminal.shellInput) return;
    const term = nd.terminal, { id, row } = run;
    let stop = false, sent = false, ended = false, shell = "", idle = 0, wasBusy = false, tries = 0, tail = "", cut = false, timer: ReturnType<typeof setTimeout>;
    const end = () => { if (ended || stop) return; ended = true; setLive(false); void check(true); };
    const off = term.onData((p) => { if (p.id !== id || !sent || ended) return; tail = (tail + p.data).slice(-400); if (tail.includes("^C")) cut = true; if (cut) idle = 0; /* 아직 뭔가 찍히면 도는 중 */ if (sawDone(tail)) end(); });
    const offExit = term.onExit((p) => { if (p.id === id) { sent = true; end(); } }); // 셸이 닫힘(exit) — 끝 표시가 안 찍힘
    const proc = async () => (await term.list({ setup: true }).catch(() => []))?.find((x) => x.id === id)?.process?.trim();
    const tick = async () => {
      if (stop || ended) return;
      if (!sent) {
        shell = await proc() ?? "";
        if (stop || ended) return;
        sent = !!shell; // 답을 기다리는 사이 찍힌 글도 놓치지 않게 먼저
        const r = shell ? await term.shellInput!({ id, cwd, data: `${withDone(row.cmd!)}\r` }).catch(() => null) : null; // 셸 이름을 모르면 돌아온 것도 못 알아봄 → 다음에 다시
        if (ended) return;
        if (!r?.ok) { sent = false; if (++tries > 30) { if (!stop) { setRunErr(true); setLive(false); } return; } }
      } else {
        const p = await proc();
        if (p !== undefined && p !== shell) { wasBusy = true; idle = 0; }
        else if (p && (cut || (wasBusy && !/^-?bash$/.test(p))) && ++idle >= (/^-?bash$/.test(p) ? 5 : 2)) end(); // bash는(그래서 더 오래 조용해야 끝으로 봄) 설치 스크립트의 bash와 구분이 안 돼 글이나 ⌃C(화면에 ^C가 찍힘)로만 판단 — ⌃C 뒤의 printf는 bash 3.2에선 찍히지만 4.0부터는 줄 전체가 끊김
      }
      if (!stop && !ended) timer = setTimeout(tick, sent ? 1500 : 500);
    };
    timer = setTimeout(tick, 600);
    return () => {
      stop = true; clearTimeout(timer); off(); offExit();
      term.kill({ id });
      for (const ms of [1_500, 5_000]) setTimeout(() => term.kill({ id }), ms); // 터미널이 막 만들어지던 중이면 위 끄기가 헛돎
    };
  }, [run, cwd, nd, check]);

  const rows = [...(agents ?? []), ...(gh ? [gh] : [])];
  const start = (row: ReadyRow) => { setRunErr(false); setLive(true); setRun({ id: newId(), row }); };
  const icon = (s: ReadyRow["state"]) => s === "ready" || s === "installed" ? <IconCircleCheckFilled size={16} className={s === "ready" ? "text-emerald-600 dark:text-emerald-400" : "text-zinc-400 dark:text-zinc-500"} aria-hidden />
    : s === "broken" || s === "signedOut" ? <IconAlertTriangle size={16} stroke={1.9} className="text-amber-600 dark:text-amber-400" aria-hidden /> : <IconCircleDashed size={16} stroke={1.9} className="text-zinc-400 dark:text-zinc-500" aria-hidden />;

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">{t("setup.ready")}</h2>
        <button type="button" onClick={() => void check(true)} disabled={checking} className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12px] text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-60 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100">
          {checking ? <IconLoader2 size={13} stroke={2} className="animate-spin" aria-hidden /> : <IconRefresh size={13} stroke={2} aria-hidden />}{t(checking ? "agents.checking" : "agents.refresh")}
        </button>
      </div>
      <ul aria-live="polite" className="divide-y divide-zinc-200/80 overflow-hidden rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
        {!rows.length && !failed && <li className="px-3.5 py-3 text-[12.5px] text-zinc-500 dark:text-zinc-400">{t("setup.looking")}</li>}
        {failed && !agents && <li className="px-3.5 py-3 text-[12.5px] text-amber-700 dark:text-amber-400">{t("setup.failed")}</li>}
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 px-3.5 py-2.5">
            <span className="flex size-5 shrink-0 items-center justify-center">{r.id === "github" ? <IconBrandGithub size={18} stroke={1.8} aria-hidden /> : <AgentLogo agent={r.id as AgentId} size={17} />}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-zinc-800 dark:text-zinc-100">{r.label}</span>
              <span className="block truncate text-[11.5px] text-zinc-500 dark:text-zinc-400" title={r.detail}>{r.state === "broken" && r.detail ? r.detail : t(`setup.why.${r.id === "github" ? "github" : "agent"}`)}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-zinc-600 dark:text-zinc-300">{icon(r.state)}{t(`setup.state.${r.state}`)}</span>
            {r.action && r.cmd && nd?.terminal.shellInput && cwd && (
              <button type="button" onClick={() => start(r)} disabled={live} title={live ? t("setup.busy") : undefined} className="h-7 shrink-0 rounded-lg bg-mustard-500 px-3 text-[12px] font-semibold text-brown-900 transition hover:bg-mustard-400 disabled:opacity-40">{t(`setup.${r.state === "broken" ? "reinstall" : r.action}`)}</button>
            )}
          </li>
        ))}
      </ul>
      {run && cwd && (
        <div className="mt-2 overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center gap-2 border-b border-zinc-200 bg-zinc-50 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-900">
            <span className="shrink-0 text-[12px] font-medium text-zinc-700 dark:text-zinc-200">{run.row.label}</span>
            <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400" title={run.row.cmd}>{run.row.cmd}</code>
            <button type="button" onClick={() => { setLive(false); setRun(null); void check(true); }} aria-label={t(live ? "setup.stopTerm" : "setup.closeTerm")} title={t(live ? "setup.stopTerm" : "setup.closeTerm")} className="rounded p-1 text-zinc-400 transition hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"><IconX size={14} stroke={2} aria-hidden /></button>
          </div>
          {runErr && <p role="alert" className="px-3 py-2 text-[12px] text-amber-700 dark:text-amber-400">{t("setup.runFailed")}</p>}
          <div className="h-56"><Terminal key={run.id} id={run.id} cwd={cwd} /></div>
        </div>
      )}
      <p className="mt-2 text-[11.5px] text-zinc-500 dark:text-zinc-400">{t("setup.moreAgents")}</p>
    </div>
  );
}
