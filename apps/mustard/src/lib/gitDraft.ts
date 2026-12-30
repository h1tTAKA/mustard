// 커밋 메시지·PR 글 초안(#1344) — 프롬프트 조립과 답 정리(순수). 재료는 /api/repo/git-draft.
import type { DraftContext } from "./repo/draftContext";

export type DraftKind = "commit" | "pr";
const LANG: Record<string, string> = { ko: "Korean", ja: "Japanese", en: "English" };

export function draftPrompt(kind: DraftKind, c: DraftContext, o: { locale: string; rules?: string; hint?: string }): string {
  const lang = LANG[o.locale] ?? "English";
  const parts = kind === "commit"
    ? ["Write one git commit message for the staged changes below.",
      "- First line: the subject, at most 72 characters, no trailing period.",
      "- Then, only if the subject is not enough, a blank line and a short body that says why. Keep it brief.",
      `- Match the language and format of the recent commit subjects (prefixes such as "feat(scope):", issue numbers and so on, but never invent an issue number). If there are none, write in ${lang}.`,
      "- Describe only the changes shown. No trailers such as Co-authored-by."]
    : ["Write a pull request title and description for the changes below.",
      "- First line: the title only, at most 72 characters. Then a blank line, then the description in Markdown.",
      "- The description says what changed and why, in a few short bullets. Do not claim that something was tested unless the commits say so.",
      `- Match the language of the commit subjects. If there are none, write in ${lang}.`,
      ...(c.template ? ["- Follow the structure of the repository's pull request template below. Leave a checkbox unchecked unless the changes prove it."] : [])];
  const sec = (name: string, text: string) => (text.trim() ? [`\n=== ${name} ===\n${text.trim()}`] : []);
  return [parts.join("\n"),
    ...sec("Extra instructions from the user (follow these over the rules above)", o.rules ?? ""),
    ...sec("What the user already typed (keep its intent)", o.hint ?? ""),
    ...sec("Branch", c.branch), ...sec("Pull request template", kind === "pr" ? c.template : ""),
    ...sec("Commits in this pull request", c.commits), ...sec("Recent commit subjects in this repository", c.log),
    ...sec("Changed files", c.files), ...sec("Contents not shown because the file may hold secrets", c.hidden.slice(0, 50).join("\n")),
    ...sec("Diff", c.patch || "(too large to show, use the file list)")].join("\n");
}

// 답 정리 — 통째로 감싼 코드 울타리·따옴표만 벗김(본문 안 코드 블록은 그대로)
export function cleanDraft(s: string): string {
  let t = s.replace(/\r\n/g, "\n").trim();
  const f = /^```[\w-]*\n([\s\S]*?)\n```$/.exec(t);
  if (f && !f[1].includes("\n```")) t = f[1].trim();
  if (!t.includes("\n")) t = t.replace(/^(["'`])(.*)\1$/, "$2");
  return t.trim();
}
export function splitDraft(s: string): { title: string; body: string } {
  const i = s.indexOf("\n");
  return i < 0 ? { title: s, body: "" } : { title: s.slice(0, i), body: s.slice(i + 1).replace(/^\n/, "") };
}
export const joinDraft = (title: string, body: string) => (body ? `${title}\n\n${body}` : title);
