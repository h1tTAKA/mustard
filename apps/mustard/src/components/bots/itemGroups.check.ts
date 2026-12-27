// 할 일 묶음 점검(#1490): node src/components/bots/itemGroups.check.ts
import assert from "node:assert";
import type { BotItem } from "@/lib/crew/crewBotItems";
import { groupItems, groupOf, matches, snoozeTimes } from "./itemGroups.ts";

const it = (n: number, status: BotItem["status"], x: Partial<BotItem> = {}): BotItem => ({ n, title: `t${n}`, status, createdAt: 0, updatedAt: n, activity: [], ...x });
assert.strictEqual(groupOf(it(1, "needs-you"), 100), "needs");
assert.strictEqual(groupOf(it(1, "needs-you", { snoozedUntil: 200 }), 100), "snoozed");
assert.strictEqual(groupOf(it(1, "needs-you", { snoozedUntil: 100 }), 100), "needs", "때가 되면 돌아옴");
assert.strictEqual(groupOf(it(1, "done", { snoozedUntil: 200 }), 100), "closed", "끝난 건 미룸 아님");
const g = groupItems([it(1, "open"), it(2, "open"), it(3, "open", { snoozedUntil: 900 }), it(4, "waiting", { snoozedUntil: 500 }), it(5, "canceled")], 100);
assert.deepStrictEqual(g.open.map((x) => x.n), [2, 1]);
assert.deepStrictEqual(g.snoozed.map((x) => x.n), [4, 3], "먼저 돌아올 것부터");
assert.deepStrictEqual(g.closed.map((x) => x.n), [5]);
assert.ok(matches(it(12, "open"), "#1") && !matches(it(21, "open"), "#1"));
assert.ok(matches(it(1, "open", { title: "Fix DB migration" }), "db  fix") && !matches(it(1, "open", { title: "Fix DB" }), "db api"));
assert.ok(matches(it(1, "open", { activity: [{ at: 1, by: "bot", kind: "comment", text: "staging 실패" }] }), "실패"), "댓글도 찾음");
const day = (s: string) => new Date(s).getTime();
assert.deepStrictEqual(snoozeTimes(day("2026-12-27T10:00:00")).map((x) => x.key), ["later", "tomorrow"], "일요일 — 내일이 월요일");
const mon = snoozeTimes(day("2026-12-28T10:00:00"));
assert.strictEqual(mon.at(-1)!.at, day("2027-01-04T09:00:00"), "월요일이면 다음 주 월요일");
assert.strictEqual(snoozeTimes(day("2026-12-30T10:00:00")).at(-1)!.at, day("2027-01-04T09:00:00"));
console.log("itemGroups OK");
