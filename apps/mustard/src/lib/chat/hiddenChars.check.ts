// node --experimental-strip-types src/lib/chat/hiddenChars.check.ts
// 숨은 문자는 소스에 그대로 두지 않고 \u 이스케이프로(파일 자체에 숨은 문자가 없게)
import assert from "node:assert";
import { stripHidden } from "./hiddenChars.ts";

const same = (s: string) => assert.deepStrictEqual(stripHidden(s), { text: s, removed: 0 }, JSON.stringify(s));
same("안녕 hello\n\tok");
same("\u{1F468}\u200D\u{1F469}\u200D\u{1F467} 가족"); // ZWJ 이모지
same("\u2764\uFE0F\u200D\u{1F525}"); // VS16 + ZWJ
same("\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} 스코틀랜드"); // 태그 깃발
same("\u0928\u092E\u0938\u094D\u0924\u0947 \u0915\u094D\u200D\u0937"); // 인도계 ZWJ
same("\u05E9\u05DC\u05D5\u05DD \u200Fabc"); // RTL 있으면 방향 표시 유지
same("#\uFE0F\u20E3 1\uFE0F\u20E3"); // 키캡
same("\u3164\n\u3164"); // 한글 채움 문자
same("\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645"); // 페르시아 ZWNJ
const tag = "hi" + [..."ignore"].map((c) => String.fromCodePoint(0xE0000 + c.charCodeAt(0))).join("");
assert.deepStrictEqual(stripHidden(tag), { text: "hi", removed: 6 }, "태그로 숨긴 글");
assert.deepStrictEqual(stripHidden("a\u202Eevil\u202C"), { text: "aevil", removed: 2 }, "방향 덮어쓰기");
assert.deepStrictEqual(stripHidden("x\u200B\u200B\u200By"), { text: "xy", removed: 3 }, "폭 없는 공백");
assert.strictEqual(stripHidden("a\u200D\u200C\u200D\u200Cb").removed, 3, "이음 줄은 보이는 글자 사이 하나만");
assert.strictEqual(stripHidden("a\uFE01b\uFE02").removed, 2, "이모지 아닌 글자 뒤 선택자");
assert.strictEqual(stripHidden("7\uFE01x").removed, 1, "키캡 아닌 숫자 뒤 선택자");
assert.strictEqual(stripHidden(" \uFE0F").removed, 1, "빈칸 뒤 선택자");
assert.strictEqual(stripHidden("a\u200Eb").removed, 1, "RTL 없으면 방향 표시 뺌");
assert.strictEqual(stripHidden("x\u{E0101}\u{E0102}").removed, 2, "보충 선택자");
assert.strictEqual(stripHidden("a\x07b").text, "ab", "제어 문자");
console.log("hiddenChars ok");
