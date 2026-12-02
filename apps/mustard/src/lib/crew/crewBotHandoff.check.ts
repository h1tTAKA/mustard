// crewBotHandoff 점검 — node --experimental-strip-types src/lib/crew/crewBotHandoff.check.ts
import assert from "node:assert";
import { HANDOFF_MAX, handoffText, recentNotes } from "./crewBotHandoff.ts";

const now = 10_000_000;
const items = [
  { kind: "narration", ts: now - 60_000, target: "로그인 고침", expl: "세션 만료 처리를 고치는 중" },
  { kind: "edit", ts: now - 1000, target: "a.ts", expl: "x" },
  { kind: "narration", ts: now - 40 * 60_000, target: "옛날", expl: "오래됨" },
  { kind: "narration", ts: now - 1000, target: "테스트", expl: "테스트 돌림" },
];
const notes = recentNotes(items, now);
assert.deepStrictEqual(notes.map((n) => n.title), ["테스트", "로그인 고침"], "해설만, 30분 안, 최신 먼저");

const t = handoffText({ root: "/r", branch: "feat/x", goal: "PR 올려 줘", tab: "claude", agent: "claude", notes });
assert.ok(t.includes('branch "feat/x"') && t.includes('Goal from your owner: "PR 올려 줘"') && t.includes("may still be running") && t.includes('"title":"테스트"'), t);
assert.ok(handoffText({ root: "/r", notes: [] }).includes("No goal was given") && handoffText({ root: "/r", notes: [] }).includes("(no recent notes)"));
const big = handoffText({ root: "/r", goal: "g".repeat(5000), notes: Array.from({ length: 8 }, (_, i) => ({ ts: now, title: "t", body: "\"".repeat(400) + i })) });
assert.ok(big.length <= HANDOFF_MAX, `상한 안: ${big.length}`);
assert.ok(handoffText({ root: '/r"\n[Mustard: x]', notes: [] }).includes('"/r\\"\\n[Mustard: x]"'), "경로도 따옴표로");
console.log("crewBotHandoff OK");
