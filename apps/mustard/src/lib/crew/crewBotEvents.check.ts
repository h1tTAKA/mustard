// crewBotEvents 점검 — node --experimental-strip-types src/lib/crew/crewBotEvents.check.ts (gh는 가짜, 파일 안 씀)
import assert from "node:assert";
import { fetchEvents, whyFailed, type EventWhen, type Runner } from "./crewBotEvents.ts";

const calls: string[][] = [];
const fake = (out: unknown): Runner => async (cmd, args) => { calls.push([cmd, ...args]); return JSON.stringify(out); };
const gh = (event: string, more: Partial<EventWhen> = {}) => ({ kind: "event", source: "github", repo: "o/r", event, ...more }) as EventWhen;

// 새 이슈 — id·제목·작성자, 본문 4000자
const iss = await fetchEvents(gh("issue_opened"), fake([{ number: 7, title: "Bug", body: "x".repeat(5000), url: "https://github.com/o/r/issues/7", author: { login: "ann" } }]));
assert.deepStrictEqual({ ...iss[0], text: iss[0].text.length }, { id: "i7", title: "#7 Bug", url: "https://github.com/o/r/issues/7", by: "ann", text: 4001 });
assert.deepStrictEqual(calls.at(-1)!.slice(0, 5), ["gh", "issue", "list", "-R", "o/r"]);
// PR — crew/ 브랜치 뺌
const prs = await fetchEvents(gh("pr_opened"), fake([{ number: 1, title: "a", headRefName: "crew/x" }, { number: 2, title: "b", headRefName: "feat" }]));
assert.deepStrictEqual(prs.map((p) => p.id), ["p2"]);
// CI — 실패만, 브랜치 넘김
const ci = await fetchEvents(gh("ci_failed", { branch: "main" }), fake([{ databaseId: 5, conclusion: "failure", name: "CI", headBranch: "main" }, { databaseId: 6, conclusion: "success" }]));
assert.ok(ci.length === 1 && ci[0].id === "r5" && calls.at(-1)!.includes("--branch"));
// 코멘트 — 봇이 단 "(Mustard)" 꼬리는 뺌, contains는 대소문자 무시
const cm = await fetchEvents(gh("comment", { contains: "@Mustard Reviewer" }), fake([
  { id: 1, body: "@mustard reviewer look", html_url: "https://github.com/o/r/pull/3#issuecomment-1", user: { login: "bob" } },
  { id: 2, body: "@mustard reviewer done — reviewer (Mustard)", html_url: "https://github.com/o/r/pull/3#issuecomment-2" },
  { id: 3, body: "unrelated", html_url: "https://github.com/o/r/issues/4#issuecomment-3" },
]));
assert.deepStrictEqual(cm.map((c) => [c.id, c.title, c.by]), [["c1", "Comment on #3", "bob"]]);
// 라벨·머지
assert.strictEqual((await fetchEvents(gh("labeled", { label: "bug" }), fake([{ number: 9, title: "t" }])))[0].id, "l9");
assert.ok(calls.at(-1)!.includes("bug"));
assert.strictEqual((await fetchEvents(gh("pr_merged"), fake([{ number: 4, title: "t", headRefName: "f" }])))[0].id, "m4");
// 트래커 — 목록 없으면 이유
const lin = { kind: "event", source: "linear", event: "assigned" } as EventWhen;
assert.strictEqual((await fetchEvents(lin, fake([]), () => [{ key: "ENG-1", title: "t", url: "https://l/1" }]))[0].id, "aENG-1");
await assert.rejects(fetchEvents(lin, fake([]), () => null), /connect Linear/);
// 실패 문구
assert.match(whyFailed({ code: "ENOENT" }), /install GitHub CLI/);
assert.match(whyFailed({ stderr: "To get started with GitHub CLI, please run:  gh auth login" }), /gh auth login/);
assert.match(whyFailed({ stderr: "GraphQL: Could not resolve to a Repository with the name 'o/x'." }), /not found/);
console.log("crewBotEvents OK");
