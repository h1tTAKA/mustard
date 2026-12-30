"use client";
// 레포별 작업공간 설정(#1216)의 읽기·저장·입력 칸 — 작업공간 설정 창과 설정 > 레포별(#1507)이 같이 씀.
// 스크립트·공유 폴더 = 레포의 .mustard/config.json(팀과 공유), 자동 실행 = 내 PC 설정.
import { useCallback, useEffect, useState } from "react";
import { useT, useToast } from "@mustard/core";

const post = async (body: Record<string, unknown>) => (await fetch("/api/repo/workspace", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
export type RepoCfg = { setup: string; archive: string; shared: string; setupAuto: boolean };

// drafts = 저장 안 한 글을 들고 있을 곳(설정 화면에서 다른 레포·칸에 갔다 와도 남게). 없으면 닫을 때 버림. 부모가 root를 key로 새로 그림.
export function useRepoConfig(root: string, drafts?: Map<string, RepoCfg>) {
  const t = useT(), toast = useToast();
  const [cfg, setCfg] = useState<RepoCfg | null>(null);
  const [saved, setSaved] = useState<RepoCfg | null>(null);
  const [broken, setBroken] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [n, setN] = useState(0); // 다시 읽기
  useEffect(() => {
    let alive = true;
    post({ action: "config-get", path: root }).then((r) => {
      if (!alive) return;
      if (!r?.ok) { setFailed(true); return; }
      const v = { setup: r.setup ?? "", archive: r.archive ?? "", shared: (r.shared ?? []).join("\n"), setupAuto: r.setupAuto !== false };
      setBroken(!!r.broken); setSaved(v); setCfg(drafts?.get(root) ?? v); setFailed(false);
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [root, n, drafts]);
  const change = (p: Partial<RepoCfg>) => { if (!cfg) return; const v = { ...cfg, ...p }; setCfg(v); if (JSON.stringify(v) === JSON.stringify(saved)) drafts?.delete(root); else drafts?.set(root, v); }; // 원래대로 고쳤으면 초안이 아님(남기면 나중에 바뀐 파일을 옛 글이 가림)
  const save = async (): Promise<boolean> => {
    if (!cfg || busy) return false;
    setBusy(true);
    const r = await post({ action: "config-set", path: root, setup: cfg.setup, archive: cfg.archive, shared: cfg.shared.split("\n"), setupAuto: cfg.setupAuto }).catch(() => null);
    setBusy(false);
    if (!r?.ok) {
      const key = r?.error === "broken" ? "wsSettings.broken" : r?.error === "too-long" ? "wsSettings.tooLong" : r?.error === "bad-path" ? "wsSettings.badPath" : "wsSettings.saveFailed";
      toast(t(key), "error");
      return false;
    }
    drafts?.delete(root); setSaved(cfg);
    toast(t("wsSettings.saved"));
    return true;
  };
  return { cfg, broken, failed, busy, change, save, dirty: !!cfg && JSON.stringify(cfg) !== JSON.stringify(saved), reload: useCallback(() => { setFailed(false); setN((v) => v + 1); }, []) };
}

export function RepoConfigFields({ cfg, broken, disabled, onChange }: { cfg: RepoCfg; broken: boolean; disabled?: boolean; onChange: (p: Partial<RepoCfg>) => void }) {
  const t = useT();
  const input = "w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 font-mono text-[12px] text-zinc-800 outline-none focus:border-mustard-500/60 dark:border-white/10 dark:bg-black/20 dark:text-zinc-100";
  const label = "mb-1 block text-[11.5px] font-medium text-zinc-500 dark:text-zinc-400";
  const hint = "mt-1 text-[11px] text-zinc-400 dark:text-zinc-500";
  const set = (k: "setup" | "archive" | "shared") => (e: React.ChangeEvent<HTMLTextAreaElement>) => onChange({ [k]: e.target.value });
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <p className="text-[12px] leading-relaxed text-zinc-500 dark:text-zinc-400">{t("wsSettings.desc")}</p>
      {broken && <p className="rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11.5px] text-rose-600 dark:bg-rose-500/10 dark:text-rose-400">{t("wsSettings.broken")}</p>}
      <div>
        <label className={label} htmlFor="ws-set-setup">{t("wsSettings.setup")}</label>
        <textarea id="ws-set-setup" value={cfg.setup} onChange={set("setup")} rows={3} spellCheck={false} placeholder="pnpm install" className={input} />
        <p className={hint}>{t("wsSettings.setupHint")}</p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 text-[12px] text-zinc-700 dark:text-zinc-300">{t("wsSettings.setupAuto")}</span>
        <button type="button" role="switch" aria-checked={cfg.setupAuto} aria-label={t("wsSettings.setupAuto")} onClick={() => onChange({ setupAuto: !cfg.setupAuto })}
          className={`relative h-6 w-11 shrink-0 rounded-full transition ${cfg.setupAuto ? "bg-mustard-600 dark:bg-mustard-400" : "bg-zinc-400 dark:bg-zinc-700"}`}>
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${cfg.setupAuto ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>
      <div>
        <label className={label} htmlFor="ws-set-archive">{t("wsSettings.archive")}</label>
        <textarea id="ws-set-archive" value={cfg.archive} onChange={set("archive")} rows={2} spellCheck={false} className={input} />
        <p className={hint}>{t("wsSettings.archiveHint")}</p>
      </div>
      <div>
        <label className={label} htmlFor="ws-set-shared">{t("wsSettings.shared")}</label>
        <textarea id="ws-set-shared" value={cfg.shared} onChange={set("shared")} rows={2} spellCheck={false} placeholder="node_modules" className={input} />
        <p className={hint}>{t("wsSettings.sharedHint")}</p>
      </div>
    </fieldset>
  );
}
