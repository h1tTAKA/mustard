// 대화 본문 검색(#1436 H15) — 제목·주인 글·답 글에서 글자 그대로(대소문자 무시) 찾기. 찾은 곳 앞뒤 40자를 조각으로. node 모듈 없음(점검하기 쉽게).
import type { ChatItem } from "./chatTimeline";

export type Searchable = { id: string; title: string; updatedAt: number; items: ChatItem[] };
const SIDE = 40, LIMIT = 30;

export function searchIn<T extends Searchable>(chats: T[], q: string): { chat: T; snippet: string }[] {
  const needle = q.trim().toLowerCase();
  if (needle.length < 2) return [];
  const out: { chat: T; snippet: string; at: number }[] = [];
  for (const c of chats) {
    if (c.title.toLowerCase().includes(needle)) { out.push({ chat: c, snippet: "", at: c.updatedAt }); continue; } // 제목에 있으면 조각 없이
    for (const it of c.items) {
      if (it.k !== "user" && it.k !== "text") continue;
      const flat = it.text.replace(/\s+/g, " ");
      const i = flat.toLowerCase().indexOf(needle);
      if (i < 0) continue;
      const a = Math.max(0, i - SIDE), b = Math.min(flat.length, i + needle.length + SIDE);
      out.push({ chat: c, snippet: `${a ? "…" : ""}${flat.slice(a, b)}${b < flat.length ? "…" : ""}`, at: c.updatedAt });
      break; // 대화당 첫 곳만
    }
  }
  return out.sort((x, y) => y.at - x.at).slice(0, LIMIT).map(({ chat, snippet }) => ({ chat, snippet }));
}
