"use client";
// 그룹 방 만들기 창 + 오른쪽 그룹 정보(#1432 H13) — 같은 칸: 이름 · 멤버(2~12) · 답하는 방식(@부른 봇만 / 모두). 정보엔 [지우기].
import { useEffect, useState } from "react";
import { useConfirm, useT, useToast } from "@mustard/core";
import BotAvatar, { BotStack } from "./BotAvatar";
import { botName, type Bot } from "./useBots";
import type { Group } from "./BotGroupChat";

const post = (body: Record<string, unknown>) => fetch("/api/crew/bots/groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
type Form = { name: string; bots: string[]; reply: "mention" | "all" };

function Fields({ bots, f, set, autoFocus }: { bots: Bot[]; f: Form; set: (f: Form) => void; autoFocus?: boolean }) {
  const t = useT();
  const toggle = (id: string) => set({ ...f, bots: f.bots.includes(id) ? f.bots.filter((x) => x !== id) : [...f.bots, id] });
  return (
    <>
      <label className="flex flex-col gap-1">
        <span className="text-[11.5px] font-medium text-zinc-400 dark:text-zinc-500">{t("bots.group.name")}</span>
        <input value={f.name} onChange={(e) => set({ ...f, name: e.target.value })} maxLength={60} autoFocus={autoFocus}
          className="h-8 rounded-md border border-zinc-200 bg-transparent px-2.5 text-[13px] text-zinc-800 outline-none focus:ring-2 focus:ring-mustard-400/40 dark:border-zinc-700 dark:text-zinc-100" />
      </label>
      <div className="flex flex-col gap-1">
        <span className="text-[11.5px] font-medium text-zinc-400 dark:text-zinc-500">{t("bots.group.members")}</span>
        <div className="nunopi-scroll flex max-h-52 flex-col gap-px overflow-y-auto">
          {bots.map((b) => (
            <label key={b.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <input type="checkbox" checked={f.bots.includes(b.id)} onChange={() => toggle(b.id)} />
              <BotAvatar name={botName(t, b)} color={b.color} size={20} />
              <span className="min-w-0 truncate text-[12.5px] text-zinc-700 dark:text-zinc-200">{botName(t, b)}</span>
            </label>
          ))}
        </div>
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-[11.5px] font-medium text-zinc-400 dark:text-zinc-500">{t("bots.group.reply")}</legend>
        {(["mention", "all"] as const).map((v) => (
          <label key={v} className="flex cursor-pointer items-start gap-2 text-[12.5px] text-zinc-700 dark:text-zinc-200">
            <input type="radio" name="reply" checked={f.reply === v} onChange={() => set({ ...f, reply: v })} className="mt-0.5" />
            <span>{t(`bots.group.reply.${v}`)}</span>
          </label>
        ))}
      </fieldset>
    </>
  );
}
const ok = (f: Form) => !!f.name.trim() && f.bots.length >= 2 && f.bots.length <= 12;

export default function BotGroupDialog({ bots, onClose, onCreated }: { bots: Bot[]; onClose: () => void; onCreated: (id: string) => void }) {
  const t = useT();
  const toast = useToast();
  const [f, setF] = useState<Form>({ name: "", bots: [], reply: "mention" });
  const [busy, setBusy] = useState(false);
  useEffect(() => { const on = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; document.addEventListener("keydown", on); return () => document.removeEventListener("keydown", on); }, [onClose]); // 창 안에 초점이 없어도 Esc(리뷰)
  const create = async () => {
    setBusy(true);
    try { const j = await post({ op: "create", ...f }); if (!j?.ok) throw new Error(j?.error); onCreated(j.group.id); }
    catch { toast(t("bots.group.saveFailed"), "error"); }
    finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center p-4 pt-[12vh]">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} aria-hidden />
      <div role="dialog" aria-modal="true" aria-label={t("bots.group.new")} className="relative flex max-h-[76vh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-2xl ring-1 ring-black/5 dark:border-white/10 dark:bg-[#14151c] dark:ring-white/5">
        <h2 className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-50">{t("bots.group.new")}</h2>
        <Fields bots={bots} f={f} set={setF} autoFocus />
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="h-8 rounded-lg px-3 text-[12.5px] font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">{t("common.cancel")}</button>
          <button type="button" onClick={() => void create()} disabled={!ok(f) || busy}
            className="h-8 rounded-lg bg-mustard-500 px-3.5 text-[12.5px] font-semibold text-brown-900 transition hover:bg-mustard-400 disabled:opacity-40">{t("bots.group.create")}</button>
        </div>
      </div>
    </div>
  );
}

export function BotGroupInfo({ group, bots, onChanged, onDeleted }: { group: Pick<Group, "id" | "name" | "bots" | "reply">; bots: Bot[]; onChanged: () => void; onDeleted: () => void }) {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const [init, setInit] = useState<Form>({ name: group.name, bots: group.bots, reply: group.reply }); // 처음(또는 마지막 저장) 값 — 바꾼 칸은 이것과 비교
  const [f, setF] = useState<Form>(init);
  const dirty = f.name !== init.name || f.reply !== init.reply || f.bots.join() !== init.bots.join();
  const save = async () => {
    // 바꾼 칸만 보냄 — 다른 창에서 바꾼 칸을 옛 값으로 되돌리지 않게(리뷰)
    const changed = { ...(f.name !== init.name ? { name: f.name } : {}), ...(f.reply !== init.reply ? { reply: f.reply } : {}), ...(f.bots.join() !== init.bots.join() ? { bots: f.bots } : {}) };
    try { const j = await post({ op: "update", id: group.id, ...changed }); if (!j?.ok) throw new Error(j?.error); const g = j.group as Form; setInit({ name: g.name, bots: g.bots, reply: g.reply }); setF({ name: g.name, bots: g.bots, reply: g.reply }); onChanged(); }
    catch { toast(t("bots.group.saveFailed"), "error"); }
  };
  const remove = async () => {
    if (!(await confirm({ title: group.name, message: t("bots.group.deleteConfirm"), confirmText: t("bots.group.delete"), tone: "danger" }))) return;
    try { const j = await post({ op: "delete", id: group.id }); if (!j?.ok) throw new Error(j?.error); onDeleted(); }
    catch { toast(t("bots.group.saveFailed"), "error"); }
  };
  const members = init.bots.flatMap((id) => { const b = bots.find((x) => x.id === id); return b ? [{ id, name: botName(t, b), color: b.color }] : []; });
  return (<>
    <div className="flex shrink-0 items-center gap-2.5 border-b border-zinc-200 px-3 pb-3 pt-3 dark:border-zinc-800">
      <BotStack bots={members} size={30} />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[13.5px] font-semibold leading-tight text-zinc-900 dark:text-zinc-50" title={init.name}>{init.name}</h2>
        <p className="truncate text-[11.5px] leading-tight text-zinc-500 dark:text-zinc-400" title={members.map((m) => m.name).join(", ")}>{members.map((m) => m.name).join(", ")}</p>
      </div>
    </div>
    <div className="nunopi-scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-5">
      <Fields bots={bots} f={f} set={setF} />
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => void save()} disabled={!dirty || !ok(f)}
          className="h-7 rounded-md bg-mustard-500 px-3 text-[12px] font-semibold text-brown-900 transition hover:bg-mustard-400 disabled:opacity-40">{t("bots.group.save")}</button>
        <div className="flex-1" />
        <button type="button" onClick={() => void remove()} className="h-7 rounded-md px-2.5 text-[12px] font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400">{t("bots.group.delete")}</button>
      </div>
    </div>
  </>);
}
