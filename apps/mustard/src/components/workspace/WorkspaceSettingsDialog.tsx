"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { IconLoader2 } from "@tabler/icons-react";
import { useT, useToast } from "@mustard/core";
import { RepoConfigFields, useRepoConfig } from "./repoConfig";

// "작업공간 설정"(#1216) — 이 레포의 새 작업공간 setup·archive 스크립트·공유 폴더를 앱에서 편집. 창 모양은 새 작업공간 창과 같은 틀.
export default function WorkspaceSettingsDialog({ root, onClose }: { root: string; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const { cfg, broken, failed, busy, change, save } = useRepoConfig(root);
  useEffect(() => { if (failed) { toast(t("wsSettings.loadFailed"), "error"); onClose(); } }, [failed]); // eslint-disable-line react-hooks/exhaustive-deps -- 못 읽으면 한 번 알리고 닫음
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-start justify-center p-4 pt-[10vh]">
      <div className="absolute inset-0 bg-black/40 dark:bg-black/50" onClick={() => { if (!busy) onClose(); }} aria-hidden />
      <div role="dialog" aria-modal="true" aria-label={t("wsSettings.title")}
        className="relative w-full max-w-lg overflow-visible rounded-2xl border border-zinc-200/80 bg-white shadow-2xl ring-1 ring-black/5 dark:border-white/10 dark:bg-[#14151c] dark:ring-white/5">
        <div className="px-5 pt-4 text-[11.5px] font-medium text-zinc-400 dark:text-zinc-500">{t("wsSettings.title")}</div>
        {!cfg ? (
          <div className="flex justify-center px-5 py-8"><IconLoader2 size={16} className="animate-spin text-zinc-400" aria-hidden /></div>
        ) : (<>
          <div className="px-5 pb-4 pt-2">
            <RepoConfigFields cfg={cfg} broken={broken} onChange={change} />
          </div>
          <div className="flex items-center gap-2 rounded-b-2xl border-t border-zinc-100 bg-zinc-50/60 px-5 py-3 dark:border-white/5 dark:bg-white/[0.02]">
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-400 dark:text-zinc-500" title={root}>.mustard/config.json</span>
            <button type="button" onClick={onClose} disabled={busy} className="rounded-lg px-3.5 py-2 disabled:opacity-40 text-[13px] font-medium text-zinc-600 transition hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-white/10">{t("crew.cancel")}</button>
            <button type="button" onClick={() => void save().then((ok) => { if (ok) onClose(); })} disabled={busy || broken}
              className="inline-flex items-center gap-1 rounded-lg bg-mustard-500 px-3.5 py-2 text-[13px] font-semibold text-brown-900 shadow-sm transition hover:bg-mustard-400 disabled:opacity-40">
              {busy && <IconLoader2 size={13} className="animate-spin" aria-hidden />}{t("wsSettings.save")}
            </button>
          </div>
        </>)}
      </div>
    </div>,
    document.body,
  );
}
