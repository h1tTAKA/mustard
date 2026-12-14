"use client";
import type React from "react";
// #1469 AI가 묻는 질문(AskUserQuestion)·계획 승인(ExitPlanMode) 카드 — 권한 카드와 같은 자리·같은 틀(입력 카드 자리). Esc = 건너뛰기/계속 계획.
import { useEffect, useMemo, useRef, useState } from "react";
import { IconListCheck, IconMessageQuestion } from "@tabler/icons-react";
import { Markdown, useT } from "@mustard/core";
import { parseQuestions, type Answers } from "@/lib/chat/askQuestion";

const CARD = "rounded-lg border border-black/[.11] bg-white px-4 py-3 shadow-xs dark:border-white/[.09] dark:bg-white/[.04]";
const MAIN = "whitespace-nowrap rounded-md bg-zinc-900 px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-zinc-700 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white";
const SUB = "whitespace-nowrap rounded-md border border-black/[.11] px-4 py-1.5 text-sm font-semibold text-zinc-700 transition hover:bg-black/[.04] dark:border-white/[.12] dark:text-zinc-200 dark:hover:bg-white/[.06]";
const INPUT = "min-w-[8rem] flex-1 rounded-md border border-black/[.11] bg-transparent px-2.5 py-1.5 text-sm text-zinc-800 outline-none placeholder:text-zinc-400 focus:border-mustard-500/60 dark:border-white/[.12] dark:text-zinc-100";

type Props = { kind: "question" | "plan"; input: string; onAnswer: (allow: boolean, why?: string, answers?: Answers) => void };

export default function ChatAskCard(p: Props) {
  return p.kind === "plan" ? <PlanCard {...p} /> : <QuestionCard {...p} />;
}

// 위·아래 화살표로 선택지 사이 이동(리뷰)
function arrows(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const bs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")], i = bs.indexOf(document.activeElement as HTMLButtonElement);
  if (i < 0) return;
  e.preventDefault(); bs[(i + (e.key === "ArrowDown" ? 1 : bs.length - 1)) % bs.length]?.focus();
}
// 카드가 뜨면 카드에 초점(Esc가 먹게) — 버튼에 두면 다음 메시지로 친 Enter가 승인이 됨(리뷰)
function useFocusBox() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  return ref;
}

function QuestionCard({ input, onAnswer }: Props) {
  const t = useT();
  const qs = useMemo(() => parseQuestions(input), [input]);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const box = useFocusBox();
  const answers = useMemo(() => {
    const a: Answers = {};
    for (const q of qs) {
      const o = other[q.question]?.trim(), sel = picked[q.question] ?? [];
      if (q.multiSelect) { const v = [...sel, ...(o ? [o] : [])]; if (v.length) a[q.question] = v; }
      else if (o || sel[0]) a[q.question] = o || sel[0]; // 직접 쓴 답이 있으면 그게 답
    }
    return a;
  }, [qs, picked, other]);
  const ready = Object.keys(answers).length > 0;
  const pick = (q: string, label: string, multi: boolean) => { if (!multi) setOther((m) => ({ ...m, [q]: "" })); setPicked((m) => {
    const cur = m[q] ?? [];
    return { ...m, [q]: multi ? (cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label]) : cur[0] === label ? [] : [label] };
  }); }; // 하나 고르기: 고르면 직접 쓴 글을 비우고, 쓰면 고른 걸 풂 — 보이는 것과 보내는 것이 같게(리뷰)
  return (
    <div ref={box} className={`${CARD} outline-none`} tabIndex={-1} onKeyDown={(e) => { if (e.key === "Escape" && !e.nativeEvent.isComposing) onAnswer(false); }}>
      <div className="flex items-center gap-2 text-sm font-medium text-zinc-800 dark:text-zinc-100"><IconMessageQuestion size={16} stroke={1.6} className="text-mustard-600 dark:text-mustard-400" aria-hidden />{t("achat.askTitle")}</div>
      <div className="nunopi-scroll mt-2 flex max-h-80 flex-col gap-3 overflow-y-auto">
        {qs.map((q) => (
          <fieldset key={q.question} className="min-w-0">
            <legend className="text-sm text-zinc-800 dark:text-zinc-100">
              {q.header && <span className="mr-1.5 rounded bg-black/[.05] px-1.5 py-0.5 text-[11px] font-medium text-zinc-500 dark:bg-white/[.07] dark:text-zinc-400">{q.header}</span>}
              {q.question}
              {q.multiSelect && <span className="ml-1.5 text-xs text-zinc-400">{t("achat.askMulti")}</span>}
            </legend>
            <div role={q.multiSelect ? "group" : "radiogroup"} aria-label={q.question} onKeyDown={arrows} className="mt-1.5 flex flex-col gap-1">
              {q.options.map((o) => {
                const on = (picked[q.question] ?? []).includes(o.label);
                return (
                  <button key={o.label} type="button" role={q.multiSelect ? "checkbox" : "radio"} aria-checked={on} onClick={() => pick(q.question, o.label, q.multiSelect)}
                    className={`rounded-md border px-2.5 py-1.5 text-left text-sm transition ${on ? "border-mustard-500/60 bg-mustard-500/10 text-zinc-900 dark:text-zinc-50" : "border-black/[.11] text-zinc-700 hover:bg-black/[.04] dark:border-white/[.12] dark:text-zinc-200 dark:hover:bg-white/[.06]"}`}>
                    <span className="font-medium">{o.label}</span>
                    {o.description && <span className="mt-0.5 block text-xs text-zinc-500 dark:text-zinc-400">{o.description}</span>}
                  </button>
                );
              })}
              <input maxLength={4000} value={other[q.question] ?? ""} onChange={(e) => { const v = e.target.value; setOther((m) => ({ ...m, [q.question]: v })); if (!q.multiSelect && v) setPicked((m) => ({ ...m, [q.question]: [] })); }} placeholder={t("achat.askOther")} aria-label={`${q.question} — ${t("achat.askOther")}`}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && ready) { e.preventDefault(); onAnswer(true, undefined, answers); } }} className={INPUT} />
            </div>
          </fieldset>
        ))}
        {!qs.length && <code className="block whitespace-pre-wrap break-all rounded-md bg-black/[.04] px-2.5 py-1.5 font-mono text-xs text-zinc-600 dark:bg-white/[.05] dark:text-zinc-300">{input}</code>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={!ready} onClick={() => onAnswer(true, undefined, answers)} className={MAIN}>{t("achat.askSend")}</button>
        <button type="button" onClick={() => onAnswer(false)} className={SUB}>{t("achat.askSkip")} <span className="ml-1 text-xs font-normal text-zinc-400">Esc</span></button>
      </div>
    </div>
  );
}

function PlanCard({ input, onAnswer }: Props) {
  const t = useT();
  const plan = useMemo(() => { try { const v = JSON.parse(input)?.plan; return typeof v === "string" ? v : ""; } catch { return ""; } }, [input]);
  const [more, setMore] = useState("");
  const box = useFocusBox();
  return (
    <div ref={box} className={`${CARD} outline-none`} tabIndex={-1} onKeyDown={(e) => { if (e.key === "Escape" && !e.nativeEvent.isComposing) onAnswer(false); }}>
      <div className="flex items-center gap-2 text-sm font-medium text-zinc-800 dark:text-zinc-100"><IconListCheck size={16} stroke={1.6} className="text-mustard-600 dark:text-mustard-400" aria-hidden />{t("achat.planTitle")}</div>
      <div className="nunopi-scroll mt-2 max-h-80 overflow-y-auto rounded-md bg-black/[.03] px-3 py-2 text-sm leading-relaxed text-zinc-800 dark:bg-white/[.04] dark:text-zinc-100"><Markdown>{plan || input}</Markdown></div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => onAnswer(true)} className={MAIN}>{t("achat.planOk")}</button>
        <input maxLength={2000} value={more} onChange={(e) => setMore(e.target.value)} placeholder={t("achat.planMore")} aria-label={t("achat.planMore")}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && more.trim()) { e.preventDefault(); onAnswer(false, more.trim()); } }} className={INPUT} />
        <button type="button" onClick={() => onAnswer(false, more.trim() || undefined)} className={SUB}>{t("achat.planKeep")} <span className="ml-1 text-xs font-normal text-zinc-400">Esc</span></button>
      </div>
    </div>
  );
}
