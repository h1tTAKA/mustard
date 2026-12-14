// node --experimental-strip-types src/lib/chat/hiddenChars.check.ts
// 숨은 문자는 소스에 그대로 두지 않고 \u 이스케이프로(파일 자체에 숨은 문자가 없게)
import assert from "node:assert";
import { stripHidden } from "./hiddenChars.ts";

const same = (s: string) => assert.deepStrictEqual(stripHidden(s), { text: s, removed: 0 }, JSON.stringify(s));
same("안녕 hello\n\tok");
same("\u{1F468}‍\u{1F469}‍\u{1F467} 가족"); // ZWJ 이모지
same("❤️‍\u{1F525}"); // VS16 + ZWJ
same("\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} 스코틀랜드"); // 태그 깃발
same("नमस्ते क्‍ष"); // 인도계 ZWJ
same("שלום ‏abc"); // RTL 있으면 방향 표시 유지
same("#️⃣ 1️⃣"); // 키캡
same("ㅤ\nㅤ"); // 한글 채움 문자
same("می‌خواهم"); // 페르시아 ZWNJ
const tag = "hi" + [..."ignore"].map((c) => String.fromCodePoint(0xE0000 + c.charCodeAt(0))).join("");
assert.deepStrictEqual(stripHidden(tag), { text: "hi", removed: 6 }, "태그로 숨긴 글");
assert.deepStrictEqual(stripHidden("a‮evil‬"), { text: "aevil", removed: 2 }, "방향 덮어쓰기");
assert.deepStrictEqual(stripHidden("x​​​y"), { text: "xy", removed: 3 }, "폭 없는 공백");
assert.strictEqual(stripHidden("a‍‌‍‌b").removed, 3, "이음 줄은 보이는 글자 사이 하나만");
assert.strictEqual(stripHidden("a︁b︂").removed, 2, "이모지 아닌 글자 뒤 선택자");
assert.strictEqual(stripHidden(" ️").removed, 1, "빈칸 뒤 선택자");
assert.strictEqual(stripHidden("a‎b").removed, 1, "RTL 없으면 방향 표시 뺌");
assert.strictEqual(stripHidden("x\u{E0101}\u{E0102}").removed, 2, "보충 선택자");
assert.strictEqual(stripHidden("a\x07b").text, "ab", "제어 문자");
console.log("hiddenChars ok");
