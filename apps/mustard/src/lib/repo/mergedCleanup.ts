// 머지된 PR의 작업공간 정리(#1343) — 열린 레포마다 작업공간 브랜치의 PR이 머지됐는지 봄. 지워도 되는지는 서버(workspaces.mergedCheck)가 판단.
// 물어보기 = 한 번 알림 + 작업 폴더 목록에 "머지됨" 표시(지우기는 원래 창에서). 자동 = 아무도 안 쓰면 지우고, 못 지우면 이유를 한 번 알림.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { getSetting, useT, useToast, WKEYS, WORKSPACE_DEFAULTS, type MergedCleanup } from "@mustard/core";
import { CLOSE_WORKSPACE_EVENT, closeWorkspace, openRemoveWorkspace } from "@/lib/repo/workspaceEvents";

const EVERY = 10 * 60_000, GAP = 2 * 60_000; // 창으로 돌아올 때도 보되, 2분 안에는 다시 안 물음(gh 호출)
const TOLD_KEY = "mustard:merged-told"; // 이미 알린 것 — 앱을 다시 켜도 같은 말을 반복하지 않게
const base = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;
const post = async (body: Record<string, unknown>) => (await fetch("/api/repo/workspace", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();

// 지워도 되는 머지된 작업공간: 폴더 → {레포, PR 번호}
let ready = new Map<string, { root: string; n: number }>();
const subs = new Set<() => void>();
const setReady = (root: string, found: [string, number][]) => {
  ready = new Map([...[...ready].filter(([, v]) => v.root !== root), ...found.map(([d, n]) => [d, { root, n }] as const)]);
  subs.forEach((f) => f());
};
export const mergedPr = (dir: string) => ready.get(dir)?.n;
export const useMerged = (root: string) => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => [...ready.values()].filter((v) => v.root === root).length, () => 0);

const wasTold = (key: string): boolean => { try { return (JSON.parse(localStorage.getItem(TOLD_KEY) ?? "[]") as string[]).includes(key); } catch { return false; } };
const told = (key: string): boolean => { // 처음이면 적고 false
  try {
    const l = JSON.parse(localStorage.getItem(TOLD_KEY) ?? "[]") as string[];
    if (l.includes(key)) return true;
    localStorage.setItem(TOLD_KEY, JSON.stringify([...l, key].slice(-200))); return false;
  } catch { return false; }
};
// 그 폴더에 셸이 아닌 것이 도는 터미널이 있나 — 모르면(조회 실패) 있는 것으로
async function termBusy(dirs: string[]): Promise<boolean> {
  const list = window.nunopiDesktop?.terminal?.list;
  if (!list) return true;
  const ss = await list({ strict: true }).catch(() => null);
  return !ss || ss.some((s) => { const c = (s.cwd ?? "").replace(/\/+$/, ""); return dirs.some((dir) => c === dir || c.startsWith(`${dir}/`)) && (!!s.agent || !/^-?(zsh|bash|sh|fish|dash|ksh|tcsh|nu|pwsh)$/.test(base(s.process ?? ""))); });
}

export function useMergedCleanup(on: boolean, repos: { root: string; seen: string }[]) {
  const t = useT(), toast = useToast();
  const cur = useRef({ t, toast, repos });
  useEffect(() => { cur.current = { t, toast, repos }; });
  const roots = [...new Set(repos.map((r) => r.root))].sort().join("\n");
  useEffect(() => {
    if (!on || !roots) return;
    let alive = true, running = false, last = 0;
    const look = async (root: string) => {
      const mode = getSetting<MergedCleanup>(WKEYS.mergedCleanup, WORKSPACE_DEFAULTS.mergedCleanup);
      const prList = window.nunopiDesktop?.github?.prList;
      if (mode === "off" || !prList) { setReady(root, []); return; }
      const wt = await (await fetch("/api/repo/git-worktree", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: root }) })).json();
      const list = ((wt?.worktrees ?? []) as { path: string; branch: string | null }[]).slice(1).filter((w) => w.branch && !w.path.includes("/.nunopi/worktrees/"));
      if (!list.length) { setReady(root, []); return; } // 작업공간이 없으면 GitHub에 안 물음
      const found: [string, number][] = [];
      for (const w of list) {
        const r = await prList(root, "all", 20, undefined, w.branch!); // 브랜치마다 — 최근 목록만 보면 PR이 많은 레포에서 오래된 것을 놓침(리뷰)
        if (!alive || !r.ok || !r.data) return; // 로그인 안 함·오프라인 등 — 조용히 다음에
        const mine = r.data.filter((p) => p.headRefName === w.branch);
        if (mine.some((p) => p.state.toUpperCase() === "OPEN")) continue; // 같은 브랜치로 열린 PR이 또 있음
        const pr = mine.find((p) => p.state.toUpperCase() === "MERGED"); // 여럿이면 가장 최근 것(커밋은 서버가 맞춰 봄)
        if (!pr?.headRefOid) continue;
        const ref = { path: root, dir: w.path, headRefName: pr.headRefName, headRefOid: pr.headRefOid };
        const name = base(w.path), key = `${w.path}@${pr.headRefOid}`;
        const c = await post({ action: "merged-check", ...ref });
        if (!alive || !c?.ok || c.why === "not-ours") continue;
        const { t, toast } = cur.current;
        const kept = (why: string) => { if (!told(`${key}:${why}`)) toast(t("merged.kept", { name, why: t(`merged.why.${why.startsWith("archive") ? "archive" : why}`) }), "error"); };
        if (mode === "ask") {
          if (c.why) continue;
          found.push([w.path, pr.number]);
          if (!told(key)) toast(t("merged.ask", { name, n: pr.number }), undefined, { label: t("merged.askBtn"), onClick: () => openRemoveWorkspace(root, w.path) });
          continue;
        }
        if (c.why) { if (c.why !== "busy") kept(c.why); continue; }
        // 자동 — 지금 보고 있거나 터미널에서 뭔가 돌면 다음에(말하지 않음, 곧 끝날 일)
        if (cur.current.repos.some((x) => x.seen === w.path || x.seen === c.at) || (await termBusy([w.path, c.at ?? w.path]))) { found.push([w.path, pr.number]); continue; }
        if (wasTold(`${key}:archive-failed`)) { found.push([w.path, pr.number]); continue; } // 정리 스크립트가 실패했으면 되풀이해 돌리지 않음 — 사람이 지우기 창에서(승인 전이면 서버가 안 돌리니 다시 물어봐도 됨)
        const d = await post({ action: "merged-remove", ...ref });
        if (d?.removed) { closeWorkspace(w.path); toast(t("merged.done", { name, n: pr.number })); }
        else if (d?.ok && (d.why === "busy" || d.why.startsWith("archive"))) { found.push([w.path, pr.number]); if (d.why !== "busy") kept(d.why); } // 그대로 지울 수 있는 것 — 표시는 둠
        else if (d?.ok) kept(d.why);
      }
      if (alive) setReady(root, found);
    };
    const run = async () => {
      if (running || Date.now() - last < GAP) return;
      running = true; last = Date.now();
      try { for (const root of roots.split("\n")) { if (!alive) break; await look(root).catch(() => {}); } } finally { running = false; }
    };
    const first = setTimeout(() => void run(), 8000), iv = setInterval(() => void run(), EVERY); // 켜자마자 몰리지 않게 조금 뒤
    const focus = () => void run();
    window.addEventListener("focus", focus);
    const gone = (e: Event) => { const d = String((e as CustomEvent<string>).detail || "").replace(/\/+$/, ""), r = ready.get(d)?.root; if (r) setReady(r, [...ready].filter(([k, v]) => v.root === r && k !== d).map(([k, v]) => [k, v.n])); }; // 손으로 지우면 "머지됨" 표시도 바로
    window.addEventListener(CLOSE_WORKSPACE_EVENT, gone);
    return () => { alive = false; clearTimeout(first); clearInterval(iv); window.removeEventListener("focus", focus); window.removeEventListener(CLOSE_WORKSPACE_EVENT, gone); };
  }, [on, roots]);
}
