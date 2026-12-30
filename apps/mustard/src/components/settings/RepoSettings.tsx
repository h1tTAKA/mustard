"use client";
// 설정 > 레포별(#1507) — 레포를 골라 작업공간 준비 스크립트·공유 폴더, 이 레포를 기본으로 쓰는 봇.
import { useState } from "react";
import { IconLoader2 } from "@tabler/icons-react";
import { openSettings, useT } from "@mustard/core";
import BotAvatar from "@/components/bots/BotAvatar";
import { Pending } from "@/components/bots/botRead";
import { botName, useBots } from "@/components/bots/useBots";
import { RepoConfigFields, useRepoConfig, type RepoCfg } from "@/components/workspace/repoConfig";
import { readRecent } from "@/lib/recentRepos";

const CARD = "rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800";
const BTN = "shrink-0 rounded-lg border border-zinc-200 px-3 py-1.5 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800";
const drafts = new Map<string, RepoCfg>(); // 저장 안 한 글 — 설정을 닫았다 열어도 남음(앱을 끄면 사라짐)
let lastRepo = "";

export default function RepoSettings() {
  const t = useT();
  const [recent] = useState(() => readRecent().map((r) => r.path));
  const [root, setRoot] = useState(lastRepo || recent[0] || "");
  const pickRoot = (p: string) => { lastRepo = p; setRoot(p); };
  const list = root && !recent.includes(root) ? [root, ...recent] : recent;
  const base = (p: string) => p.split("/").pop() || p;
  const browse = async () => { const r = await window.nunopiDesktop?.pickRepoFolder?.().catch(() => null); if (r && !r.canceled && r.path) pickRoot(r.path); };
  const canBrowse = typeof window !== "undefined" && !!window.nunopiDesktop?.pickRepoFolder;
  return (
    <section id="set-repos" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {list.length > 0 && (
          <select value={root} title={root} aria-label={t("settings.reposPick")} onChange={(e) => pickRoot(e.target.value)}
            className="min-w-0 flex-1 basis-52 truncate rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-[13px] text-zinc-800 outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100">
            {list.map((p) => <option key={p} value={p}>{list.filter((x) => base(x) === base(p)).length > 1 ? `${base(p)} — ${p}` : base(p)}</option>)}
          </select>
        )}
        {canBrowse && <button type="button" onClick={() => void browse()} className={BTN}>{t("settings.chooseFolder")}</button>}
      </div>
      {root ? <RepoCard key={root} root={root} /> : <p className={`${CARD} text-sm text-zinc-500 dark:text-zinc-400`}>{t("settings.reposEmpty")}</p>}
    </section>
  );
}

function RepoCard({ root }: { root: string }) {
  const t = useT();
  const { cfg, broken, failed, busy, change, save, dirty, reload } = useRepoConfig(root, drafts);
  const { bots } = useBots(true);
  const mine = (bots ?? []).filter((b) => b.repo === root);
  return (<>
    <div className={CARD}>
      <h3 className="mb-1 text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("wsSettings.title")}</h3>
      {!cfg ? <Pending error={failed} text={t("wsSettings.loadFailed")} onRetry={reload} rows={3} className="py-2" /> : (<>
        <RepoConfigFields cfg={cfg} broken={broken} disabled={busy} onChange={change} />
        <div className="mt-4 flex items-center justify-end gap-3">
          {dirty && <span className="min-w-0 text-xs text-amber-700 dark:text-amber-400">{t("settings.reposDirty")}</span>}
          <button type="button" onClick={() => void save()} disabled={busy || broken || !dirty}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-mustard-500 px-3.5 py-2 text-[13px] font-semibold text-brown-900 shadow-sm transition hover:bg-mustard-400 disabled:opacity-40">
            {busy && <IconLoader2 size={13} className="animate-spin" aria-hidden />}{t("wsSettings.save")}
          </button>
        </div>
      </>)}
    </div>
    <div className={`${CARD} flex flex-wrap items-center justify-between gap-3`}>
      <span className="min-w-0 flex-1 basis-52">
        <span className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">{t("settings.reposBots")}</span>
        {mine.length ? <span className="mt-1.5 flex flex-wrap gap-2">{mine.map((b) => <span key={b.id} className="inline-flex max-w-full items-center gap-1.5 text-[13px] text-zinc-600 dark:text-zinc-300"><BotAvatar name={botName(t, b)} color={b.color} size={18} /><span className="min-w-0 truncate">{botName(t, b)}</span></span>)}</span>
          : <span className="block text-xs text-zinc-400 dark:text-zinc-500">{t("settings.reposNoBots")}</span>}
      </span>
      <button type="button" onClick={() => openSettings("set-bots")} className={BTN}>{t("settings.reposToBots")}</button>
    </div>
  </>);
}
