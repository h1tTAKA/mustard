// node electron/term-buffer.test.cjs
const assert = require("node:assert");
const { trimBuffer } = require("./term-buffer.cjs");
assert.strictEqual(trimBuffer("abc", 10), "abc");
// 시퀀스 중간에서 잘리면 다음 줄부터
assert.strictEqual(trimBuffer("xx\x1b[2;41;31mred\nnext", 12), "next");
// 줄바꿈이 없으면 다음 ESC부터
assert.strictEqual(trimBuffer("\x1b[2;41;31mabc\x1b[0mtail", 12), "\x1b[0mtail");
// 경계가 없으면 서로게이트 반쪽만 뗌
assert.strictEqual(trimBuffer("a😀bc", 3), "bc");
console.log("term-buffer ok");
