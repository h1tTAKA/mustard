"use client";
// 봇 기본 레포 고르기(#1505) — 최근 레포 + 폴더 고르기 + 없음. 위치만 알려 주는 것이라 도움말에 권한은 그대로라고 적음.
import { useState } from "react";
import { IconChevronDown, IconFolder } from "@tabler/icons-react";
import { useT } from "@mustard/core";
import { readRecent } from "@/lib/recentRepos";

const PICK = "\0pick";
export default function RepoPick({ value, onChange, gone, className }: { value: string; onChange: (p: string) => void; gone?: boolean; className: string }) {
  const t = useT();
  const [recent] = useState(() => readRecent().map((r) => r.path));
  const list = value && !recent.includes(value) ? [value, ...recent] : recent;
  const names = list.map((p) => p.split("/").pop() || p);
  const pick = async () => { const r = await window.nunopiDesktop?.pickRepoFolder?.().catch(() => null); if (r && !r.canceled && r.path) onChange(r.path); };
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-300">{t("bots.repo.label")} <span className="font-normal text-zinc-400 dark:text-zinc-500">· {t("bots.repo.hint")}</span></span>
      <span className="relative block">
        <IconFolder size={15} stroke={1.8} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" aria-hidden />
        <select value={value} title={value || undefined} onChange={(e) => { if (e.target.value === PICK) void pick(); else onChange(e.target.value); }} className={`${className} h-9 cursor-pointer appearance-none truncate pl-9 pr-8`}>
          <option value="">{t("bots.repo.none")}</option>
          {list.map((p, i) => <option key={p} value={p}>{names.filter((n) => n === names[i]).length > 1 ? `${names[i]} — ${p}` : names[i]}</option>)}
          {window.nunopiDesktop?.pickRepoFolder && <option value={PICK}>{t("bots.repo.pick")}</option>}
        </select>
        <IconChevronDown size={14} stroke={2} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400" aria-hidden />
      </span>
      {gone && <span className="mt-1 block text-[11.5px] text-amber-700 dark:text-amber-400">{t("home.gone")}</span>}
    </label>
  );
}
