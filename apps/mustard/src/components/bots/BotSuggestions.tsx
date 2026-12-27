"use client";
// 할 일 탭 맨 위 "제안" 묶음(#1414) — 둘러보기가 남긴 제안. [시작] = 부탁 글을 Home Chat 입력창에(보내기는 사람이), [무시] = 닫음.
// 제안은 메시지가 아니라 안 읽음 표시 없음. 열린 게 없으면 아무것도 안 그림. 좁은 폭(w-72) 기준, 많으면 절반 높이까지만.
import { useCallback, useEffect, useRef, useState } from "react";
import { IconTelescope, IconX } from "@tabler/icons-react";
import { useT, useToast } from "@mustard/core";
import { readJson } from "./botRead";

type Sug = { id: string; title: string; why: string; ask: string; link?: string; at: number };
const POLL_MS = 15_000;

export default function BotSuggestions({ botId, active, onStart }: { botId: string; active: boolean; onStart: (ask: string) => void }) {
  const t = useT();
  const toast = useToast();
  const [list, setList] = useState<Sug[]>([]);
  const seq = useRef(0), lock = useRef(false);
  const load = useCallback(() => {
    const n = ++seq.current;
    readJson(`/api/crew/bots/look?bot=${encodeURIComponent(botId)}`).then((j) => { if (n === seq.current) setList(j.suggestions); }).catch(() => {});
  }, [botId]);
  useEffect(() => {
    if (!active) return;
    load();
    const id = setInterval(() => { if (document.visibilityState === "visible") load(); }, POLL_MS);
    return () => clearInterval(id);
  }, [active, load]);
  const act = async (id: string, op: "start" | "dismiss") => {
    if (lock.current) return;
    lock.current = true;
    try {
      const j = await fetch("/api/crew/bots/look", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bot: botId, op, id }) }).then((r) => r.json());
      if (!j?.ok) throw new Error(j?.error);
      ++seq.current; setList(j.suggestions);
      if (op === "start") onStart(j.ask);
    } catch { toast(t("bots.items.saveFailed"), "error"); load(); }
    finally { lock.current = false; }
  };
  if (!list.length) return null;
  return (
    <section className="nunopi-scroll flex max-h-[50%] shrink-0 flex-col gap-1 overflow-y-auto border-b border-zinc-200 px-2 py-2 dark:border-zinc-800">
      <div className="flex items-center gap-1.5 px-2 text-[11.5px] font-medium text-zinc-400 dark:text-zinc-500">
        <IconTelescope size={13} stroke={2} aria-hidden /> {t("bots.look.suggestions")}
      </div>
      {list.map((s) => (
        <div key={s.id} className="flex flex-col gap-1 rounded-lg px-2 py-1.5 hover:bg-zinc-50 dark:hover:bg-white/[.03]">
          <div className="flex items-start gap-1.5">
            <span className="min-w-0 flex-1 text-[12.5px] font-medium leading-snug text-zinc-800 [overflow-wrap:anywhere] dark:text-zinc-100">
              {s.link ? <a href={s.link} target="_blank" rel="noreferrer" className="hover:underline">{s.title}</a> : s.title}
            </span>
            <button type="button" onClick={() => void act(s.id, "dismiss")} title={t("bots.look.dismiss")} aria-label={t("bots.look.dismiss")}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200">
              <IconX size={12} stroke={2} aria-hidden />
            </button>
          </div>
          {s.why && <p className="text-[11.5px] leading-snug text-zinc-500 [overflow-wrap:anywhere] dark:text-zinc-400">{s.why}</p>}
          <button type="button" onClick={() => void act(s.id, "start")}
            className="self-start rounded-md px-2 py-0.5 text-[11.5px] font-medium text-mustard-700 transition hover:bg-mustard-500/10 dark:text-mustard-300">
            {t("bots.look.start")}
          </button>
        </div>
      ))}
    </section>
  );
}
