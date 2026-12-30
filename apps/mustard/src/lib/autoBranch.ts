// 브랜치 자동 이름(#1307) — 첫 지시를 AI에 주고 짧은 영어 이름을 받아 서버에 바꿔 달라고 함. 바꿔도 되는지는 서버가 확인(workspaces.autoRename).
// 화면에서 하는 이유: AI 설정이 화면(localStorage)에만 있음.
import type { AgentProviderKind, ProviderSettings } from "@mustard/core";
import { askAgent } from "@/lib/hunkNotes";
import { cleanDraft } from "@/lib/gitDraft";

export const PROMPT_EVENT = "mustard:prompt-sent"; // 채팅에서 지시를 보냄 {root, text}
export const promptSent = (root: string, text: string) => window.dispatchEvent(new CustomEvent(PROMPT_EVENT, { detail: { root, text } }));
const MAX_TRIES = 3; // 인사말 등으로 이름을 못 지으면 다음 지시에서 다시 — 작업공간마다 이만큼만
const seen = new Map<string, { /* said = 이미 본 글(터미널이 둘이면 번갈아 와서 하나만 기억하면 같은 글로 횟수를 다 씀) */ tries: number; said: Set<string>; busy: boolean; done: boolean }>();

const ask = (dir: string, name?: string): Promise<string | null> =>
  fetch("/api/repo/workspace", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "autoname", path: dir, dir, name }) }).then((r) => r.json()).then((j) => (j?.ok ? j.branch ?? null : null));

export async function autoNameBranch(dir: string, text: string, providerId: AgentProviderKind, settings: ProviderSettings): Promise<string | null> {
  const said = text.trim().slice(0, 1000);
  const s = seen.get(dir) ?? { tries: 0, said: new Set<string>(), busy: false, done: false };
  if (!said || said.startsWith("/") || s.done || s.busy || s.said.has(said)) return null; // 명령(/clear 등)은 할 일이 아님
  seen.set(dir, { ...s, said: s.said.add(said), busy: true });
  let { tries } = s, done = false;
  try {
    if (!(await ask(dir))) { done = true; return null; } // 이름을 바꿀 브랜치가 아님(대부분) — 다시 안 물음
    tries++;
    const prompt = `Name a git branch for the task below.\n- 2 to 5 lowercase English words joined with hyphens, at most 40 characters, for example: fix-login-redirect\n- Output only the name. If the text is a greeting or has no task, output NONE.\n\n=== Task ===\n${said}`;
    const name = cleanDraft(await askAgent(prompt, "branch", providerId, settings, "en", "draft", 60_000));
    if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(name) || name === "none") return null; // NONE·설명 글 등
    const branch = await ask(dir, name);
    done = !!branch;
    return branch;
  } catch { return null; } // AI가 안 되면 원래 이름 그대로
  finally { seen.set(dir, { tries, said: s.said, busy: false, done: done || tries >= MAX_TRIES }); }
}
