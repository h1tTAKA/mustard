// activityHub 점검(#1486) — 레포 수와 상관없이 연결은 하나, 레포별로 나눔, 늦게 붙어도 최근 것을 받음, 다 떠나면 닫음
import assert from "node:assert/strict";
import { makeActivityHub } from "./activityHub.ts";

type S = { onopen: (() => void) | null; onerror: (() => void) | null; onmessage: ((m: { data: string }) => void) | null; close: () => void; closed: boolean; readyState?: number };
const made: S[] = [];
const join = makeActivityHub(() => { const s: S = { onopen: null, onerror: null, onmessage: null, closed: false, close() { this.closed = true; } }; made.push(s); return s; }, 5);
const sub = (root: string) => { const got: string[] = []; const st = { up: 0, down: 0 }; return { got, st, off: join({ root, onEvent: (e) => got.push(e.target), onUp: () => st.up++, onDown: () => st.down++ }) }; };
const send = (s: S, root: string, target: string) => s.onmessage!({ data: JSON.stringify({ root, target, tool: "Edit", kind: "edit", isError: false, ts: 1 }) });

const a = sub("/r/a"), b = sub("/r/b");
assert.equal(made.length, 1, "레포 둘이어도 연결 하나");
made[0].onopen!();
assert.deepEqual([a.st.up, b.st.up], [1, 1]);
send(made[0], "/r/a", "x"); send(made[0], "/r/b/sub", "y"); made[0].onmessage!({ data: "깨진 글" });
assert.deepEqual([a.got, b.got], [["x"], ["y"]], "레포별로(하위 폴더 포함) 나눔");

const late = sub("/r/a");
assert.equal(made.length, 1);
assert.deepEqual([late.st.up, late.got], [1, ["x"]], "늦게 붙은 레포도 최근 것을 받음");

made[0].onerror!();
assert.equal(a.st.down, 1);
const during = sub("/r/a");
assert.deepEqual([during.st.up, during.got], [0, []], "끊긴 동안 붙으면 기다림");
made[0].onopen!(); send(made[0], "/r/a", "x");
assert.deepEqual(during.got, ["x"], "다시 이어지면 서버 재생을 받음");
const again = sub("/r/a");
assert.deepEqual(again.got, ["x"], "다시 이어져도 같은 것이 두 번 쌓이지 않음");

for (const s of [a, b, late, during]) s.off();
assert.equal(made[0].closed, false);
again.off();
assert.equal(made[0].closed, true, "다 떠나면 닫음");
const next = sub("/r/a");
assert.equal(made.length, 2, "다시 오면 새로 엶");
made[1].readyState = 2; made[1].onerror!(); // 브라우저가 포기한 연결
await new Promise((r) => setTimeout(r, 20));
assert.equal(made.length, 3, "포기한 연결은 새로 엶");
made[2].onopen!(); send(made[2], "/r/a", "z");
assert.deepEqual(next.got, ["z"]);
next.off();
console.log("activityHub ok");
