// 폴더가 어느 레포의 worktree인가(#1505) — 레포 탭은 "메인 + 그 안의 작업 폴더"라(#1170) 봇 쪽에서 레포로 갈 때 맞춰 엶.
export type RepoAt = { path: string; wt?: string };
// 목록의 첫 번째 = 메인. 폴더가 worktree 뿌리가 아니면(레포 안 하위 폴더) 그 폴더를 그대로 엶.
export function placeOf(path: string, worktrees: string[]): RepoAt {
  const p = path.replace(/(.)\/+$/, "$1"), main = worktrees[0];
  return main && main !== p && worktrees.includes(p) ? { path: main, wt: p } : { path: p };
}
export async function repoAt(path: string): Promise<RepoAt> {
  const j = await fetch("/api/repo/git-worktree", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }) }).then((r) => r.json()).catch(() => null);
  return placeOf(path, Array.isArray(j?.worktrees) ? j.worktrees.map((w: { path: string }) => w.path) : []);
}
