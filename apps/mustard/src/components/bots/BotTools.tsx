"use client";
// 정보 탭 "연결"의 도구 고르기(#1440 H17) — 이 봇이 쓸 MCP 서버: 모두 / 고른 것만. Mustard 자체 도구는 늘 됨.
// 목록 밖 서버 도구는 앱이 묻지 않고 거절(Claude 봇). 서버 이름은 Claude·Codex 설정에서 이름만.
import { useEffect, useState } from "react";
import { useT, useToast } from "@mustard/core";

export default function BotTools({ botId, claude }: { botId: string; claude: boolean }) {
  const t = useT();
  const toast = useToast();
  const [d, setD] = useState<{ mcp: "all" | string[]; installed: string[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false); // 저장 중엔 잠금 — 응답 순서가 엇갈려 화면과 파일이 달라지지 않게(리뷰)
  useEffect(() => {
    let alive = true;
    fetch(`/api/crew/bots/tools?bot=${encodeURIComponent(botId)}`).then((r) => r.json()).then((j) => { if (alive && j?.ok) setD({ mcp: j.mcp, installed: j.installed }); }).catch(() => {});
    return () => { alive = false; };
  }, [botId]);
  if (!d) return null;
  const save = (mcp: "all" | string[]) => {
    if (saving) return;
    const prev = d;
    setSaving(true); setD({ ...d, mcp });
    fetch("/api/crew/bots/tools", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bot: botId, mcp }) })
      .then((r) => r.json()).then((j) => { if (!j?.ok) throw new Error(); setD((x) => (x ? { ...x, mcp: j.mcp } : x)); })
      .catch(() => { setD(prev); toast(t("bots.tools.saveFailed"), "error"); })
      .finally(() => setSaving(false));
  };
  const picked = d.mcp === "all" ? null : new Set(d.mcp);
  const names = [...new Set([...d.installed, ...(picked ? [...picked] : [])])].sort(); // 설치에서 빠진 이름도 고른 것이면 보임
  const link = "rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-mustard-700 transition hover:bg-mustard-500/10 dark:text-mustard-300";
  return (
    <div className="ml-5 flex flex-col gap-1">
      <div className="flex min-w-0 items-center gap-1 text-[11.5px] text-zinc-500 dark:text-zinc-400">
        <span className="min-w-0 truncate">{picked ? t("bots.tools.only", { n: picked.size }) : t("bots.tools.all")}</span>
        <button type="button" className={link} onClick={() => setOpen((v) => !v)} aria-expanded={open}>{t(open ? "bots.tools.close" : "bots.tools.pick")}</button>
      </div>
      {open && (
        <div className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-2 dark:border-zinc-700">
          <label className="flex items-center gap-2 text-[12px] text-zinc-700 dark:text-zinc-200"><input type="radio" checked={!picked} disabled={saving} onChange={() => save("all")} />{t("bots.tools.allOpt")}</label>
          <label className="flex items-center gap-2 text-[12px] text-zinc-700 dark:text-zinc-200"><input type="radio" checked={!!picked} disabled={saving} onChange={() => save(d.installed)} />{t("bots.tools.onlyOpt")}</label>
          {picked && (names.length ? names.map((n) => (
            <label key={n} className="ml-5 flex min-w-0 items-center gap-2 text-[12px] text-zinc-700 dark:text-zinc-200">
              <input type="checkbox" checked={picked.has(n)} disabled={saving} onChange={() => save(picked.has(n) ? [...picked].filter((x) => x !== n) : [...picked, n])} />
              <span className="min-w-0 truncate font-mono text-[11.5px]">{n}</span>
            </label>
          )) : <p className="ml-5 text-[11.5px] text-zinc-400 dark:text-zinc-500">{t("bots.tools.none")}</p>)}
          <p className="text-[11px] leading-snug text-zinc-400 dark:text-zinc-500">{t(claude ? "bots.tools.hint" : "bots.tools.hintOther")}</p>
        </div>
      )}
    </div>
  );
}
