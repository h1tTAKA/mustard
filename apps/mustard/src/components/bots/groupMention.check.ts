// 그룹 방 @ 고르기 점검
import assert from "node:assert";
import { insertMention, mentionAt } from "./groupMention.ts";
const B = [{ name: "문서 담당" }, { name: "문의 정리" }, { name: "PR 리뷰어" }];
const at = (s: string, c = s.length) => mentionAt(s, c, B)?.list.map((b) => b.name).join("|") ?? "";
assert.equal(at("@"), "문서 담당|문의 정리|PR 리뷰어");
assert.equal(at("안녕 @문"), "문서 담당|문의 정리");
assert.equal(at("@문서 담"), "문서 담당", "이름 속 빈칸");
assert.equal(at("@pr"), "PR 리뷰어");
assert.equal(at("@문서 담당 "), "", "다 골랐으면 닫힘");
assert.equal(at("a@p"), "", "메일 주소");
assert.equal(at(""), "");
assert.equal(at("@문 뒤", 2), "문서 담당|문의 정리", "커서 앞만");
assert.deepEqual(insertMention("야 @문 해줘", 2, 4, "문서 담당"), { text: "야 @문서 담당 해줘", caret: 9 });
console.log("groupMention OK");
