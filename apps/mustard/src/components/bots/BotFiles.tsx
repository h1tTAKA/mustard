"use client";
// 봇 홈 오른쪽 칸 [파일](#1418 H7) — 봇 폴더 목록(깊이 3) → 누르면 칸 안에서 읽기(마크다운은 그려서, 그 밖은 글자 그대로).
// 읽기만 — 고치기는 [Finder에서 열기]로 편집기에서(봇이 쓰는 파일을 앱이 같이 고치면 엉킴). 비밀처럼 보이는 줄은 서버가 가려서 줌.
import { useCallback, useEffect, useRef, useState } from "react";
import { IconChevronLeft, IconFile, IconFolder, IconFolderOpen } from "@tabler/icons-react";
import { Markdown, useT, useToast } from "@mustard/core";
import { fmtDateTime } from "@/lib/relTime";

type Entry = { path: string; dir: boolean; size: number; mtime: number };
type Opened = { path: string; text?: string; tooBig?: boolean; binary?: boolean; size: number; mtime?: number };
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10_240 ? 1 : 0)} KB`);

export default function BotFiles({ botId, home, active }: { botId: string; home: string; active: boolean }) {
  const t = useT();
  const toast = useToast();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<Opened | null>(null);
  const seq = useRef(0), viewSeq = useRef(0); // 목록·읽기 따로(목록을 다시 읽어도 연 파일 응답을 버리지 않게, 리뷰)
  const load = useCallback(() => {
    const n = ++seq.current;
    fetch(`/api/crew/bots/files?bot=${encodeURIComponent(botId)}`).then((r) => r.json()).then((j) => {
      if (n !== seq.current) return;
      if (!j?.ok) throw new Error(j?.error);
      setEntries(j.entries); setMore(!!j.more); setError(false);
    }).catch(() => { if (n === seq.current) setError(true); });
  }, [botId]);
  useEffect(() => { if (active) load(); }, [active, load]);
  const view = (path: string) => {
    const n = ++viewSeq.current;
    fetch(`/api/crew/bots/files?bot=${encodeURIComponent(botId)}&path=${encodeURIComponent(path)}`).then((r) => r.json()).then((j) => {
      if (n !== viewSeq.current) return;
      if (!j?.ok) throw new Error(j?.error);
      setOpen(j);
    }).catch(() => { if (n === viewSeq.current) toast(t("bots.files.readFailed"), "error"); });
  };
  const canOpen = typeof window !== "undefined" && !!window.nunopiDesktop?.openIn;
  const reveal = (path?: string) => void window.nunopiDesktop?.openIn?.("finder", path ? `${home}/${path}` : home).then((r) => { if (!r?.ok) toast(t("openIn.failed", { app: "Finder" }), "error"); }, () => toast(t("openIn.failed", { app: "Finder" }), "error"));
  const btn = "rounded-md px-2 py-0.5 text-[11.5px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";

  if (open) return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-zinc-200 px-2 py-1.5 dark:border-zinc-800">
        <button type="button" onClick={() => { setOpen(null); load(); }} className="inline-flex shrink-0 items-center gap-0.5 rounded-md py-0.5 pr-1.5 text-[11.5px] text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200">
          <IconChevronLeft size={14} stroke={2} aria-hidden /> {t("bots.files.back")}
        </button>
        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-zinc-600 dark:text-zinc-300" title={open.path}>{open.path}</span>
        {canOpen && <button type="button" onClick={() => reveal(open.path)} className={btn}>{t("bots.files.reveal")}</button>}
      </div>
      <div className="nunopi-scroll min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {open.tooBig || open.binary ? <p className="text-[12.5px] text-zinc-400 dark:text-zinc-500">{t(open.binary ? "bots.files.binary" : "bots.files.tooBig", { size: kb(open.size) })}</p>
          : /\.md$/i.test(open.path) ? <div className="text-[12.5px] leading-relaxed text-zinc-700 [overflow-wrap:anywhere] dark:text-zinc-200"><Markdown>{open.text ?? ""}</Markdown></div>
          : <pre className="whitespace-pre-wrap break-all font-mono text-[11.5px] leading-relaxed text-zinc-700 dark:text-zinc-200">{open.text}</pre>}
      </div>
    </div>
  );
  if (!entries) return error ? <p className="px-4 py-5 text-[12.5px] text-zinc-400 dark:text-zinc-500">{t("bots.files.loadFailed")}</p> : null;
  return (
    <div className="nunopi-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-2">
      {canOpen && <button type="button" onClick={() => reveal()} className={`${btn} mb-1 inline-flex items-center gap-1 self-start`}><IconFolderOpen size={13} stroke={2} aria-hidden /> {t("bots.files.revealFolder")}</button>}
      {!entries.length && <p className="px-2 text-[12.5px] text-zinc-400 dark:text-zinc-500">{t("bots.files.empty")}</p>}
      {entries.map((e) => {
        const depth = e.path.split("/").length - 1, name = e.path.split("/").at(-1);
        const row = <><span className="shrink-0 text-zinc-400" style={{ marginLeft: depth * 12 }}>{e.dir ? <IconFolder size={14} stroke={1.8} aria-hidden /> : <IconFile size={14} stroke={1.8} aria-hidden />}</span>
          <span className="min-w-0 flex-1 truncate">{name}</span>
          {!e.dir && <span className="shrink-0 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500" title={fmtDateTime(new Date(e.mtime).toISOString())}>{kb(e.size)}</span>}</>;
        return e.dir
          ? <div key={e.path} className="flex items-center gap-1.5 px-2 py-1 text-[12.5px] text-zinc-500 dark:text-zinc-400">{row}</div>
          : <button key={e.path} type="button" onClick={() => view(e.path)} className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[12.5px] text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800">{row}</button>;
      })}
      {more && <p className="px-2 pt-1 text-[11.5px] text-zinc-400 dark:text-zinc-500">{t("bots.files.more")}</p>}
    </div>
  );
}
