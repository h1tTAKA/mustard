// 그룹 방 `@` 고르기 — 커서 앞의 `@글자`에 이름이 이어지는 봇만(이름에 빈칸이 있어도 이어서 찾음). 글 중간의 메일 주소(a@b)는 아님.
export function mentionAt<T extends { name: string }>(text: string, caret: number, bots: T[]): { from: number; list: T[] } | null {
  const from = text.lastIndexOf("@", caret - 1);
  if (caret < 1 || from < 0 || (from > 0 && !/\s/.test(text[from - 1]))) return null;
  const q = text.slice(from + 1, caret).toLowerCase();
  if (q.length > 60 || q.includes("\n")) return null;
  const list = bots.filter((b) => b.name.toLowerCase().startsWith(q));
  return list.length ? { from, list } : null;
}
export const insertMention = (text: string, from: number, caret: number, name: string) => {
  const head = `${text.slice(0, from)}@${name} `;
  return { text: head + text.slice(caret).replace(/^ /, ""), caret: head.length };
};
