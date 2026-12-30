// worksIn 점검(#1343) — node --experimental-strip-types src/lib/chat/chatBusy.check.ts
import assert from "node:assert";
import { worksIn } from "./chatBusy.ts";

const c = (cwd: string, busy: boolean, size = 0, starting?: unknown) => ({ cwd, tl: { busy }, pending: { size }, starting });
assert.ok(worksIn(c("/ws/r/feat", true), "/ws/r/feat"));
assert.ok(worksIn(c("/ws/r/feat/sub", true), "/ws/r/feat"));
assert.ok(!worksIn(c("/ws/r/feat-2", true), "/ws/r/feat"), "앞부분만 같은 폴더");
assert.ok(!worksIn(c("/ws/r/feat", false), "/ws/r/feat"));
assert.ok(worksIn(c("/ws/r/feat", false, 1), "/ws/r/feat"), "권한·답을 기다리는 중");
assert.ok(worksIn(c("/ws/r/feat", false, 0, Promise.resolve()), "/ws/r/feat"), "에이전트를 띄우는 중");
console.log("chatBusy.check ok");
