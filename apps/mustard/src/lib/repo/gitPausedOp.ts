// #1455 멈춘 git 작업 — 충돌 등으로 rebase·merge·cherry-pick·revert·am이 도중에 멈춰 있으면 git 폴더(.git, 워크트리는 그 워크트리 것)에 표시 파일이 남음. 서버 전용.
import { existsSync } from "node:fs";
import { join } from "node:path";

export type PausedOp = "rebase" | "merge" | "cherry-pick" | "revert" | "am";
export const PAUSED_OPS: readonly PausedOp[] = ["rebase", "merge", "cherry-pick", "revert", "am"];

// gitDir = `git rev-parse --absolute-git-dir`. rebase-apply는 git am도 같이 씀(applying 파일로 구분).
export function pausedOp(gitDir: string): PausedOp | null {
  const has = (f: string) => existsSync(join(gitDir, f));
  if (has("rebase-merge")) return "rebase";
  if (has("rebase-apply")) return has(join("rebase-apply", "applying")) ? "am" : "rebase";
  if (has("MERGE_HEAD")) return "merge";
  if (has("CHERRY_PICK_HEAD")) return "cherry-pick";
  if (has("REVERT_HEAD")) return "revert";
  return null;
}

export { isConflict } from "./gitPausedOpShared.ts";
