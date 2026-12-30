"use client";
// 주소로 받기·새로 만들기 창(#1501) — 시작 화면과 [+] 메뉴에서. 받을 위치 = 설정의 기본 폴더 > 최근 레포의 윗 폴더 > 홈.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { IconFolder, IconX } from "@tabler/icons-react";
import { getSetting, useT, WKEYS, WORKSPACE_DEFAULTS } from "@mustard/core";
import { readRecent, shortPath } from "@/lib/recentRepos";

export type GetKind = "clone" | "create";
const FIELD = "h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 text-[13px] text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-mustard-400/70 focus:ring-4 focus:ring-mustard-400/10 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500";
const LABEL = "mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-300";
const KNOWN = ["badUrl", "noParent", "badName", "exists", "noWrite", "offline", "hostKey", "auth", "notFound", "disk"];

export default function RepoGetDialog({ kind, onClose, onDone }: { kind: GetKind; onClose: () => void; onDone: (path: string) => void }) {
  const t = useT();
  const api = window.nunopiDesktop?.repoGet;
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [named, setNamed] = useState(false); // 이름을 직접 고쳤나(아니면 주소에서 따라감)
  const [parent, setParent] = useState("");
  const [home, setHome] = useState("");
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState<{ kind: string; detail?: string } | null>(null);
  const job = useRef<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    let alive = true;
    void api?.home().then((h) => {
      if (!alive) return;
      const last = readRecent()[0]?.path;
      setHome(h);
      setParent((p) => p || getSetting<string>(WKEYS.defaultFolder, WORKSPACE_DEFAULTS.defaultFolder) || (last ? last.replace(/\/[^/]+$/, "") || "/" : h));
    });
    return () => { alive = false; };
  }, [api]);
  // 주소 → 폴더 이름
  useEffect(() => {
    if (kind !== "clone" || named) return;
    let alive = true;
    void api?.parseUrl(url).then((r) => { if (alive) setName(r?.name ?? ""); }).catch(() => {});
    return () => { alive = false; };
  }, [api, kind, url, named]);
  useEffect(() => api?.onCloneProgress((p) => { if (p.id === job.current) setPct(p.pct); }), [api]);

  const cancel = () => { if (job.current) void api?.cancelClone(job.current); else if (!busy) onClose(); }; // 받는 중이면 그만 받기(창은 남음 — 주소를 고칠 수 있게)
  const cancelRef = useRef(cancel);
  useEffect(() => { cancelRef.current = cancel; });
  useEffect(() => () => { if (job.current) void window.nunopiDesktop?.repoGet?.cancelClone(job.current); }, []); // 창이 사라지면 받기도 멈춤
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => opener?.focus?.(), [opener]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); cancelRef.current(); return; }
      if (e.key !== "Tab" || !formRef.current) return;
      const els = [...formRef.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled])")];
      const at = document.activeElement, first = els[0], last = els[els.length - 1];
      if (!formRef.current.contains(at)) { e.preventDefault(); first?.focus(); }
      else if (e.shiftKey && at === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first?.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const pickParent = async () => { const r = await window.nunopiDesktop?.pickRepoFolder({ defaultPath: parent || undefined }); if (r && !r.canceled && r.path) setParent(r.path); };
  const ready = !!api && !!parent && !!name.trim() && (kind === "create" || !!url.trim());
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy || !api) return;
    setErr(null); setPct(null); setBusy(true);
    const id = `${Date.now()}`;
    if (kind === "clone") job.current = id;
    const r = await (kind === "clone" ? api.clone({ id, url: url.trim(), parent, name: name.trim() }) : api.create({ parent, name: name.trim() })).catch((x) => ({ ok: false as const, kind: "failed", detail: String((x as Error)?.message ?? x) }));
    job.current = null; setBusy(false);
    if (r.ok) { onDone(r.path); return; }
    if (r.kind !== "cancelled") setErr(r);
  };
  const title = t(`repoGet.${kind}.title`);
  const target = parent && name.trim() ? shortPath(`${parent.replace(/\/$/, "")}/${name.trim()}`, home) : "";

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center p-4 pt-[16vh]">
      <div className="absolute inset-0 bg-black/40 dark:bg-black/50" onClick={() => { if (!busy) onClose(); }} aria-hidden />
      <form ref={formRef} role="dialog" aria-modal="true" aria-label={title} onSubmit={submit}
        className="relative flex w-full max-w-md flex-col gap-4 rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-2xl dark:border-white/10 dark:bg-[#14151c]">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-50">{title}</h2>
          <button type="button" onClick={cancel} aria-label={t(busy && kind === "clone" ? "repoGet.stop" : "common.close")} title={t(busy && kind === "clone" ? "repoGet.stop" : "common.close")} className="rounded-md p-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"><IconX size={16} stroke={2} aria-hidden /></button>
        </div>
        {kind === "clone" && (
          <label><span className={LABEL}>{t("repoGet.url")}</span>
            <input autoFocus value={url} onChange={(e) => { setUrl(e.target.value); setErr(null); }} disabled={busy} spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder="https://github.com/owner/repo" className={`${FIELD} font-mono text-[12.5px]`} />
            <span className="mt-1.5 block text-[11.5px] text-zinc-500 dark:text-zinc-400">{t("repoGet.urlHint")}</span>
          </label>
        )}
        <label><span className={LABEL}>{t("repoGet.name")}</span>
          <input autoFocus={kind === "create"} value={name} onChange={(e) => { setName(e.target.value); setNamed(!!e.target.value); setErr(null); }} disabled={busy} spellCheck={false} placeholder={t("repoGet.namePh")} className={FIELD} />
        </label>
        <div><span className={LABEL}>{t("repoGet.parent")}</span>
          <button type="button" onClick={() => void pickParent()} disabled={busy} title={parent} className={`${FIELD} flex items-center gap-2 text-left hover:border-zinc-300 dark:hover:border-zinc-600`}>
            <IconFolder size={15} stroke={1.8} className="shrink-0 text-zinc-400" aria-hidden /><span className="min-w-0 flex-1 truncate">{parent ? shortPath(parent, home) : "…"}</span>
            <span className="shrink-0 text-[12px] font-medium text-mustard-700 dark:text-mustard-300">{t("repoGet.change")}</span>
          </button>
          {target && <span className="mt-1.5 block truncate text-[11.5px] text-zinc-500 dark:text-zinc-400" title={target}>{t("repoGet.target", { path: target })}</span>}
        </div>
        {busy && kind === "clone" && (
          <div role="progressbar" aria-label={t("repoGet.cloning")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}>
            <div className="mb-1.5 flex justify-between text-[12px] tabular-nums text-zinc-500 dark:text-zinc-400"><span>{t("repoGet.cloning")}</span><span>{pct === null ? "" : `${pct}%`}</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"><div className={`h-full rounded-full bg-mustard-500 transition-[width] duration-300 ${pct === null ? "w-1/4 animate-pulse" : ""}`} style={pct === null ? undefined : { width: `${pct}%` }} /></div>
          </div>
        )}
        {err && (
          <div role="alert" className="rounded-lg border border-red-500/25 bg-red-500/[.06] px-3 py-2 text-[12.5px] text-red-700 dark:text-red-300">
            {t(`repoGet.err.${KNOWN.includes(err.kind) ? err.kind : "failed"}`)}
            {err.detail && <p className="mt-1 break-words font-mono text-[11px] opacity-80">{err.detail}</p>}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={cancel} className="h-8 rounded-lg px-3 text-[12.5px] font-medium text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">{t(busy && kind === "clone" ? "repoGet.stop" : "common.cancel")}</button>
          <button type="submit" disabled={!ready || busy} className="h-8 rounded-lg bg-mustard-500 px-3.5 text-[12.5px] font-semibold text-brown-900 transition hover:bg-mustard-400 disabled:opacity-40">{t(`repoGet.${kind}.go`)}</button>
        </div>
      </form>
    </div>
  );
}
