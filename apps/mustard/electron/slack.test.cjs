// slack.cjs 점검 — node electron/slack.test.cjs (가짜 fetch·WebSocket, 실제 Slack·앱 안 부름)
const assert = require("node:assert");
const { createSlack } = require("./slack.cjs");

(async () => {
  const calls = [];
  const sockets = [];
  class FakeWS { constructor(url) { this.url = url; this.sent = []; sockets.push(this); } send(m) { this.sent.push(JSON.parse(m)); } close() { this.closed = true; this.onclose?.(); } }
  const timers = [];
  let nextReply = { ok: true, id: "r1", to: "Review" };
  let outbox = [];
  const fetch = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method: init.method, body, auth: init.headers.Authorization, cookie: init.headers.Cookie });
    const j = url.endsWith("auth.test") ? { ok: true, team: "acme", user_id: "UBOT" }
      : url.endsWith("apps.connections.open") ? { ok: true, url: "wss://x" }
      : url.endsWith("chat.postMessage") ? (body.text === "boom" ? { ok: false, error: "channel_not_found" } : { ok: true })
      : url.includes("/api/crew/bots/slack?out=1") ? { ok: true, items: outbox }
      : url.endsWith("/api/crew/bots/slack") ? (body.op === "in" ? nextReply : { ok: true })
      : { ok: false };
    return { ok: j.ok !== false || !url.startsWith("http://app"), status: j.ok === false ? 400 : 200, json: async () => j };
  };
  const tokens = { app: "xapp-1", bot: "xoxb-1" };
  const s = createSlack({ tokens: () => tokens, appBase: () => "http://app", uiToken: "SECRET", fetch, WS: FakeWS, setTimer: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimer: () => {}, setEvery: () => 1, clearEvery: () => {} });

  // 토큰 모양·확인
  await assert.rejects(s.check("bad", "xoxb-1"), /tokens/);
  assert.deepStrictEqual(await s.check("xapp-1", "xoxb-1"), { team: "acme", user: "UBOT" });

  // 연결 → hello면 on, 이벤트는 바로 ack, 같은 event_id는 한 번만
  s.start();
  await new Promise((r) => setImmediate(r));
  const ws = sockets.at(-1);
  assert.strictEqual(ws.url, "wss://x");
  ws.onmessage({ data: JSON.stringify({ type: "hello" }) });
  assert.strictEqual(s.status().status, "on");
  calls.length = 0;
  const ev = (id, e) => ws.onmessage({ data: JSON.stringify({ envelope_id: `env-${id}`, type: "events_api", payload: { event_id: id, event: e } }) });
  ev("E1", { type: "app_mention", channel: "C1", user: "U1", ts: "1.2", text: "<@UBOT> review bot PR 봐 줘" });
  ev("E1", { type: "app_mention", channel: "C1", user: "U1", ts: "1.2", text: "<@UBOT> again" });
  ev("E2", { type: "message", channel_type: "im", channel: "D1", user: "U1", ts: "2.0", thread_ts: "1.9", text: "안녕" });
  ev("E3", { type: "message", channel_type: "im", channel: "D1", user: "UBOT", ts: "2.1", text: "self" });
  ev("E4", { type: "message", channel_type: "im", channel: "D1", user: "U1", ts: "2.2", subtype: "message_changed", text: "edit" });
  ev("E5", { type: "message", channel_type: "channel", channel: "C1", user: "U1", ts: "2.3", text: "plain channel msg" });
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(ws.sent.map((x) => x.envelope_id), ["env-E1", "env-E1", "env-E2", "env-E3", "env-E4", "env-E5"], "받자마자 전부 ack");
  const ins = calls.filter((c) => c.body?.op === "in").map((c) => c.body);
  assert.deepStrictEqual(ins, [
    { op: "in", channel: "C1", thread: "1.2", user: "U1", text: "review bot PR 봐 줘" },
    { op: "in", channel: "D1", thread: "1.9", user: "U1", text: "안녕" },
  ], "멘션 뗌, 스레드 유지, 재전송·자기 글·편집·일반 채널 글은 버림");
  assert.ok(calls.filter((c) => c.body?.op === "in").every((c) => c.cookie === "mustard_ui=SECRET"));

  // Next가 거절하면 그 스레드에 이유 한 줄
  nextReply = { ok: false, error: "no bot named" };
  calls.length = 0;
  ev("E6", { type: "app_mention", channel: "C1", user: "U1", ts: "3.0", text: "<@UBOT> hi" });
  await new Promise((r) => setTimeout(r, 10));
  const post = calls.find((c) => c.url.endsWith("chat.postMessage"));
  assert.ok(post && post.body.thread_ts === "3.0" && /no bot named/.test(post.body.text) && post.auth === "Bearer xoxb-1");

  // 보낼 함 — 보낸 것·실패한 것을 알려 줌
  outbox = [{ id: "o1", channel: "C1", thread: "1.2", text: "답" }, { id: "o2", channel: "C9", thread: "1.3", text: "boom" }];
  calls.length = 0;
  await s._flush();
  const sent = calls.find((c) => c.body?.op === "sent").body;
  assert.deepStrictEqual(sent, { op: "sent", ids: ["o1"], failed: ["o2"] });

  // "보냄" 알림이 실패해도 다시 올리지 않음, 특수 표기는 글자로
  outbox = [{ id: "o3", channel: "C1", thread: "1.2", text: "<!channel> a & b" }];
  const realFetch = fetch;
  let failSent = true;
  const s2 = createSlack({ tokens: () => tokens, appBase: () => "http://app", uiToken: "SECRET", WS: FakeWS, setTimer: () => 0, clearTimer: () => {}, setEvery: () => 1, clearEvery: () => {},
    fetch: async (url, init) => { if (failSent && url.endsWith("/api/crew/bots/slack") && JSON.parse(init.body).op === "sent") throw new Error("timeout"); return realFetch(url, init); } });
  calls.length = 0;
  await s2._flush(); await s2._flush();
  const posts = calls.filter((c) => c.url.endsWith("chat.postMessage"));
  assert.strictEqual(posts.length, 1, "알림 실패해도 한 번만 올림");
  assert.strictEqual(posts[0].body.text, "&lt;!channel&gt; a &amp; b");
  failSent = false; calls.length = 0;
  await s2._flush();
  assert.deepStrictEqual(calls.find((c) => c.body?.op === "sent")?.body.ids, ["o3"], "다음에 보냄 알림만 다시");

  // 앱 서버가 뜨기 전에 받은 글은 쌓아 두었다가 뜨면 넘김
  let base = null;
  const s3 = createSlack({ tokens: () => tokens, appBase: () => base, uiToken: "SECRET", fetch, WS: FakeWS, setTimer: () => 0, clearTimer: () => {}, setEvery: () => 1, clearEvery: () => {} });
  nextReply = { ok: true }; calls.length = 0;
  await s3._handle({ type: "app_mention", channel: "C1", user: "U1", ts: "5.0", text: "<@UBOT> early" });
  assert.strictEqual(calls.filter((c) => c.body?.op === "in").length, 0, "앱 전엔 안 보냄");
  base = "http://app"; outbox = [];
  await s3._flush();
  assert.deepStrictEqual(calls.filter((c) => c.body?.op === "in").map((c) => c.body.text), ["early"], "뜨면 넘김");

  // 끊기면 다시(1초부터), 멈추면 안 붙음
  ws.onclose();
  assert.strictEqual(timers.at(-1).ms, 1000);
  s.stop();
  assert.strictEqual(s.status().status, "off");
  console.log("slack ok");
})().catch((e) => { console.error(e); process.exit(1); });
