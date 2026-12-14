// #1455 화면·서버 공용(파일 시스템 안 씀)
export type PausedOp = "rebase" | "merge" | "cherry-pick" | "revert" | "am";
// porcelain v1 XY 중 충돌(합치지 못한) 파일 — U가 있거나 둘 다 더함(AA)·둘 다 지움(DD)
export const isConflict = (index: string, work: string) => index === "U" || work === "U" || (index === "A" && work === "A") || (index === "D" && work === "D");
