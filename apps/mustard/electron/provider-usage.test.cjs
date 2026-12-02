// provider-usage Claude 점검 — node electron/provider-usage.test.cjs (가짜 fetch·토큰, 실제 계정 안 부름)
const assert = require("node:assert");
const { _claude } = require("./provider-usage.cjs");

(async () => {
  let t = 1_000_000, calls = [], replies = [];
  const set = (tokens) => _claude.setDeps({ now: () => t, tokens: async () => tokens.map((x) => async () => x), fetchJson: async (_u, h) => { calls.push(h.Authorization); return replies.shift(); } });

  // 맨 위 칸(옛 모양)
  set(["A"]); replies = [{ data: { five_hour: { utilization: 12, resets_at: 2e9 }, seven_day: { utilization: 3 } } }];
  let r = await _claude.fetchClaudeUsage();
  assert.ok(r.status === "ok" && r.session.usedPercent === 12 && r.weekly.usedPercent === 3);

  // limits[]만 있는 새 모양 — 세션·주간·Fable
  set(["A"]); replies = [{ data: { limits: [{ kind: "five_hour", percent: 40, resets_at: 2e9 }, { kind: "seven_day", percent: 8 }, { kind: "weekly_scoped", percent: 5, scope: { model: { display_name: "Fable" } } }, { kind: "x", percent: 1 }] } }];
  r = await _claude.fetchClaudeUsage();
  assert.ok(r.status === "ok" && r.session.usedPercent === 40 && r.weekly.usedPercent === 8 && r.fableWeekly.usedPercent === 5, JSON.stringify(r));

  // 읽을 칸이 없음 — code shape, 칸 이름만
  set(["A"]); replies = [{ data: { foo: { secret: "v" }, bar: 1 } }];
  r = await _claude.fetchClaudeUsage();
  assert.deepStrictEqual([r.status, r.code, r.keys], ["error", "shape", ["foo", "bar"]]);

  // 401이면 다음 토큰
  set(["OLD", "NEW"]); calls = []; replies = [{ error: "http-401" }, { data: { five_hour: { utilization: 1 } } }];
  r = await _claude.fetchClaudeUsage();
  assert.ok(r.status === "ok" && calls.join() === "Bearer OLD,Bearer NEW");
  set(["OLD"]); replies = [{ error: "http-401" }];
  assert.strictEqual((await _claude.fetchClaudeUsage()).status, "unavailable");

  // 429 — 마지막 값 유지(stale), Retry-After 동안 안 물음
  set(["A"]); replies = [{ data: { five_hour: { utilization: 20 } } }, { error: "http-429", retryAfter: 120 }];
  await _claude.fetchClaudeUsage();
  r = await _claude.fetchClaudeUsage();
  assert.ok(r.status === "ok" && r.stale && r.code === "http-429" && r.session.usedPercent === 20);
  calls = []; t += 60_000;
  r = await _claude.fetchClaudeUsage();
  assert.ok(r.stale && r.code === "cooling" && calls.length === 0, "쉬는 동안 안 물음");
  t += 61_000; replies = [{ data: { five_hour: { utilization: 22 } } }];
  r = await _claude.fetchClaudeUsage();
  assert.ok(r.status === "ok" && !r.stale && r.session.usedPercent === 22, "다시 물음");

  // 로그아웃·401이면 옛 값 지움 — 그 뒤 429여도 옛 계정 값 안 보임
  set(["A"]); replies = [{ data: { five_hour: { utilization: 30 } } }, { error: "http-401" }, { error: "http-429" }];
  await _claude.fetchClaudeUsage(); await _claude.fetchClaudeUsage();
  r = await _claude.fetchClaudeUsage();
  assert.ok(r.status === "error" && !r.stale && r.code === "http-429", "401 뒤엔 옛 값 없음");

  // 쉬는 중 로그아웃 → 옛 값 지움
  let toks = ["A"];
  _claude.setDeps({ now: () => t, tokens: async () => toks.map((x) => async () => x), fetchJson: async () => replies.shift() });
  replies = [{ data: { five_hour: { utilization: 50 } } }, { error: "http-429", retryAfter: 600 }];
  await _claude.fetchClaudeUsage(); await _claude.fetchClaudeUsage();
  toks = [];
  r = await _claude.fetchClaudeUsage();
  assert.ok(r.status === "unavailable" && !r.stale, "쉬는 중 로그아웃이면 옛 값 없음");

  // 네트워크 끊김은 쉬지 않음
  set(["A"]); replies = [{ data: { five_hour: { utilization: 1 } } }, { error: "network" }, { data: { five_hour: { utilization: 2 } } }];
  await _claude.fetchClaudeUsage(); await _claude.fetchClaudeUsage();
  assert.strictEqual((await _claude.fetchClaudeUsage()).session.usedPercent, 2, "바로 다시 물음");

  // 이름 정확히 — weekly_opus는 주간 아님, Fable 5시간 칸은 Fable 주간 아님
  const w = _claude.windowsFromLimits({ limits: [{ kind: "weekly_opus", percent: 90 }, { kind: "five_hour", percent: 7, scope: { model: { display_name: "Fable" } } }, { kind: "weekly", percent: 4 }] });
  assert.ok(w.weekly.usedPercent === 4 && !w.fableWeekly);

  // 겹친 호출은 한 번만 물음
  set(["A"]); calls = []; replies = [{ data: { five_hour: { utilization: 9 } } }];
  const [x, y] = await Promise.all([_claude.fetchClaudeUsage(), _claude.fetchClaudeUsage()]);
  assert.ok(x === y && calls.length === 1);

  // 처음부터 실패면 error + code
  set(["A"]); replies = [{ error: "network" }];
  r = await _claude.fetchClaudeUsage();
  assert.deepStrictEqual([r.status, r.code], ["error", "network"]);
  set([]); assert.strictEqual((await _claude.fetchClaudeUsage()).status, "unavailable");
  console.log("provider-usage ok");
})().catch((e) => { console.error(e); process.exit(1); });
