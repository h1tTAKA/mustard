// Slack 연결(#1434 H14) — Socket Mode: 우리가 Slack에 WebSocket을 열어 이벤트를 받음(공개 주소·서버 없음). main 전용.
// 토큰(App xapp-·Bot xoxb-)은 main 키체인에만. 받은 글은 Next /api/crew/bots/slack(op in)로 넘기고, 봇 답은 Next의 보낼 함을 5초마다 가져와 그 스레드에 답글.
// 이벤트: app_mention(채널에서 @앱), message.im(앱과 DM). 봇 글·편집·삭제 등 subtype은 버림. 재전송(같은 event_id)은 한 번만.
// ack는 받자마자(3초 안) — 처리는 뒤에서. 끊기면 1·2·4…60초 뒤 다시.
const API = "https://slack.com/api/";

function createSlack({ tokens, appBase, uiToken, fetch = globalThis.fetch, WS = globalThis.WebSocket, setTimer = setTimeout, clearTimer = clearTimeout, setEvery = setInterval, clearEvery = clearInterval, log = () => {} }) {
  const st = { status: "off", team: null, error: null };
  let ws = null, retry = 0, timer = null, outbox = null, botUser = null, stopped = true, gen = 0;
  const seen = [];

  const slack = async (method, token, body) => {
    const r = await fetch(API + method, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(15_000) });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  };
  const next = async (method, path, body) => {
    const base = appBase();
    if (!base) throw new Error("app not ready");
    const r = await fetch(base + path, { method, headers: { Cookie: `mustard_ui=${uiToken}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  };

  // 토큰 확인 — Bot 토큰 auth.test(팀·봇 사용자), App 토큰은 연결 주소를 한 번 받아 봄
  async function check(app, bot) {
    if (!/^xapp-/.test(app || "") || !/^xoxb-/.test(bot || "")) throw new Error("tokens");
    const a = await slack("auth.test", bot);
    await slack("apps.connections.open", app);
    return { team: a.team || a.team_id || "", user: a.user_id || "" };
  }

  async function handle(ev) {
    if (!ev || ev.subtype || ev.bot_id || (botUser && ev.user === botUser)) return; // 봇 글·편집·자기 글
    const dm = ev.type === "message" && ev.channel_type === "im";
    if (ev.type !== "app_mention" && !dm) return;
    const text = String(ev.text || "").replace(/<@[A-Z0-9]+>/g, "").trim();
    if (!text) return;
    const thread = ev.thread_ts || ev.ts;
    try { await next("POST", "/api/crew/bots/slack", { op: "in", channel: ev.channel, thread, user: ev.user, text }); }
    catch (e) { // 봇 없음·상한 등 — 그 스레드에 한 줄로(앱이 안 떠 있으면 조용히)
      const why = String(e?.message || e);
      if (why !== "app not ready") { const t = tokens(); if (t.bot) slack("chat.postMessage", t.bot, { channel: ev.channel, thread_ts: thread, text: `Mustard: ${why.slice(0, 300)}` }).catch(() => {}); }
    }
  }

  function onMessage(raw) {
    let m;
    try { m = JSON.parse(String(raw)); } catch { return; }
    if (m.envelope_id) { try { ws?.send(JSON.stringify({ envelope_id: m.envelope_id })); } catch { /* 끊김 — 다시 붙으면 Slack이 재전송 */ } }
    if (m.type === "hello") { st.status = "on"; st.error = null; retry = 0; return; }
    if (m.type === "disconnect") { try { ws?.close(); } catch { /* */ } return; } // close에서 다시 붙음
    if (m.type !== "events_api") return;
    const id = m.payload?.event_id;
    if (id) { if (seen.includes(id)) return; seen.push(id); if (seen.length > 500) seen.shift(); }
    void handle(m.payload?.event).catch((e) => log("slack handle", e));
  }

  async function connect(my) {
    const t = tokens();
    if (!t.app || !t.bot) { st.status = "off"; return; }
    st.status = "connecting";
    try {
      if (!botUser) { const a = await slack("auth.test", t.bot); botUser = a.user_id || null; st.team = a.team || null; }
      const { url } = await slack("apps.connections.open", t.app);
      if (stopped || my !== gen) return;
      ws = new WS(url);
      ws.onmessage = (e) => onMessage(e.data);
      ws.onclose = () => { if (my === gen && !stopped) later(my); };
      ws.onerror = () => {}; // close가 따라옴
    } catch (e) {
      st.status = "error"; st.error = String(e?.message || e).slice(0, 200);
      if (/invalid_auth|not_authed|token_revoked|account_inactive/.test(st.error)) return; // 토큰 문제 — 다시 연결해 봐야 같음
      later(my);
    }
  }
  function later(my) {
    if (stopped || my !== gen) return;
    if (st.status === "on") st.status = "connecting";
    const wait = Math.min(60_000, 1000 * 2 ** retry++);
    clearTimer(timer); timer = setTimer(() => void connect(my), wait);
  }

  // 보낼 함 — 봇 답을 스레드에. 보낸 것만 sent로(실패한 건 다음에 다시, 3번 넘게 실패하면 Next가 버림)
  async function flush() {
    const t = tokens();
    if (!t.bot || !appBase()) return;
    let items;
    try { ({ items } = await next("GET", "/api/crew/bots/slack?out=1")); } catch { return; }
    const sent = [], failed = [];
    for (const it of items || []) {
      try { await slack("chat.postMessage", t.bot, { channel: it.channel, thread_ts: it.thread, text: it.text.slice(0, 39_000) }); sent.push(it.id); }
      catch (e) { failed.push(it.id); log("slack post", e); }
    }
    if (sent.length || failed.length) await next("POST", "/api/crew/bots/slack", { op: "sent", ids: sent, failed }).catch(() => {});
  }

  function start() {
    stop();
    stopped = false; retry = 0; const my = ++gen;
    void connect(my);
    outbox = setEvery(() => void flush().catch(() => {}), 5000);
  }
  function stop() {
    stopped = true; gen++;
    clearTimer(timer); timer = null;
    if (outbox) clearEvery(outbox); outbox = null;
    try { ws?.close(); } catch { /* */ }
    ws = null; botUser = null; st.status = "off"; st.error = null; st.team = null;
  }
  const status = () => ({ ...st });
  return { start, stop, status, check, _onMessage: onMessage, _flush: flush, _handle: handle };
}

module.exports = { createSlack };
