// crewBotRequests 점검 — MUSTARD_CREW_DIR=<임시> MUSTARD_BOTS_DIR=<임시> node --experimental-strip-types src/lib/crew/crewBotRequests.check.ts
import assert from "node:assert";
import { endRequest, listRequests, sendRequest, sentBy, takeRequestHeader, BOT_PER_HOUR } from "./crewBotRequests.ts";
import { applyBotOp, botHome } from "./crewBots.ts";

assert.ok(process.env.MUSTARD_CREW_DIR && process.env.MUSTARD_BOTS_DIR, "임시 디렉터리 둘 다 필수(실 데이터 보호)");
const made = (name: string) => applyBotOp({ op: "create", name, mission: "m" }).find((x) => x.name === name)!.id;
const a = made("Review Bot"), b = made("Release Bot");
const now = 1_800_000_000_000;

// 검사
assert.throws(() => sendRequest({ to: "nope", from: { bot: a }, kind: "question", text: "x" }, now), /no bot/);
assert.throws(() => sendRequest({ to: a, from: { bot: a }, kind: "question", text: "x" }, now), /that is you/);
assert.throws(() => sendRequest({ to: b, from: { bot: a }, kind: "ask", text: "x" }, now), /kind/);
assert.throws(() => sendRequest({ to: b, from: { bot: a }, kind: "question", text: "  " }, now), /empty/);
assert.throws(() => sendRequest({ to: b, from: { bot: a }, kind: "question", text: "x".repeat(4001) }, now), /at most/);
assert.throws(() => sendRequest({ to: b, from: {}, kind: "question", text: "x" }, now), /unknown sender/);

// 이름으로도 부름, 같은 쌍 진행 중이면 거절, status는 바로 끝
const q = sendRequest({ to: "release bot", from: { bot: a }, kind: "question", text: "when is the release?" }, now);
assert.ok(q.to === b && q.status === "running" && q.from.name === "Review Bot");
assert.throws(() => sendRequest({ to: b, from: { bot: a }, kind: "handoff", text: "y" }, now + 1), /still running/);
const st = sendRequest({ to: b, from: { bot: a }, kind: "status", text: "PR 12 merged" }, now + 2);
assert.ok(st.status === "done");
const t = sendRequest({ to: b, from: { term: "/work/app" }, kind: "handoff", text: "ship it" }, now + 3);
assert.ok(t.from.name === "terminal (app)" && listRequests(b).length === 3);

// 머리말 — 받은 쪽: 알림(답한 건 아직 실행 중이라 없음)
const h = takeRequestHeader(botHome(b), now + 4)!;
assert.ok(h.text.includes("PR 12 merged") && !h.text.includes("when is the release"), h.text);
assert.strictEqual(takeRequestHeader(botHome(b), now + 4), null, "보내는 중엔 다시 안 실림");
h.mark();
assert.strictEqual(takeRequestHeader(botHome(b), now + 5), null, "실은 건 다시 안 실림");

// 끝 — 두 번 끝내지 않음, 보낸 봇은 답을 머리말로, 받은 봇은 "답함"으로
assert.ok(endRequest(b, q.id, "done", { result: "Friday 15:00" }, now + 10));
assert.strictEqual(endRequest(b, q.id, "failed", {}, now + 11), null);
const ha = takeRequestHeader(botHome(a), now + 12)!;
assert.ok(ha.text.includes("\"Release Bot\" on your question") && ha.text.includes("Friday 15:00"), ha.text);
ha.release();
assert.ok(takeRequestHeader(botHome(a), now + 12), "release면 다음에 다시");
const hb = takeRequestHeader(botHome(b), now + 12)!;
assert.ok(hb.text.includes("you answered \"Review Bot\"'s question"), hb.text);
assert.ok(!takeRequestHeader(botHome(b), now + 12), "같은 것 두 번 안 실음");

// 내가 보낸 것
assert.deepStrictEqual(sentBy({ bot: a }).map((r) => r.id), [st.id, q.id]);
assert.deepStrictEqual(sentBy({ term: "/work/app" }).map((r) => [r.id, r.toName]), [[t.id, "Release Bot"]]);

// 폭주 막기 — 봇에게서 한 시간 6개
for (let i = 0; i < BOT_PER_HOUR - 2; i++) sendRequest({ to: b, from: { bot: a }, kind: "status", text: `s${i}` }, now + 20 + i);
assert.throws(() => sendRequest({ to: b, from: { bot: a }, kind: "status", text: "too many" }, now + 30), /paused/);
assert.ok(sendRequest({ to: b, from: { bot: a }, kind: "status", text: "later" }, now + 3600_000 + 30), "한 시간 지나면 다시");
assert.ok(sendRequest({ to: a, from: { bot: b }, kind: "status", text: "other way" }, now + 30), "받는 봇마다 따로 셈");
const c = made("Docs Bot");
assert.ok(sendRequest({ to: b, from: { bot: c }, kind: "status", text: "from c" }, now + 31), "보낸이마다 따로 셈");

// 오래된 것 밀어내기 — 진행 중·안 전한 답은 남김
const run = sendRequest({ to: c, from: { term: "/t" }, kind: "question", text: "keep me" }, now);
for (let i = 0; i < 150; i++) sendRequest({ to: c, from: { term: `/t${i}` }, kind: "status", text: `n${i}` }, now - 10 * 3600_000 + i * 120_000); // 10~5시간 전, 2분 간격(한 시간 전체 상한 안)
assert.throws(() => { for (let i = 0; i < 61; i++) sendRequest({ to: a, from: { term: `/flood${i}` }, kind: "status", text: "f" }, now + i); }, /60 requests this hour/, "받는 봇 한 시간 전체 상한");
let ids = listRequests(c).map((r) => r.id);
assert.ok(ids.includes(run.id) && ids.length === 151, "전 안 된 알림·진행 중은 안 밀림");
takeRequestHeader(botHome(c), now + 200)!.mark();
sendRequest({ to: c, from: { term: "/u" }, kind: "status", text: "new" }, now + 201);
assert.strictEqual(listRequests(c).length, 100, "한 시간 지난 전한 것부터 밀어 100개(진행 중 남음)");
sendRequest({ to: c, from: { term: "/v" }, kind: "status", text: "later" }, now + 3600_000 + 300);
ids = listRequests(c).map((r) => r.id);
assert.ok(ids.includes(run.id) && ids.length === 100, "한 시간 지난 전한 것부터 밀어 100개");

// #1488 멈춘 봇 — 이름으로 불러도 거절, 알림·주인의 그룹 글은 받음, 다시 시작하면 받음
const p = made("Quiet Bot");
applyBotOp({ op: "pause", id: p, on: true });
assert.throws(() => sendRequest({ to: "quiet bot", from: { bot: a }, kind: "question", text: "x" }, now), /paused by its owner/);
assert.throws(() => sendRequest({ to: p, from: { slack: { key: "C/U", name: "Slack U", channel: "C", thread: "1" } }, kind: "question", text: "x" }, now), /paused by its owner/);
sendRequest({ to: p, from: { term: "/t" }, kind: "status", text: "fyi" }, now);
sendRequest({ to: p, from: { group: "g-1" }, kind: "question", text: "주인 글" }, now);
applyBotOp({ op: "pause", id: p, on: false });
assert.ok(sendRequest({ to: p, from: { term: "/t" }, kind: "question", text: "x" }, now + 1).status === "running");
console.log("crewBotRequests OK");
