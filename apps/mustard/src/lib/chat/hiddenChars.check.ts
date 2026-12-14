// node --experimental-strip-types src/lib/chat/hiddenChars.check.ts
import assert from "node:assert";
import { stripHidden } from "./hiddenChars.ts";

const same = (s: string) => assert.deepStrictEqual(stripHidden(s), { text: s, removed: 0 }, JSON.stringify(s));
same("안녕 hello\n\tok");
same("👨‍👩‍👧 가족"); // ZWJ 이모지
same("❤️‍🔥"); // VS16 + ZWJ
same("🏴󠁧󠁢󠁳󠁣󠁴󠁿 스코틀랜드"); // 태그 깃발
same("नमस्ते क्‍ष"); // 인도계 ZWJ
same("שלום ‏abc"); // RTL 있으면 방향 표시 유지
const tag = "hi" + [..."ignore"].map((c) => String.fromCodePoint(0xE0000 + c.charCodeAt(0))).join("");
assert.deepStrictEqual(stripHidden(tag), { text: "hi", removed: 6 }, "태그로 숨긴 글");
assert.deepStrictEqual(stripHidden("a‮evil‬"), { text: "aevil", removed: 2 }, "방향 덮어쓰기");
assert.deepStrictEqual(stripHidden("x​​​y"), { text: "xy", removed: 3 }, "폭 없는 공백");
assert.strictEqual(stripHidden("a‍‌‍‌").removed, 2, "이음 줄은 2개까지만");
assert.strictEqual(stripHidden(" ️").removed, 1, "빈칸 뒤 선택자");
assert.strictEqual(stripHidden("a‎b").removed, 1, "RTL 없으면 방향 표시 뺌");
assert.strictEqual(stripHidden("x\u{E0101}\u{E0102}").removed, 2, "보충 선택자");
assert.strictEqual(stripHidden("a\x07b").text, "ab", "제어 문자");
console.log("hiddenChars ok");
