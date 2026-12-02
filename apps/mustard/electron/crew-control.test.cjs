// crew-control 점검 — node electron/crew-control.test.cjs (가짜 fetch, 임시 레포)
const assert = require("node:assert");
const { mkdtempSync, mkdirSync, realpathSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "crewctl-")));
const repo = join(tmp, "repo"), sub = join(repo, "app"), wt = join(tmp, "wt", "abc", "id8");
mkdirSync(join(repo, ".git"), { recursive: true }); mkdirSync(sub, { recursive: true }); mkdirSync(wt, { recursive: true });
process.env.MUSTARD_WORKTREE_DIR = join(tmp, "wt");
const bots = join(tmp, "bots"), relbot = join(bots, "rel");
mkdirSync(join(relbot, "memory"), { recursive: true });
process.env.MUSTARD_BOTS_DIR = bots;
const { createCrewControl, repoOf, botOf } = require("./crew-control.cjs");

(async () => {
  // 진짜 fetch가 기본으로 연결돼 있는지
  assert.strictEqual(typeof globalThis.fetch, "function");
  assert.strictEqual(repoOf(sub), repo);
  assert.strictEqual(repoOf(tmp), null);

  const calls = [];
  const board = { tasks: [{ id: "t1", title: "로그인", status: "backlog", createdAt: 1, gate: { kind: "spec", text: "확인", stage: 0 } }] };
  const fakeFetch = async (url, init) => {
    calls.push({ url, method: init.method, cookie: init.headers.Cookie, body: init.body && JSON.parse(init.body) });
    if (init.method === "POST" && url.includes("/board")) board.tasks.push({ id: `t${board.tasks.length + 1}`, title: JSON.parse(init.body).title, status: "backlog", createdAt: 1 }); // 같은 시각·같은 제목도 새 id로 구분
    const body = url.includes("/board") ? { ok: true, board } : url.includes("/run") ? { ok: true, runs: [{ taskId: "t1", state: "running", role: "app-builder" }] } : { ok: true, msgs: [] };
    return { ok: true, status: 200, json: async () => body };
  };
  let base = "http://127.0.0.1:1";
  const cc = createCrewControl({ appBase: () => base, uiToken: "SECRET", fetch: fakeFetch });

  // 보드 읽기 — 레포 루트로, 쿠키 붙음, 관문은 사람 대기로 보임
  let r = await cc.call("crew_board", {}, sub);
  assert.ok(!r.isError, r.content[0].text);
  const out = JSON.parse(r.content[0].text);
  assert.strictEqual(out.tasks[0].run.state, "running");
  assert.match(out.tasks[0].waitingForUser, /^spec/);
  assert.ok(calls.every((c) => c.cookie === "mustard_ui=SECRET" && c.url.includes(`root=${encodeURIComponent(repo)}`)));
  assert.ok(calls.find((c) => c.url.includes("/api/crew/run")).url.endsWith("&peek=1")); // 읽기는 자동 실행 대상 등록 안 함

  // 카드 만들고 바로 시작
  calls.length = 0;
  board.tasks.push({ id: "t2", title: "새 일", status: "backlog", createdAt: 9 }); // 같은 제목 옛 카드 — 이걸 시작하면 안 됨
  r = await cc.call("crew_add_task", { title: "새 일", role: "app-builder", start: true }, repo);
  assert.ok(!r.isError);
  assert.deepStrictEqual(calls.filter((c) => c.method === "POST").map((c) => c.body), [{ root: repo, op: "create", title: "새 일", role: "app-builder" }, { root: repo, taskId: "t3", action: "start" }]);

  // 200자 넘는 제목 — 저장소처럼 잘려도 새 카드를 찾음
  calls.length = 0;
  const long = "가".repeat(250);
  const fakeTrunc = async (url, init) => { if (init.method === "POST") board.tasks.push({ id: "tLong", title: JSON.parse(init.body).title.slice(0, 200), status: "backlog", createdAt: 1 }); return { ok: true, status: 200, json: async () => ({ ok: true, board }) }; };
  r = JSON.parse((await createCrewControl({ appBase: () => base, uiToken: "x", fetch: fakeTrunc }).call("crew_add_task", { title: long }, repo)).content[0].text);
  assert.strictEqual(r.id, "tLong");
  const spaced = "a".repeat(199) + " " + "b".repeat(10); // 200번째 글자가 공백 — 미리 자른 값의 끝 공백을 저장소가 trim으로 지우므로 도구도 지워 보내야 맞음
  const fakeTrim = async (url, init) => { if (init.method === "POST") board.tasks.push({ id: "tSp", title: String(JSON.parse(init.body).title).trim().slice(0, 200), status: "backlog", createdAt: 1 }); return { ok: true, status: 200, json: async () => ({ ok: true, board }) }; };
  r = JSON.parse((await createCrewControl({ appBase: () => base, uiToken: "x", fetch: fakeTrim }).call("crew_add_task", { title: spaced }, repo)).content[0].text);
  assert.strictEqual(r.id, "tSp");

  // 멈춤·대화
  calls.length = 0;
  await cc.call("crew_stop", { taskId: "t2" }, repo);
  await cc.call("crew_chat", { text: "@test-engineer 테스트 보강", replyTo: "m1" }, repo); // 답글(관문 결정이 됨)은 안 보냄
  assert.deepStrictEqual(calls.map((c) => [c.url.replace(base, ""), c.body.action ?? c.body.text]), [["/api/crew/run", "stop"], ["/api/crew/chat", "@test-engineer 테스트 보강"]]);
  assert.strictEqual(calls[1].body.replyTo, undefined);

  // 권한 승인·삭제 같은 건 도구가 없음 — 어떤 호출도 permission/gate/pr/takeover/delete를 보내지 않음
  // 관문 결정 — 서버가 맡김을 확인하는 agent-gate 한 가지로만(결정 값 확인)
  calls.length = 0;
  await cc.call("crew_decide", { taskId: "t1", decision: "approve", action: "gate" }, repo);
  assert.deepStrictEqual(calls.find((c) => c.method === "POST").body, { root: repo, taskId: "t1", action: "agent-gate", decision: "approve", text: "" });
  assert.ok((await cc.call("crew_decide", { taskId: "t1", decision: "merge" }, repo)).isError);
  for (const t of ["crew_permission", "crew_gate", "crew_delete", "crew_approve"]) assert.ok((await cc.call(t, { taskId: "t1", approved: true }, repo)).isError);
  calls.length = 0;
  await cc.call("crew_start", { taskId: "t2", action: "permission", approved: true }, repo); // 인자로 action을 넣어도 무시
  assert.deepStrictEqual(calls.find((c) => c.method === "POST").body, { root: repo, taskId: "t2", action: "start" });
  // 관문 걸린 카드(t1 spec)는 시작 안 함 — 막힘 다시 실행도 사람 몫
  calls.length = 0;
  assert.match((await cc.call("crew_start", { taskId: "t1" }, repo)).content[0].text, /waiting for the user/);
  assert.ok(!calls.some((c) => c.method === "POST"));

  // 크루 작업 폴더에서는 거부, 레포 밖도 거부
  calls.length = 0;
  assert.ok((await cc.call("crew_board", {}, wt)).isError);
  assert.ok((await cc.call("crew_board", {}, tmp)).isError);
  assert.strictEqual(calls.length, 0);

  // 부팅 중(앱 주소 없음)·API 실패는 오류로
  base = null;
  assert.match((await cc.call("crew_board", {}, repo)).content[0].text, /starting up/);
  base = "http://127.0.0.1:1";
  const bad = createCrewControl({ appBase: () => base, uiToken: "x", fetch: async () => ({ ok: false, status: 400, json: async () => ({ ok: false, error: "gate pending" }) }) });
  assert.match((await bad.call("crew_start", { taskId: "t1" }, repo)).content[0].text, /gate pending/);
  // 시작만 실패 — 만든 카드 id는 돌려줌(다시 부를 때 중복 카드 방지)
  const half = createCrewControl({ appBase: () => base, uiToken: "x", fetch: async (url, init) => {
    if (url.includes("/run")) return { ok: false, status: 400, json: async () => ({ ok: false, error: "concurrency limit (3)" }) };
    if (init.method === "POST") board.tasks.push({ id: "tNew", title: "x", status: "backlog", createdAt: 1 });
    return { ok: true, status: 200, json: async () => ({ ok: true, board }) };
  } });
  r = JSON.parse((await half.call("crew_add_task", { title: "x", start: true }, repo)).content[0].text);
  assert.deepStrictEqual([r.id, r.started, r.startError], ["tNew", false, "concurrency limit (3)"]);

  // 봇 티켓(#1404) — 봇 폴더 바로 아래에서만, 정한 칸만 + by:"bot", bot·op는 인자로 못 바꿈
  assert.strictEqual(botOf(relbot), "rel");
  assert.strictEqual(botOf(join(relbot, "memory")), null);
  assert.strictEqual(botOf(bots), null);
  const bcalls = [];
  const items = [{ n: 1, title: "채널 정리", status: "open", activity: [{ at: 1, by: "bot", kind: "created" }, { at: 2, by: "owner", kind: "comment", text: "ㄱㄱ" }] }];
  const bc = createCrewControl({ appBase: () => base, uiToken: "SECRET", fetch: async (url, init) => {
    bcalls.push({ url: url.replace(base, ""), method: init.method, cookie: init.headers.Cookie, body: init.body && JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => (init.method === "GET" ? { ok: true, items } : { ok: true, item: { n: 2, title: "새 일", status: "open", activity: [] } }) };
  } });
  r = JSON.parse((await bc.call("bot_item_list", {}, relbot)).content[0].text);
  assert.deepStrictEqual(r[0].last, { at: 2, by: "owner", kind: "comment", text: "ㄱㄱ" }); // 목록엔 마지막 활동만
  assert.strictEqual(bcalls[0].url, "/api/crew/bots/items?bot=rel");
  assert.strictEqual(JSON.parse((await bc.call("bot_item_list", { n: 1 }, relbot)).content[0].text).activity.length, 2);
  assert.ok((await bc.call("bot_item_list", { n: 9 }, relbot)).isError);
  bcalls.length = 0;
  await bc.call("bot_item_add", { title: "새 일", doneMeans: "올림", bot: "other", op: "comment", by: "owner", n: 5 }, relbot);
  await bc.call("bot_item_set", { n: 1, status: "done", text: "끝" }, relbot);
  await bc.call("bot_item_comment", { n: 1, text: "보고" }, relbot);
  assert.deepStrictEqual(bcalls.map((c) => c.body), [
    { title: "새 일", doneMeans: "올림", bot: "rel", op: "add", by: "bot" },
    { n: 1, status: "done", text: "끝", bot: "rel", op: "set", by: "bot" },
    { n: 1, text: "보고", bot: "rel", op: "comment", by: "bot" },
  ]);
  assert.ok(bcalls.every((c) => c.cookie === "mustard_ui=SECRET" && c.url === "/api/crew/bots/items"));
  // 봇 폴더 밖(레포·봇 하위 폴더)·없는 도구는 거부, API를 안 부름
  bcalls.length = 0;
  for (const [t, d] of [["bot_item_list", repo], ["bot_item_add", join(relbot, "memory")], ["bot_item_delete", relbot]]) assert.ok((await bc.call(t, { title: "x" }, d)).isError, t);
  assert.strictEqual(bcalls.length, 0);

  // 봇 자동화(#1406) — 같은 봇 판정, 정한 칸만(bot·op 못 바꿈), 시각은 로컬 글자, 목록엔 마지막 실행만
  const acalls = [];
  const autos = [{ id: "a_1", name: "아침", prompt: "PR 확인", when: { kind: "once", at: new Date(2026, 11, 2, 9, 0).getTime() }, enabled: true, nextAt: new Date(2026, 11, 2, 9, 0).getTime(),
    runs: [{ at: 1, status: "quiet" }, { at: new Date(2026, 11, 1, 9, 1).getTime(), status: "done", result: "x".repeat(500) }] }];
  const ac = createCrewControl({ appBase: () => base, uiToken: "SECRET", fetch: async (url, init) => {
    acalls.push({ url: url.replace(base, ""), method: init.method, body: init.body && JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => (init.method === "GET" ? { ok: true, automations: autos } : { ok: true, automation: autos[0] }) };
  } });
  r = JSON.parse((await ac.call("bot_automation_list", {}, relbot)).content[0].text);
  assert.match(r.now, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.deepStrictEqual([r.automations[0].when.at, r.automations[0].next, r.automations[0].lastRun.at, r.automations[0].lastRun.result.length, r.automations[0].prompt], ["2026-12-02 09:00", "2026-12-02 09:00", "2026-12-01 09:01", 300, undefined]);
  assert.strictEqual(acalls[0].url, "/api/crew/bots/automations?bot=rel");
  r = JSON.parse((await ac.call("bot_automation_list", { id: "a_1" }, relbot)).content[0].text);
  assert.ok(r.prompt === "PR 확인" && r.runs.length === 2 && r.runs[0].status === "done", "하나 = 할 일 글 + 최근 실행(최신 먼저)");
  assert.ok((await ac.call("bot_automation_list", { id: "nope" }, relbot)).isError);
  acalls.length = 0;
  await ac.call("bot_automation_add", { name: "아침", prompt: "p", when: { kind: "daily", times: ["09:00"] }, bot: "other", op: "remove", enabled: false }, relbot);
  await ac.call("bot_automation_set", { id: "a_1", enabled: false, bot: "other" }, relbot);
  assert.match((await ac.call("bot_automation_remove", { id: "a_1" }, relbot)).content[0].text, /Removed a_1/);
  assert.ok(JSON.parse((await ac.call("bot_automation_run", { id: "a_1" }, relbot)).content[0].text).started);
  assert.deepStrictEqual(acalls.filter((c) => c.method === "POST").map((c) => c.body), [
    { name: "아침", prompt: "p", when: { kind: "daily", times: ["09:00"] }, bot: "rel", op: "add" },
    { id: "a_1", enabled: false, bot: "rel", op: "set" },
    { id: "a_1", bot: "rel", op: "remove" },
    { id: "a_1", bot: "rel", op: "run" },
  ]);
  acalls.length = 0;
  for (const [t, d] of [["bot_automation_list", repo], ["bot_automation_add", join(relbot, "memory")], ["bot_automation_delete", relbot]]) assert.ok((await ac.call(t, { id: "a_1" }, d)).isError, t);
  assert.strictEqual(acalls.length, 0);

  // 봇끼리·터미널에서(#1424) — 보낸이는 cwd로(인자로 못 바꿈), 크루 작업 폴더는 거절
  const pcalls = [];
  const pc = createCrewControl({ appBase: () => base, uiToken: "SECRET", fetch: async (url, init) => {
    pcalls.push({ url: url.replace(base, ""), method: init.method, body: init.body && JSON.parse(init.body) });
    const u = url.replace(base, "");
    const j = u === "/api/crew/bots" ? { ok: true, bots: [{ id: "rel", name: "Release", mission: "ship" }, { id: "rev", name: "Review" }] }
      : init.method === "POST" ? { ok: true, request: { id: "r1", kind: JSON.parse(init.body).kind, status: "running", to: "rev", toName: "Review" } }
      : { ok: true, requests: [{ id: "r1", toName: "Review", kind: "question", status: "done", at: 1, text: "q", result: "a".repeat(500) }] };
    return { ok: true, status: 200, json: async () => j };
  } });
  r = JSON.parse((await pc.call("bot_list", {}, relbot)).content[0].text);
  assert.deepStrictEqual(r, [{ id: "rel", name: "Release", mission: "ship", you: true }, { id: "rev", name: "Review" }]);
  r = JSON.parse((await pc.call("bot_ask", { bot: "rev", kind: "question", text: "q", from: { bot: "rev" }, to: "x" }, relbot)).content[0].text);
  assert.ok(r.id === "r1" && /owner's next message/.test(r.note));
  r = JSON.parse((await pc.call("bot_ask", { bot: "rev", kind: "handoff", text: "h" }, repo)).content[0].text);
  assert.match(r.note, /bot_requests/, "터미널은 나중에 읽음");
  assert.deepStrictEqual(pcalls.filter((c) => c.method === "POST").map((c) => c.body), [
    { kind: "question", text: "q", to: "rev", from: { bot: "rel" } },
    { kind: "handoff", text: "h", to: "rev", from: { term: realpathSync(repo) } },
  ]);
  r = JSON.parse((await pc.call("bot_requests", {}, relbot)).content[0].text);
  assert.ok(r[0].answer.length === 300 && pcalls.at(-1).url === "/api/crew/bots/requests?from=bot%3Arel");
  assert.strictEqual(JSON.parse((await pc.call("bot_requests", { id: "r1" }, relbot)).content[0].text).answer.length, 500);
  pcalls.length = 0;
  assert.ok((await pc.call("bot_ask", { bot: "rev", kind: "status", text: "x" }, join(wt, "x"))).isError, "크루 작업 폴더 거절");
  assert.strictEqual(pcalls.length, 0);

  // 새 봇 제안(#1426) — 봇 폴더에서만, 정한 칸만(op·bot 못 바꿈)
  const ocalls = [];
  const oc = createCrewControl({ appBase: () => base, uiToken: "SECRET", fetch: async (url, init) => {
    ocalls.push({ url: url.replace(base, ""), body: init.body && JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ ok: true, offer: { id: "o1", name: "Docs" } }) };
  } });
  r = JSON.parse((await oc.call("bot_offer", { name: "Docs", purpose: "p", does: "d", op: "create", bot: "other", id: "x" }, relbot)).content[0].text);
  assert.ok(r.id === "o1");
  assert.deepStrictEqual(ocalls[0], { url: "/api/crew/bots/offers", body: { name: "Docs", purpose: "p", does: "d", bot: "rel", op: "add" } });
  assert.ok((await oc.call("bot_offer", { name: "x", purpose: "p" }, repo)).isError, "봇 폴더 밖 거절");
  assert.strictEqual(ocalls.length, 1);

  console.log("crew-control ok");
})().catch((e) => { console.error(e); process.exit(1); });
