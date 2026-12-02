"use client";
// 정보 탭 "스킬" 줄(#1428 H11) — 봇 폴더 skills/의 이름·설명. 만들기·고치기는 봇에게 말로("이건 스킬로 남겨 줘") 또는 [파일] 탭.
import { useEffect, useState } from "react";
import { useT } from "@mustard/core";

export default function BotSkills({ botId }: { botId: string }) {
  const t = useT();
  const [s, setS] = useState<{ skills: { name: string; description: string }[]; skipped: number } | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/crew/bots/skills?bot=${encodeURIComponent(botId)}`).then((r) => r.json()).then((j) => { if (alive && j?.ok) setS(j); }).catch(() => {});
    return () => { alive = false; };
  }, [botId]);
  if (!s) return null;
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
