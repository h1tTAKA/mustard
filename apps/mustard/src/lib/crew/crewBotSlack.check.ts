// crewBotSlack 점검 — MUSTARD_CREW_DIR=<임시> MUSTARD_BOTS_DIR=<임시> node --experimental-strip-types src/lib/crew/crewBotSlack.check.ts
import assert from "node:assert";
import { markOut, pendingOut, pickBot, queueOut, setAllow, setDefaultBot, slackAllowed, slackConfig, splitParts } from "./crewBotSlack.ts";
import { endRequest, sendRequest, takeRequestHeader } from "./crewBotRequests.ts";
import { applyBotOp, botHome } from "./crewBots.ts";

assert.ok(process.env.MUSTARD_CREW_DIR && process.env.MUSTARD_BOTS_DIR, "임시 디렉터리 둘 다 필수(실 데이터 보호)");
const made = (name: string) => applyBotOp({ op: "create", name, mission: "m" }).find((x) => x.name === name)!.id;
const rev = made("Review Bot"), rel = made("Release");
const B = [{ id: rev, name: "Review Bot" }, { id: rel, name: "Release" }];

// 봇 고르기 — 맨 앞 이름(긴 것부터·@·조사), 없으면 기본 봇, 기본도 없으면 null
assert.deepStrictEqual(pickBot("review bot, PR 12 봐 줘", B, null), { bot: rev, text: "PR 12 봐 줘" });
assert.deepStrictEqual(pickBot("@Release 언제 나가?", B, rev), { bot: rel, text: "언제 나가?" });
assert.strictEqual(pickBot("Release로그 보여줘", B, null), null, "이름 뒤 한글은 이름 아님");
assert.deepStrictEqual(pickBot("Releaser notes", B, rev), { bot: rev, text: "Releaser notes" }, "더 긴 단어는 이름 아님 → 기본 봇");
assert.strictEqual(pickBot("hi", B, null), null);
assert.deepStrictEqual(pickBot("Review Bot", B, null), { bot: rev, text: "Review Bot" }, "이름만이면 글은 그대로");

// #1453 긴 답은 여러 조각(줄바꿈에서), 너무 길면 끝에 잘렸다고
{
  const long = Array.from({ length: 300 }, (_, i) => `줄 ${i} ${"x".repeat(30)}`).join("\n");
  const ps = splitParts(long);
  assert.ok(ps.length > 1 && ps.every((p) => p.length <= 3900), "조각마다 3900자 이하");
  assert.strictEqual(ps.join("\n"), long, "줄바꿈에서 나눠 합치면 원래 글");
  assert.deepStrictEqual(splitParts("짧음"), ["짧음"]);
  const huge = splitParts("y".repeat(50_000));
  assert.ok(huge.length === 10 && /chars cut\)$/.test(huge[9]), "10조각 넘으면 잘렸다고 적음");
  const emo = splitParts("a".repeat(3899) + "😀" + "b".repeat(10));
  assert.ok(!/[\uD800-\uDBFF]$/.test(emo[0]) && emo.join("") === "a".repeat(3899) + "😀" + "b".repeat(10), "이모지를 반으로 안 자름");
}

// 설정 — 없는 봇은 거절, 지운 봇이면 없음
assert.throws(() => setDefaultBot("ghost"), /not a bot/);
setDefaultBot(rel);
assert.strictEqual(slackConfig().defaultBot, rel);
applyBotOp({ op: "delete", id: rel });
assert.strictEqual(slackConfig().defaultBot, null, "지운 봇은 기본 아님");

// #1477 물을 수 있는 사람 — 비면 누구나, 형식 틀리면 거절, 기본 봇과 서로 안 지움
assert.ok(slackAllowed("U0AAA"), "비면 누구나");
assert.throws(() => setAllow(["U0AAA", "bob"]), /member ids/);
assert.throws(() => setAllow("U0AAA"), /member ids/);
setAllow(["U0AAA", "W0BBB", "U0AAA"]);
assert.deepStrictEqual(slackConfig().allow, ["U0AAA", "W0BBB"], "겹침 뺌");
assert.ok(slackAllowed("W0BBB") && !slackAllowed("U0CCC"));
setDefaultBot(null);
assert.deepStrictEqual(slackConfig().allow, ["U0AAA", "W0BBB"], "기본 봇 바꿔도 목록 유지");
setAllow([]);
assert.ok(slackAllowed("U0CCC"), "다시 비우면 누구나");

// 보낼 함 — 보낸 것 지움, 3번 실패하면 버림
queueOut("C9", "9.9", "ok\ntoken ghp_abcdefghijklmnopqrstuvwxyz0123\nend");
assert.ok(!pendingOut()[0].text.includes("ghp_") && pendingOut()[0].text.includes("end"), "비밀 줄은 빼고 보냄");
markOut([pendingOut()[0].id], []);
queueOut("C1", "1.2", "답 1"); queueOut("C1", "1.3", "답 2");
const [a, b] = pendingOut();
markOut([a.id], [b.id]); markOut([], [b.id]);
assert.deepStrictEqual(pendingOut().map((x) => [x.text, x.tries]), [["답 2", 2]]);
markOut([], [b.id]);
assert.strictEqual(pendingOut().length, 0, "3번 실패하면 버림");

// 요청 — 보낸이 Slack, 같은 사람·채널 진행 중 1개, 머리말엔 안 실림
const r = sendRequest({ to: rev, from: { slack: { key: "C1/U1", name: "Slack U1", channel: "C1", thread: "1.2" } }, kind: "question", text: "x" }, 1);
assert.ok("slack" in r.from && r.from.thread === "1.2");
assert.throws(() => sendRequest({ to: rev, from: { slack: { key: "C1/U1", name: "Slack U1", channel: "C1", thread: "1.5" } }, kind: "question", text: "y" }, 2), /still running/);
assert.ok(sendRequest({ to: rev, from: { slack: { key: "C1/U2", name: "Slack U2", channel: "C1", thread: "1.6" } }, kind: "question", text: "z" }, 3), "다른 사람은 따로");
endRequest(rev, r.id, "done", { result: "slack 답" }, 4);
assert.ok(!takeRequestHeader(botHome(rev))?.text.includes("slack 답"), "Slack 답은 머리말에 안 실림(스레드에 있음)");
console.log("crewBotSlack OK");
