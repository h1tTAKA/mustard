import assert from "node:assert";
import { putBack } from "./sendQueue.ts";
const ids = (q: { id: number }[]) => q.map((x) => x.id).join();
const rest = [{ id: 1 }, { id: 2 }];
const a = { id: -1, n: 1 }, b = { id: -2, n: 2 }, c = { id: -3, n: 3 };
assert.equal(ids(putBack(putBack(rest, a), b)), "-1,-2,1,2", "보낸 순서대로, 안 보낸 글보다 앞");
assert.equal(ids(putBack(putBack(rest, b), a)), "-1,-2,1,2", "나중 것이 먼저 실패해도 순서는 그대로");
assert.equal(ids(putBack([], a)), "-1");
assert.equal(ids(putBack(putBack(putBack([], c), a), b)), "-1,-2,-3");
// 끊긴 채 A를 다시 보냈다가 또 실패 — 처음 순번을 그대로 쓰면 제자리(새 순번이면 B 뒤로 감)
const q = putBack(putBack(rest, a), b);
assert.equal(ids(putBack(q.slice(1), q[0] as typeof a)), "-1,-2,1,2", "다시 보내기가 실패해도 순서는 그대로");
console.log("ok sendQueue");
