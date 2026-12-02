// 대화 본문 검색(#1436 H15) — 제목·주인 글·답 글에서 글자 그대로(대소문자 무시) 찾기. 찾은 곳 앞뒤 40자를 조각으로. node 모듈 없음(점검하기 쉽게).
import type { ChatItem } from "./chatTimeline";

export type Searchable = { id: string; title: string; updatedAt: number; items: ChatItem[] };
const SIDE = 40, LIMIT = 30;

export function searchIn<T extends Searchable>(chats: T[], q: string): { chat: T; snippet: string }[] {
  const needle = q.trim().toLowerCase();
  if (needle.length < 2) return [];
  const re = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"), "iu"); // 원문에서 위치 찾기(소문자로 바꾸면 길이가 달라지는 글자 때문, 리뷰)
  const out: { chat: T; snippet: string; at: number }[] = [];
  for (const c of chats) {
    if (c.title.toLowerCase().includes(needle)) { out.push({ chat: c, snippet: "", at: c.updatedAt }); continue; } // 제목에 있으면 조각 없이
    for (const it of c.items) {
      if (it.k !== "user" && it.k !== "text") continue;
      const m = re.exec(it.text); // 없으면 다듬지 않고 넘어감(리뷰)
      if (!m) continue;
      const flat = it.text.replace(/\s+/g, " ");
      const hit = re.exec(flat);
      if (!hit) continue;
      const i = hit.index, a = Math.max(0, i - SIDE), b = Math.min(flat.length, i + hit[0].length + SIDE);
      out.push({ chat: c, snippet: `${a ? "…" : ""}${flat.slice(a, b)}${b < flat.length ? "…" : ""}`, at: c.updatedAt });
      break; // 대화당 첫 곳만
    }
  }
  return out.sort((x, y) => y.at - x.at).slice(0, LIMIT).map(({ chat, snippet }) => ({ chat, snippet }));
}
