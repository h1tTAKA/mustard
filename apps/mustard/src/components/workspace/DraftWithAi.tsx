"use client";
// [AI로 쓰기](#1344) — 커밋 칸과 PR 만들기 공용. 칸을 채우기만 하고 커밋·올리기는 사람이 누름.
// 쓰던 글이 있으면 참고로 같이 보내고 바꿈(되돌리기 가능). 쓰는 동안 사람이 고쳤으면 안 넣음.
import { useEffect, useRef, useState } from "react";
import { IconArrowBackUp, IconLoader2, IconSparkles } from "@tabler/icons-react";
import { useT, useToast, useLocale, getSetting, GKEYS, GIT_DEFAULTS, type AgentProviderKind, type ProviderSettings } from "@mustard/core";
import { askAgent } from "@/lib/hunkNotes";
import { cleanDraft, draftPrompt, type DraftKind } from "@/lib/gitDraft";

export type DraftAgent = { providerId: AgentProviderKind; providerSettings: ProviderSettings };
const KNOWN: Record<string, string> = { "no-changes": "draft.noChanges", "no-base": "draft.noBase", "no-head": "draft.noHead" };

export default function DraftWithAi({ root, kind, base, head, value, onChange, agent, disabled }: { root: string; kind: DraftKind; base?: string; head?: string; value: string; onChange: (v: string) => void; agent: DraftAgent; disabled?: boolean }) {
  const t = useT(), toast = useToast(), { locale } = useLocale();
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<string[]>([]); // 초안이 바꾼 글들 — 누를 때마다 하나씩 돌아가며 보여 줘 어느 것도 안 잃음(다시 써도 처음 글이 남음). 원래 글 — 초안을 고친 뒤에도 돌아갈 수 있게 계속 둠(리뷰), 칸이 비면(커밋함) 버림
  const now = useRef(value);
  useEffect(() => { now.current = value; if (!value) setUndo([]); }, [value]); // eslint-disable-line react-hooks/set-state-in-effect -- 커밋하면 옛 글을 버림
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  const run = async () => {
    const ac = new AbortController(), start = value;
    stop.current = ac; setBusy(true);
    try {
      const c = await (await fetch("/api/repo/git-draft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: root, kind, base, head }), signal: ac.signal })).json();
      if (!c.ok) { toast(KNOWN[c.error] ? t(KNOWN[c.error]) : t("draft.failed", { msg: c.error ?? "" }), "error"); return; }
      const prompt = draftPrompt(kind, c, { locale, hint: start, rules: getSetting<string>(kind === "commit" ? GKEYS.commitRules : GKEYS.prRules, kind === "commit" ? GIT_DEFAULTS.commitRules : GIT_DEFAULTS.prRules) });
      const text = cleanDraft(await askAgent(prompt, "draft", agent.providerId, agent.providerSettings, locale, "draft", 3 * 60_000, ac.signal));
      if (ac.signal.aborted) return;
      if (now.current !== start) { toast(t("draft.edited")); return; }
      onChange(text);
      if (start.trim()) setUndo((u) => [...u, start]);
      if (c.hidden?.length) toast(t("draft.hidden", { n: c.hidden.length }));
    } catch (e) {
      if (!ac.signal.aborted) toast(t("draft.failed", { msg: String((e as Error)?.message ?? e).slice(0, 200) }), "error");
    } finally { if (stop.current === ac) { stop.current = null; setBusy(false); } }
  };
  const cls = "flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";
  return (
    <div className="flex items-center justify-end gap-1">
      {undo.length > 0 && !busy && (
        <button type="button" onClick={() => { onChange(undo[undo.length - 1]); setUndo([value, ...undo.slice(0, -1)]); }} className={cls}><IconArrowBackUp size={12} aria-hidden />{t("draft.undo")}</button>
      )}
      <button type="button" disabled={disabled} onClick={() => (busy ? stop.current?.abort() : void run())} className={cls}>
        {busy ? <IconLoader2 size={12} className="animate-spin" aria-hidden /> : <IconSparkles size={12} aria-hidden />}{t(busy ? "draft.writing" : "draft.write")}
      </button>
    </div>
  );
}
