"use client";
// 설정 > MCP·스킬(#1517) — 에이전트들의 MCP 서버와 스킬을 한곳에서. 비밀 값은 main 밖으로 안 나와 화면에도 없음(electron/agent-tools.cjs).
import { useCallback, useEffect, useState } from "react";
import { IconFolderOpen, IconPlus, IconSearch } from "@tabler/icons-react";
import { useConfirm, useT, useToast } from "@mustard/core";
import { Segmented, Switch } from "@mustard/nunopi";
import { pairs, splitCommand } from "@/lib/toolForm";

const CARD = "rounded-2xl border border-zinc-200 dark:border-zinc-800";
const BTN = "inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800";
const INPUT = "w-full rounded-lg border border-zinc-200 bg-transparent px-3 py-1.5 text-[13px] text-zinc-700 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:text-zinc-200 dark:focus:border-zinc-500";
const LABEL = "mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400";
const chip = (on: boolean) => `rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium transition disabled:cursor-default ${on ? "border-mustard-600 bg-mustard-500/10 text-mustard-700 dark:border-mustard-400/60 dark:text-mustard-300" : "border-zinc-200 text-zinc-500 enabled:hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-400 dark:enabled:hover:bg-zinc-800"}`;
const errKey = (e: string) => (e === "exists" ? "tools.err.exists" : e === "bad name" ? "tools.err.name" : e === "headers-unsupported" ? "tools.err.headers" : e === "sse-unsupported" ? "tools.err.sse" : e === "unreadable" ? "tools.err.unreadable" : e === "both" ? "tools.err.both" : /^bad /.test(e) ? "tools.err.input" : "");
const api = () => window.nunopiDesktop?.agentTools;

export default function ToolSettings() {
  const t = useT();
  const [tab, setTab] = useState<"mcp" | "skills">("mcp");
  return (
    <section id="set-tools" className="space-y-4">
      <Segmented options={["mcp", "skills"] as const} value={tab} label={t("tools.section")} render={(o) => t(`tools.${o}`)} onChange={setTab} />
      {tab === "mcp" ? <McpServers /> : <Skills />}
    </section>
  );
}

function McpServers() {
  const t = useT(), toast = useToast(), confirm = useConfirm();
  const [data, setData] = useState<McpList | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(""); // "이름/에이전트" — 바꾸는 중(CLI가 몇 초 걸림)
  const [adding, setAdding] = useState(false);
  const load = useCallback(async () => {
    const r = await api()?.("mcp");
    if (r?.ok) { setData(r.data); setError(""); } else setError(r?.error ?? "");
  }, []);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- 열 때 한 번 읽음
  const fail = (e: string) => toast(t("tools.failed", { error: errKey(e) ? t(errKey(e)) : e }), "error");
  if (error) return <p className="text-sm text-red-600 dark:text-red-400">{t("tools.failed", { error })}</p>;
  if (!data) return <div className={`${CARD} h-24 animate-pulse`} aria-busy />;
  const usable = data.agents.filter((a) => a.ok), broken = data.agents.filter((a) => a.unreadable);

  const flip = async (s: McpList["servers"][number], a: McpList["agents"][number]) => {
    const on = s.agents.includes(a.id), key = `${s.name}/${a.id}`;
    if (on && !(await confirm({ title: t("tools.offTitle", { name: s.name, agent: a.label }), message: t("tools.offMsg", { agent: a.label }) + (s.agents.length === 1 ? `\n\n${t("tools.offLast")}` : ""), confirmText: t("tools.offBtn"), tone: "warn" }))) return;
    setBusy(key);
    const r = await api()!(on ? "mcp-remove" : "mcp-copy", { name: s.name, agent: a.id });
    await load(); setBusy("");
    if (r.ok) toast(t(on ? "tools.offDone" : "tools.on", { name: s.name, agent: a.label })); else fail(r.error);
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 flex-1 basis-60 text-xs text-zinc-400 dark:text-zinc-500">{t(data.agents.length ? "tools.mcpDesc" : "tools.noAgents")}</p>
        {!adding && usable.length > 0 && <button type="button" onClick={() => setAdding(true)} className={BTN}><IconPlus size={13} stroke={2} aria-hidden />{t("tools.add")}</button>}
      </div>
      {broken.length > 0 && <p className="text-xs text-amber-600 dark:text-amber-400">{t("tools.unreadable", { agents: broken.map((a) => a.label).join(", ") })}</p>}
      {adding && <AddServer agents={usable} onClose={() => setAdding(false)} onDone={load} fail={fail} />}
      {data.servers.length > 0 ? (
        <ul className={`${CARD} divide-y divide-zinc-200 dark:divide-zinc-800`}>
          {data.servers.map((s) => (
            <li key={s.name} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
              <span className="min-w-0 flex-1 basis-40">
                <span className="block truncate text-sm font-medium text-zinc-700 dark:text-zinc-300">{s.name}</span>
                <span className={`block truncate text-[11.5px] text-zinc-400 dark:text-zinc-500 ${!s.own && s.brief ? "font-mono" : ""}`}>{s.own ? t("tools.own") : s.brief || t("tools.locked")}</span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                {data.agents.map((a) => {
                  const off = s.off.includes(a.id), on = s.agents.includes(a.id) && !off; // off = 그 에이전트 설정에서 꺼 둠(여기서는 안 바꿈)
                  return <button key={a.id} type="button" aria-pressed={on} disabled={!!busy || s.own || !a.ok || off || (!on && !s.movable)} title={off ? t("tools.offThere", { agent: a.label }) : !on && !s.movable ? t("tools.locked") : undefined}
                    onClick={() => void flip(s, a)} className={`${chip(on)} ${busy === `${s.name}/${a.id}` ? "animate-pulse" : ""} ${off ? "line-through" : ""}`}>{a.label}</button>;
                })}
              </span>
            </li>
          ))}
        </ul>
      ) : data.agents.length > 0 && !adding && <p className={`${CARD} p-4 text-sm text-zinc-500 dark:text-zinc-400`}>{t("tools.none")}</p>}
    </div>
  );
}

function AddServer({ agents, onClose, onDone, fail }: { agents: McpList["agents"]; onClose: () => void; onDone: () => Promise<void>; fail: (e: string) => void }) {
  const t = useT(), toast = useToast();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"command" | "url">("command");
  const [line, setLine] = useState("");
  const [extra, setExtra] = useState("");
  const [picked, setPicked] = useState<string[]>(agents.map((a) => a.id));
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    let def: { command: string; args: string[]; env: Record<string, string> } | { url: string; headers: Record<string, string> };
    try {
      if (kind === "url") def = { url: line.trim(), headers: pairs(extra, ":") };
      else { const [command = "", ...args] = splitCommand(line); def = { command, args, env: pairs(extra, "=") }; }
    } catch (e) { fail((e as Error).message); return; }
    setBusy(true);
    const done: string[] = [];
    let left = picked;
    for (const a of agents.filter((x) => picked.includes(x.id))) { // 하나씩 — 된 것은 고르기에서 빼서 다시 눌러도 겹치지 않게
      const r = await api()!("mcp-add", { name: name.trim(), agent: a.id, def });
      if (!r.ok) { fail(agents.length > 1 && !/^bad /.test(r.error) ? `${a.label} — ${errKey(r.error) ? t(errKey(r.error)) : r.error}` : r.error); if (/^bad /.test(r.error)) break; continue; }
      done.push(a.label); left = left.filter((x) => x !== a.id);
    }
    setPicked(left); setBusy(false);
    if (done.length) { toast(t("tools.added", { name: name.trim(), agents: done.join(", ") })); await onDone(); }
    if (!left.length) onClose();
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className={`${CARD} space-y-3 p-4`}>
      <div><label className={LABEL} htmlFor="mcp-name">{t("tools.name")}</label><input id="mcp-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="docs" spellCheck={false} autoComplete="off" className={INPUT} /></div>
      <Segmented options={["command", "url"] as const} value={kind} label={t("tools.kind")} render={(o) => t(`tools.kind.${o}`)} onChange={(o) => { setKind(o); setLine(""); setExtra(""); }} />
      <div><label className={LABEL} htmlFor="mcp-line">{t(`tools.kind.${kind}`)}</label><input id="mcp-line" value={line} onChange={(e) => setLine(e.target.value)} placeholder={kind === "url" ? "https://example.com/mcp" : "npx -y @example/server"} spellCheck={false} autoComplete="off" className={`${INPUT} font-mono`} /></div>
      <div><label className={LABEL} htmlFor="mcp-extra">{t(kind === "url" ? "tools.headers" : "tools.env")}</label><textarea id="mcp-extra" value={extra} onChange={(e) => setExtra(e.target.value)} rows={2} spellCheck={false} autoComplete="off" className={`${INPUT} resize-y font-mono`} /></div>
      <div role="group" aria-label={t("tools.agents")}><span className={LABEL}>{t("tools.agents")}</span>
        <span className="flex flex-wrap gap-1.5">{agents.map((a) => { const on = picked.includes(a.id); return <button key={a.id} type="button" aria-pressed={on} onClick={() => setPicked(on ? picked.filter((x) => x !== a.id) : [...picked, a.id])} className={chip(on)}>{a.label}</button>; })}</span>
      </div>
      {kind === "command" && <p className="text-xs text-zinc-400 dark:text-zinc-500">{t("tools.warn")}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className={BTN}>{t("common.cancel")}</button>
        <button type="submit" disabled={busy || !name.trim() || !line.trim() || !picked.length} className={BTN}>{t("tools.add")}</button>
      </div>
    </form>
  );
}

function Skills() {
  const t = useT(), toast = useToast();
  const [list, setList] = useState<SkillRow[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const load = useCallback(async () => { const r = await api()?.("skills"); if (r?.ok) { setList(r.data); setError(""); } else setError(r?.error ?? ""); }, []);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect -- 열 때 한 번 읽음
  if (error) return <p className="text-sm text-red-600 dark:text-red-400">{t("tools.failed", { error })}</p>;
  if (!list) return <div className={`${CARD} h-24 animate-pulse`} aria-busy />;
  const s = q.trim().toLowerCase(), shown = list.filter((k) => !s || k.name.toLowerCase().includes(s) || k.description.toLowerCase().includes(s));
  const act = async (op: "skill-set" | "skill-open", a: { dir: string; on?: boolean }) => { const r = await api()!(op, a); if (!r.ok) toast(t("tools.failed", { error: errKey(r.error) ? t(errKey(r.error)) : r.error }), "error"); if (op === "skill-set") await load(); };
  const where = (w: string) => (w === "claude" ? "Claude" : w === "codex" ? "Codex" : t("tools.shared"));
  return (
    <div className="space-y-3">
      <p className="text-xs text-zinc-400 dark:text-zinc-500">{t(list.length ? "tools.skillsDesc" : "tools.noSkills")}</p>
      {list.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <label className={`${INPUT} flex min-w-0 flex-1 basis-52 items-center gap-2`}><IconSearch size={14} className="shrink-0 text-zinc-400" aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("tools.search")} aria-label={t("tools.search")} className="min-w-0 flex-1 bg-transparent outline-none" /></label>
          <span className="text-xs tabular-nums text-zinc-400 dark:text-zinc-500">{t("tools.skillCount", { n: list.length, on: list.filter((k) => k.on).length })}</span>
        </div>
      )}
      {list.length > 0 && !shown.length && <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("tools.noMatch")}</p>}
      {shown.length > 0 && (
        <ul className={`${CARD} divide-y divide-zinc-200 dark:divide-zinc-800`}>
          {shown.map((k) => (
            <li key={k.dir} className="flex items-center gap-3 px-4 py-2.5 [content-visibility:auto] [contain-intrinsic-size:auto_58px]">
              <span className={`min-w-0 flex-1 ${k.on ? "" : "opacity-50"}`}>
                <span className="flex min-w-0 items-baseline gap-2"><span className="truncate text-sm font-medium text-zinc-700 dark:text-zinc-300">{k.name}</span><span className="shrink-0 text-[11px] text-zinc-400 dark:text-zinc-500">{k.where.map(where).join(" · ")}</span></span>
                {k.description && <span className="block truncate text-xs text-zinc-400 dark:text-zinc-500" title={k.description}>{k.description}</span>}
              </span>
              <button type="button" onClick={() => void act("skill-open", { dir: k.dir })} title={t("tools.open")} aria-label={`${k.name}: ${t("tools.open")}`} className="shrink-0 rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"><IconFolderOpen size={16} stroke={1.75} aria-hidden /></button>
              <Switch on={k.on} label={k.name} onChange={(on) => void act("skill-set", { dir: k.dir, on })} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
