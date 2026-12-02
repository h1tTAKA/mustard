// chatSearch 점검 — node --experimental-strip-types src/lib/chat/chatSearch.check.ts
import assert from "node:assert";
import { searchIn } from "./chatSearch.ts";

const c = (id: string, title: string, at: number, texts: [string, string][]) => ({ id, title, updatedAt: at, items: texts.map(([k, text]) => ({ k, text })) as never });
const chats = [
  c("a", "아침 점검", 1, [["user", "지난주 릴리스 노트 정리해 줘"], ["text", "릴리스 노트를 정리했어요"]]),
  c("b", "Release plan", 3, [["user", "hi"]]),
  c("c", "기타", 2, [["tool" as never, "릴리스"], ["text", "x".repeat(100) + " 릴리스 일정은 금요일 " + "y".repeat(100)]]),
];
assert.deepStrictEqual(searchIn(chats, "릴"), [], "1글자는 안 찾음");
const r = searchIn(chats, "릴리스");
assert.deepStrictEqual(r.map((x) => x.chat.id), ["c", "a"], "최근 순, 도구 줄은 안 봄");
assert.ok(r[0].snippet.startsWith("…") && r[0].snippet.endsWith("…") && r[0].snippet.includes("릴리스 일정은 금요일"), r[0].snippet);
assert.strictEqual(r[1].snippet, "지난주 릴리스 노트 정리해 줘", "대화당 첫 곳만");
assert.deepStrictEqual(searchIn(chats, "  RELEASE ").map((x) => [x.chat.id, x.snippet]), [["b", ""]], "제목·대소문자 무시");
assert.deepStrictEqual(searchIn(chats, "(.*"), [], "정규식 아님");
assert.ok(searchIn([c("d", "x", 1, [["text", "İ".repeat(60) + " abc 찾을말 def"]])], "찾을말")[0].snippet.includes("찾을말"), "소문자 길이 다른 글자 앞에서도 조각 맞음(40자보다 길게 — 짧으면 옛 코드도 통과)");
assert.deepStrictEqual(searchIn([c("e", "빈 대화 제목", 1, [])], "대화 제목").map((x) => x.chat.id), ["e"], "글 없어도 제목은 찾음");
console.log("chatSearch OK");
