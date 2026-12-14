"use client";
// #1459 파일 이름·내용 검색 — 파일 트리 자리에 뜨는 검색 한 칸. 이름은 받은 목록에서 바로, 내용은 서버(git grep)에서.
// 줄 모양은 파일 트리와 같게(12px, 같은 hover·아이콘).
import { useEffect, useMemo, useRef, useState } from "react";
import { IconSearch, IconX, IconLoader2 } from "@tabler/icons-react";
import { useT } from "@mustard/core";
import { fileGlyph } from "@/lib/repo/fileIcon";
import { nameMatches, ignoreCase, type ContentHit } from "@/lib/repo/fileSearch";

const row = "flex w-full items-center gap-1 py-0.5 pr-1.5 text-left text-[12px] text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800";

// 찾은 글자만 굵게(대소문자 규칙은 검색과 같게)
function Mark({ text, q }: { text: string; q: string }) {
  const at = ignoreCase(q) ? text.toLowerCase().indexOf(q.toLowerCase()) : text.indexOf(q);
  if (at < 0 || !q) return <>{text}</>;
  return <>{text.slice(0, at)}<mark className="rounded-sm bg-mustard-400/30 text-inherit dark:bg-mustard-400/25">{text.slice(at, at + q.length)}</mark>{text.slice(at + q.length)}</>;
}

export default function FileSearch({ root, files, focus, onOpen, onClose }: { root: string; files: string[]; focus?: number; onOpen: (file: string, line?: number) => void; onClose: () => void }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ q: string; hits: ContentHit[]; capped?: boolean; notGit?: boolean; error?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, [focus]);
  const lower = useMemo(() => files.map((f) => f.toLowerCase()), [files]); // 소문자는 목록이 바뀔 때 한 번(글자마다 5만 개를 다시 바꾸지 않게, 리뷰)
  const names = useMemo(() => nameMatches(files, q, 50, lower), [files, q, lower]);
  // 내용 — 멈춘 뒤 250ms, 앞 요청은 취소(늦게 온 옛 결과가 덮지 않게)
  useEffect(() => {
    const s = q.trim();
    if (s.length < 2) { setRes(null); setLoading(false); return; } // eslint-disable-line react-hooks/set-state-in-effect -- 짧으면 내용 검색 안 함
    const ac = new AbortController();
    const tm = setTimeout(() => {
      setLoading(true);
      fetch("/api/repo/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: root, q: s }), signal: ac.signal })
        .then((r) => r.json())
        .then((j) => { setRes(j?.ok ? { q: s, hits: Array.isArray(j.hits) ? j.hits : [], capped: !!j.capped, notGit: !!j.notGit } : { q: s, hits: [], error: String(j?.error ?? "error") }); setLoading(false); })
        .catch((e) => { if ((e as Error)?.name !== "AbortError") { setRes({ q: s, hits: [], error: "error" }); setLoading(false); } });
    }, 250);
    return () => { clearTimeout(tm); ac.abort(); };
  }, [q, root]);
  const groups = useMemo(() => { // 파일별로 묶기(서버가 준 순서 유지)
    const m = new Map<string, ContentHit[]>();
    for (const h of res?.hits ?? []) { const a = m.get(h.file); if (a) a.push(h); else m.set(h.file, [h]); }
    return [...m];
  }, [res]);
  const head = "px-2 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-400 dark:text-zinc-500";

  return (
    <div className="flex h-full min-h-0 flex-col" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } }}> {/* 결과 줄에 포커스가 있어도 Esc(리뷰) */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-zinc-200 px-2 py-1 dark:border-zinc-800">
        <IconSearch size={13} stroke={2} className="shrink-0 text-zinc-400" aria-hidden />
        <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("workspace.searchPlaceholder")} aria-label={t("workspace.search")}
          onKeyDown={(e) => { if (e.key === "Enter" && names[0]) { e.preventDefault(); onOpen(names[0]); } }}
          className="min-w-0 flex-1 bg-transparent py-0.5 text-[12px] text-zinc-800 outline-none placeholder:text-zinc-400 dark:text-zinc-100" />
        {loading && <IconLoader2 size={12} stroke={2} className="shrink-0 animate-spin text-zinc-400" aria-hidden />}
        <button type="button" onClick={onClose} title={t("workspace.searchClose")} aria-label={t("workspace.searchClose")}
          className="shrink-0 rounded p-0.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"><IconX size={13} stroke={2} aria-hidden /></button>
      </div>
      <div className="nunopi-scroll min-h-0 flex-1 overflow-auto pb-1">
        {!q.trim() ? <p className="px-3 py-3 text-[11px] text-zinc-400 dark:text-zinc-500">{t("workspace.searchHint")}</p> : <>
          <div className={head}>{t("workspace.searchNames", { n: names.length })}</div>
          {names.map((f) => {
            const i = f.lastIndexOf("/"), base = f.slice(i + 1), dir = i > 0 ? f.slice(0, i) : "";
            return (
              <button key={f} type="button" onClick={() => onOpen(f)} title={f} className={`${row} pl-2`}>
                <span className="flex shrink-0">{fileGlyph(base)}</span>
                <span className="shrink-0 truncate"><Mark text={base} q={q.trim().split(/\s+/)[0] ?? ""} /></span>
                {dir && <span className="min-w-0 truncate text-[11px] text-zinc-400 dark:text-zinc-500">{dir}</span>}
              </button>
            );
          })}
          {q.trim().length >= 2 && res?.q === q.trim() && <>
            <div className={head}>{res.notGit ? t("workspace.searchNotGit") : res.error ? t("workspace.searchFailed") : t(res.capped ? "workspace.searchTextCapped" : "workspace.searchText", { n: res.hits.length })}</div>
            {groups.map(([file, hs]) => (
              <div key={file}>
                <button type="button" onClick={() => onOpen(file, hs[0].line)} title={file} className={`${row} pl-2 font-medium`}>
                  <span className="flex shrink-0">{fileGlyph(file.slice(file.lastIndexOf("/") + 1))}</span>
                  <span className="min-w-0 truncate">{file}</span>
                  <span className="ml-auto shrink-0 text-[10px] tabular-nums text-zinc-400">{hs.length}</span>
                </button>
                {hs.map((h) => (
                  <button key={h.line} type="button" onClick={() => onOpen(file, h.line)} className={`${row} pl-6 font-mono text-[11px]`}>
                    <span className="w-8 shrink-0 text-right tabular-nums text-zinc-400">{h.line}</span>
                    <span className="min-w-0 truncate whitespace-pre"><Mark text={h.text} q={res.q} /></span>
                  </button>
                ))}
              </div>
            ))}
          </>}
        </>}
      </div>
    </div>
  );
}
