// crewBotActivity 점검(#1488) — 마지막 말 한 줄, 답을 기다리는 카드
import assert from "node:assert/strict";
import { lastLine, pendingAsks } from "./crewBotActivity.ts";
import type { ChatItem } from "../chat/chatTimeline.ts";

const L = (...items: unknown[]) => lastLine(items as ChatItem[]);
assert.equal(L(), undefined);
assert.deepEqual(L({ k: "user", text: "해 줘" }, { k: "tool", id: "1", name: "Bash" }), { text: "해 줘", me: true }, "도구 줄은 건너뜀");
assert.deepEqual(L({ k: "text", text: "## 끝\n1. **하나** — `x.ts`\n- [링크](http://a)" }, { k: "done" }), { text: "끝 하나 — x.ts 링크", me: false });
assert.deepEqual(L({ k: "text", text: "답" }, { k: "user", text: "[Mustard: your owner commented]\n글" }), { text: "답", me: false }, "앱이 넣은 글은 건너뜀");
assert.deepEqual(L({ k: "text", text: "앞" }, { k: "text", text: "```js\ncode\n```" }), { text: "앞", me: false }, "코드만 있으면 그 앞 말");
assert.equal(L({ k: "text", text: "가".repeat(500) })!.text.length, 141);
assert.equal(L({ k: "text", text: "snake_case_name 3 * 4 _기울임_ **굵게**" })!.text, "snake_case_name 3 * 4 기울임 굵게", "이름 속 밑줄·곱하기는 그대로");
assert.deepEqual(pendingAsks("c", "제목", "automation", [{ k: "perm", id: "1", tool: "Bash", input: "", state: "pending" }, { k: "perm", id: "2", tool: "X", input: "", state: "allowed" }, { k: "perm", id: "3", tool: "Q", input: "", state: "pending", kind: "question" }]),
  [{ chatId: "c", title: "제목", tool: "Bash", origin: "automation" }, { chatId: "c", title: "제목", tool: "Q", kind: "question", origin: "automation" }]);
const t0 = Date.now(); L({ k: "text", text: `a${"_".repeat(200_000)}b` }, { k: "text", text: `${"[".repeat(200_000)}` });
assert.ok(Date.now() - t0 < 1000, "긴 글에도 안 느려짐");
console.log("crewBotActivity ok");
