// crewBotGroups 점검 — MUSTARD_CREW_DIR=<임시> MUSTARD_BOTS_DIR=<임시> node --experimental-strip-types src/lib/crew/crewBotGroups.check.ts
import assert from "node:assert";
import { applyGroupOp, appendReply, getGroup, listGroups, mentioned, postOwner, MSGS_KEEP } from "./crewBotGroups.ts";
import { endRequest, sendRequest, takeRequestHeader } from "./crewBotRequests.ts";
import { applyBotOp, botHome } from "./crewBots.ts";
import { allLocaleValues } from "@mustard/core/messages";

assert.ok(process.env.MUSTARD_CREW_DIR && process.env.MUSTARD_BOTS_DIR, "임시 디렉터리 둘 다 필수(실 데이터 보호)");
const made = (name: string) => applyBotOp({ op: "create", name, mission: "m" }).find((x) => x.name === name)!.id;
const rel = made("Release"), relBot = made("Release Bot"), rev = made("Review Bot");

// 멘션 — 긴 이름부터, id로도, 코드·인용 안은 아님
const M = [{ id: rel, names: ["Release"] }, { id: relBot, names: ["Release Bot"] }, { id: rev, names: ["Review Bot"] }];
assert.deepStrictEqual(mentioned("@Release Bot 이번 주 괜찮아?", M), [relBot], "긴 이름 먼저 — 짧은 이름이 같은 자리를 또 잡지 않음");
assert.deepStrictEqual(mentioned("@release, @review bot!", M), [rev, rel].sort((a) => (a === rev ? -1 : 1)), "대소문자·뒤 문장부호");
assert.deepStrictEqual(mentioned(`\`@Release\` 그리고\n> @Review Bot 인용\n\`\`\`\n@Release Bot\n\`\`\``, M), [], "코드·인용 안은 멘션 아님");
assert.deepStrictEqual(mentioned(`@${rev} 봐줘`, M), [rev], "id로도");
assert.deepStrictEqual(mentioned("me@Releaser.com", M), [], "더 긴 단어 안은 아님");
assert.deepStrictEqual(mentioned("@Review Bot한테 물어봐", M), [rev], "이름 뒤 한글 조사");

// 만들기·검사
assert.throws(() => applyGroupOp({ op: "create", name: "x", bots: [rel] }), /at least 2/);
assert.throws(() => applyGroupOp({ op: "create", name: " ", bots: [rel, rev] }), /name/);
const g = applyGroupOp({ op: "create", name: " 출시 준비 ", bots: [rel, rev, "ghost"] }, 1)!;
assert.ok(g.name === "출시 준비" && g.bots.length === 2 && g.reply === "mention");

assert.deepStrictEqual(mentioned("me@Release 로", M), [], "메일 주소 꼴은 아님");
assert.deepStrictEqual(mentioned("저기@Release 봐줘", M), [rel], "한글 바로 뒤는 부름");
assert.deepStrictEqual(mentioned("@Same 둘 다", [{ id: "a", names: ["Same"] }, { id: "b", names: ["Same"] }]), ["a", "b"], "같은 이름이면 같이");
{ // 내장 봇 — 이름이 비어 있어 화면엔 번역 이름. 그 이름으로 불러도 답해야 함
  const docs = applyBotOp({ op: "install", catalog: "doc-writer" }).find((x) => x.id === "doc-writer")!;
  assert.equal(docs.name, "", "전제: 내장 봇은 이름이 빔");
  const g2 = applyGroupOp({ op: "create", name: "내장", bots: ["doc-writer", rel], reply: "mention" })!;
  for (const n of allLocaleValues("crew.role.doc-writer")) assert.deepStrictEqual(postOwner(g2.id, `@${n} 봐줘`).targets, ["doc-writer"], n);
  applyGroupOp({ op: "delete", id: g2.id }); applyBotOp({ op: "uninstall", id: "doc-writer" });
}
// 글 — mention이면 부른 봇만, 없으면 아무도. all이면 전부
let p = postOwner(g.id, "안녕", 2);
assert.deepStrictEqual(p.targets, [], "mention 방식 + 안 부름 = 답 없음");
p = postOwner(g.id, "@Review Bot 리뷰 남았어?", 3);
assert.deepStrictEqual(p.targets, [rev]);
assert.strictEqual(p.context.length, 1, "앞 글이 맥락으로");
applyGroupOp({ op: "update", id: g.id, reply: "all" }, 4);
assert.deepStrictEqual(postOwner(g.id, "다들 어때", 5).targets.sort(), [rel, rev].sort());

// 요청 — 보낸이 그룹, 그룹마다 따로 셈, 답 붙이기
const r = sendRequest({ to: rev, from: { group: g.id, groupName: g.name }, kind: "question", text: "x" }, 6);
assert.ok("group" in r.from && r.from.name === "출시 준비");
assert.throws(() => sendRequest({ to: rev, from: { group: g.id, groupName: g.name }, kind: "question", text: "y" }, 7), /still running/, "같은 그룹→봇은 진행 중 1개");
assert.ok(sendRequest({ to: rev, from: { bot: rel }, kind: "question", text: "z" }, 8), "다른 보낸이는 따로");
appendReply(g.id, rev, "남은 PR 2개", 9);
assert.strictEqual(getGroup(g.id)!.msgs.at(-1)!.from, rev);
assert.ok(!takeRequestHeader(botHome(rel)), "그룹 요청은 보낸 봇 머리말에 안 실림(보낸 봇 없음)");
endRequest(rev, r.id, "done", { result: "그룹 답" }, 9);
assert.ok(!takeRequestHeader(botHome(rev))?.text.includes("그룹 답"), "그룹 답은 받은 봇 머리말에도 안 실림(그룹 방에 있음)");

// 지운 봇은 멤버에서 빠짐, 글은 200개까지
applyBotOp({ op: "delete", id: rel });
assert.deepStrictEqual(listGroups()[0].bots, [rev]);
for (let i = 0; i < MSGS_KEEP + 5; i++) appendReply(g.id, rev, `m${i}`, 10 + i);
assert.strictEqual(getGroup(g.id)!.msgs.length, MSGS_KEEP);
applyGroupOp({ op: "delete", id: g.id });
assert.strictEqual(listGroups().length, 0);
console.log("crewBotGroups OK");
