"use client";
// 준비 확인(#1503) — AI 도구·GitHub의 설치·로그인 상태와 [설치]·[로그인]. 버튼은 아래 터미널에서 그 명령을 실행(무엇이 도는지 보이게).
// 다시 확인: 처음 / 창으로 돌아올 때 / 명령이 끝나 셸로 돌아왔을 때 / 버튼. 확인은 로그인 셸을 띄워 느리므로 겹치지 않게 하나씩.
import { useCallback, useEffect, useRef, useState } from "react";
import { IconAlertTriangle, IconBrandGithub, IconCircleCheckFilled, IconCircleDashed, IconLoader2, IconRefresh, IconX } from "@tabler/icons-react";
import { useT } from "@mustard/core";
import { AgentLogo, type AgentId } from "@/components/workspace/AgentLogo";
import Terminal from "@/components/workspace/Terminal";
import { agentRow, githubRow, type ReadyRow } from "@/lib/readiness";

const SHOWN = ["claude", "codex"]; // 봇·채팅이 바로 쓰는 둘. 나머지 AI는 설정 > 에이전트
const SHELL = /^-?(zsh|bash|fish|sh|dash|ksh|tcsh|csh|nu|xonsh|elvish)$/i;
const newId = () => `setup:${crypto.randomUUID()}`; // 열 때마다 새 터미널

export default function ReadyCheck({ onInstalled }: { onInstalled?: () => void }) {
  const t = useT();
  const nd = window.nunopiDesktop;
  const [agents, setAgents] = useState<ReadyRow[] | null>(null);
  const [gh, setGh] = useState<ReadyRow | null>(null);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [cwd, setCwd] = useState("");
  const [run, setRun] = useState<{ id: string; row: ReadyRow } | null>(null);
  const [runErr, setRunErr] = useState(false);
  const busy = useRef(false), again = useRef(false), alive = useRef(true), before = useRef<ReadyRow[] | null>(null), onIn = useRef(onInstalled);
  useEffect(() => { onIn.current = onInstalled; });

  const check = useCallback(async (force: boolean) => {
    if (!nd) return;
    if (busy.current) { again.current ||= force; return; } // 도는 중이면 끝난 뒤 한 번만 더
    busy.current = true; setChecking(true);
    do {
      const f = force || again.current; again.current = false;
      const home = await nd.repoGet?.home().catch(() => "") ?? "";
      const dir = home ? `${home}/.nunopi` : "";
      // AI 먼저 — 설치 직후 로그인 셸 PATH를 새로 받아야 gh도 찾음
      const r = await (nd.detectAgents?.(f) ?? Promise.reject(new Error("no api"))).catch(() => null);
      const g = await (nd.github?.auth(home || "/") ?? Promise.reject(new Error("no api"))).catch(() => null);
      if (!alive.current) return;
      setCwd(dir);
      if (r?.ok) {
        const rows = SHOWN.flatMap((id) => { const a = r.list.find((x) => x.id === id); return a ? [agentRow(a)] : []; });
        // 없던(깨졌던) AI가 새로 생김 → 앱을 다시 시작해야 봇·채팅도 그 경로를 씀
        if (before.current?.some((b) => (b.state === "missing" || b.state === "broken") && rows.some((x) => x.id === b.id && !["missing", "broken"].includes(x.state)))) onIn.current?.();
        before.current = rows; setAgents(rows);
      }
      setFailed(!r?.ok);
      setGh(githubRow(g?.state ?? "error"));
    } while (again.current);
    busy.current = false; setChecking(false);
  }, [nd]);
  useEffect(() => {
    alive.current = true; busy.current = false;
    void check(false);
    const on = () => void check(true);
    window.addEventListener("focus", on);
    return () => { alive.current = false; window.removeEventListener("focus", on); };
  }, [check]);

  // 실행 — 셸이 준비되면 명령을 넣고, 명령이 끝나 셸로 돌아오면 다시 확인. 닫으면 그 터미널을 끔.
  useEffect(() => {
    if (!run || !nd?.terminal.shellInput) return;
    const term = nd.terminal, { id, row } = run;
    let stop = false, sent = false, wasBusy = false, tries = 0, timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (stop) return;
      if (!sent) {
        const r = await term.shellInput!({ id, cwd, data: `${row.cmd}\r` }).catch(() => null);
        if (r?.ok) sent = true;
        else if (++tries > 30) { if (!stop) setRunErr(true); return; }
      } else {
        const p = (await term.list({ strict: true }).catch(() => null))?.find((x) => x.id === id)?.process;
        if (p !== undefined) { const shell = SHELL.test(p.trim()); if (shell && wasBusy) void check(true); wasBusy = !shell; }
      }
      if (!stop) timer = setTimeout(tick, sent ? 1500 : 500);
    };
    timer = setTimeout(tick, 600);
    return () => { stop = true; clearTimeout(timer); term.kill({ id }); };
  }, [run, cwd, nd, check]);

  const rows = [...(agents ?? []), ...(gh ? [gh] : [])];
  const start = (row: ReadyRow) => { setRunErr(false); setRun({ id: newId(), row }); };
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
              <button type="button" onClick={() => start(r)} disabled={run?.row.id === r.id} className="h-7 shrink-0 rounded-lg bg-mustard-500 px-3 text-[12px] font-semibold text-brown-900 transition hover:bg-mustard-400 disabled:opacity-40">{t(`setup.${r.state === "broken" ? "reinstall" : r.action}`)}</button>
            )}
          </li>
        ))}
      </ul>
      {run && cwd && (
        <div className="mt-2 overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center gap-2 border-b border-zinc-200 bg-zinc-50 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-900">
            <span className="shrink-0 text-[12px] font-medium text-zinc-700 dark:text-zinc-200">{run.row.label}</span>
            <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400" title={run.row.cmd}>{run.row.cmd}</code>
            <button type="button" onClick={() => { setRun(null); void check(true); }} aria-label={t("setup.closeTerm")} title={t("setup.closeTerm")} className="rounded p-1 text-zinc-400 transition hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"><IconX size={14} stroke={2} aria-hidden /></button>
          </div>
          {runErr && <p role="alert" className="px-3 py-2 text-[12px] text-amber-700 dark:text-amber-400">{t("setup.runFailed")}</p>}
          <div className="h-56"><Terminal key={run.id} id={run.id} cwd={cwd} /></div>
        </div>
      )}
      <p className="mt-2 text-[11.5px] text-zinc-500 dark:text-zinc-400">{t("setup.moreAgents")}</p>
    </div>
  );
}
