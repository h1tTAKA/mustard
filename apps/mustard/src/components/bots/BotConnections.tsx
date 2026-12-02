"use client";
// 정보 탭 "연결" 줄(#1418 H7) — GitHub(gh 로그인)·Linear·Jira(배정 목록)·도구(실행 AI 설정 그대로). 상태만 보이고, 연결은 원래 자리에서.
import { useEffect, useState } from "react";
import { IconBrandGithub, IconCircleCheck, IconCircleDashed, IconAlertTriangle, IconTool } from "@tabler/icons-react";
import { useT } from "@mustard/core";
import BotSlack from "./BotSlack";
import BotTools from "./BotTools";

type Conn = { github: { state: "ok" | "signedOut" | "missing" | "unknown"; account?: string }; linear: "receiving" | "idle"; jira: "receiving" | "idle" };

export default function BotConnections({ provider, botId }: { provider: string; botId?: string }) {
  const t = useT();
  const [c, setC] = useState<Conn | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/crew/bots/connections").then((r) => r.json()).then((j) => { if (alive && j?.ok) setC(j); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!c) return null;
  const line = (icon: React.ReactNode, name: string, text: string, tone: "ok" | "warn" | "dim") => (
    <div className="flex min-w-0 items-start gap-1.5">
      <span className={`mt-0.5 shrink-0 ${tone === "ok" ? "text-emerald-600 dark:text-emerald-400" : tone === "warn" ? "text-amber-500" : "text-zinc-400"}`}>{icon}</span>
      <span className="min-w-0 text-[12px] leading-snug"><span className="font-medium text-zinc-700 dark:text-zinc-200">{name}</span> <span className="text-zinc-500 dark:text-zinc-400">{text}</span></span>
    </div>
  );
  const gh = c.github;
  return (
    <div className="flex flex-col gap-1.5">
      {line(gh.state === "ok" ? <IconBrandGithub size={14} stroke={1.8} /> : <IconAlertTriangle size={14} stroke={1.8} />, "GitHub",
        gh.state === "ok" ? (gh.account ? t("bots.conn.ghAs", { account: gh.account }) : t("bots.conn.ghOk")) : t(`bots.conn.gh.${gh.state}`), gh.state === "ok" ? "ok" : "warn")}
      {(["linear", "jira"] as const).map((k) => <div key={k}>{line(c[k] === "receiving" ? <IconCircleCheck size={14} stroke={1.8} /> : <IconCircleDashed size={14} stroke={1.8} />, k === "linear" ? "Linear" : "Jira", t(`bots.conn.tracker.${c[k]}`), c[k] === "receiving" ? "ok" : "dim")}</div>)}
      {line(<IconTool size={14} stroke={1.8} />, t("bots.conn.tools"), t("bots.conn.toolsFrom", { agent: provider }), "dim")}
      {botId && <BotTools key={botId} botId={botId} claude={provider === "Claude Code" || provider === "claude-code"} />}
      <BotSlack />
    </div>
  );
}
