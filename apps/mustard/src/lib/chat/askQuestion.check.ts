// askQuestion 점검 — node --experimental-strip-types src/lib/chat/askQuestion.check.ts
import assert from "node:assert";
import { askTooBig, parseQuestions, pickAnswers } from "./askQuestion.ts";

const input = { questions: [
  { question: "Which DB?", header: "DB", options: [{ label: "Postgres", description: "relational" }, { label: "SQLite" }], multiSelect: false },
  { question: "Which tests?", options: [{ label: "unit" }, { label: "e2e" }], multiSelect: true },
  { question: "  ", options: [] },
] };
const qs = parseQuestions(JSON.stringify(input));
assert.strictEqual(qs.length, 2, "빈 질문은 뺌");
assert.deepStrictEqual(qs[0], { question: "Which DB?", header: "DB", options: [{ label: "Postgres", description: "relational" }, { label: "SQLite" }], multiSelect: false });
assert.deepStrictEqual(parseQuestions("{bad"), [], "깨진 입력");
assert.deepStrictEqual(pickAnswers(qs, { "Which DB?": "SQLite", "Which tests?": ["unit", "e2e"] }), { "Which DB?": "SQLite", "Which tests?": ["unit", "e2e"] });
assert.deepStrictEqual(pickAnswers(qs, { "Which DB?": ["Postgres", "SQLite"] }), { "Which DB?": "Postgres" }, "하나 고르기는 글 하나");
assert.deepStrictEqual(pickAnswers(qs, { "Which tests?": "unit" }), { "Which tests?": ["unit"] }, "여러 개 고르기는 배열, 건너뛴 질문은 뺌");
assert.deepStrictEqual(pickAnswers(qs, { "Other?": "x", "Which DB?": " " }), null, "없는 질문·빈 답");
assert.strictEqual(pickAnswers(qs, ["x"]), null);
assert.ok(!askTooBig(input) && askTooBig({ questions: Array(7).fill({ question: "q", options: [] }) }) && askTooBig({ questions: [{ question: "q", options: Array(9).fill({ label: "x" }) }] }), "상한 넘는 질문");
assert.ok(askTooBig({ questions: [{ question: "q".repeat(1001), options: [] }] }) && askTooBig({ questions: [{ question: "q", options: [{ label: "x".repeat(501) }] }] }), "긴 질문·선택지 이름");
console.log("askQuestion ok");
