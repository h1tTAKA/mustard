"use client";
// 정보 탭 "스킬" 줄(#1428 H11) — 봇 폴더 skills/의 이름·설명. 만들기·고치기는 봇에게 말로("이건 스킬로 남겨 줘") 또는 [파일] 탭.
import { useT } from "@mustard/core";
import { Pending, useRead } from "./botRead";

export default function BotSkills({ botId }: { botId: string }) {
  const t = useT();
  const { data: s, error, reload } = useRead<{ skills: { name: string; description: string }[]; skipped: number }>(`/api/crew/bots/skills?bot=${encodeURIComponent(botId)}`, (j) => j);
  if (!s) return <Pending error={error} text={t("bots.readFailed")} onRetry={reload} rows={1} className="py-1" />;
  if (!s.skills.length && !s.skipped) return <p className="text-[12px] leading-snug text-zinc-400 dark:text-zinc-500">{t("bots.skills.empty")}</p>;
  return (
    <div className="flex flex-col gap-1">
      {s.skills.map((k) => (
        <p key={k.name} className="min-w-0 text-[12px] leading-snug [overflow-wrap:anywhere]"><span className="font-mono font-medium text-zinc-700 dark:text-zinc-200">{k.name}</span>{k.description && <span className="text-zinc-500 dark:text-zinc-400"> — {k.description}</span>}</p>
      ))}
      {s.skipped > 0 && <p className="text-[11.5px] text-amber-600 dark:text-amber-400">{t("bots.skills.skipped", { n: s.skipped })}</p>}
    </div>
  );
}
