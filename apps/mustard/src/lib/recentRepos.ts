// 최근 레포(#1501) — 시작 화면·[+] 메뉴가 같이 씀. 이 기기 localStorage. 순수 함수는 점검용으로 따로.
export type RecentRepo = { path: string; at: number };
export const RECENT_KEY = "nunopi:recent-repos";
const MAX = 20;
const norm = (p: string) => p.replace(/(.)\/+$/, "$1");

export function parseRecent(raw: string | null): RecentRepo[] {
  try {
    const v = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.path === "string" && x.path && typeof x.at === "number").map((x) => ({ path: x.path, at: x.at })).slice(0, MAX) : [];
  } catch { return []; }
}
// 맨 앞으로(같은 폴더는 하나로)
export const addRecent = (list: RecentRepo[], path: string, at: number): RecentRepo[] => [{ path: norm(path), at }, ...list.filter((x) => norm(x.path) !== norm(path))].slice(0, MAX);
export const dropRecent = (list: RecentRepo[], path: string): RecentRepo[] => list.filter((x) => norm(x.path) !== norm(path));
// 이미 열려 있던 탭으로 처음 채움 — 있던 기록은 그대로, 없는 것만 뒤에
export const seedRecent = (list: RecentRepo[], paths: string[]): RecentRepo[] => [...list, ...[...new Set(paths.map(norm))].filter((p) => !list.some((x) => norm(x.path) === p)).map((path) => ({ path, at: 0 }))].slice(0, MAX);

export const readRecent = (): RecentRepo[] => { try { return parseRecent(localStorage.getItem(RECENT_KEY)); } catch { return []; } };
export const writeRecent = (list: RecentRepo[]) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* 기기 편의 값 */ } };

// 홈 폴더는 ~로, 긴 경로는 뒤쪽(레포에 가까운 쪽)을 살림
export function shortPath(path: string, home: string): string {
  const p = home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path;
  return p.length > 60 ? `…${p.slice(-59)}` : p;
}
