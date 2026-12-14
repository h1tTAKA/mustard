// provider-usage Claude 점검 — node electron/provider-usage.test.cjs (가짜 fetch·토큰, 실제 계정 안 부름)
const assert = require("node:assert");
const { _claude, _codex } = require("./provider-usage.cjs");

(async () => {
  let t = 1_000_000, calls = [], replies = [];
  let env = false;
  const set = (tokens) => _claude.setDeps({ now: () => t, envToken: () => env, tokens: async () => tokens.map((x) => async () => x), fetchJson: async (_u, h) => { calls.push(h.Authorization); return replies.shift(); } });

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

  // (#1447) 토큰 없고 환경변수 토큰만 — "한 번 돌리면 갱신"(로그인 안 됨 아님)
  env = true; set([]); r = await _claude.fetchClaudeUsage(); env = false;
  assert.deepStrictEqual([r.status, r.needsRefresh, r.code], ["error", true, "env-token"]);

  // 창 없는 좌석 — spend로 월 한도(금액 = amount_minor/10^exponent)
  set(["A"]); replies = [{ data: { spend: { used: { amount_minor: 5000, exponent: 2 }, limit: { amount_minor: 20000, exponent: 2 } } } }];
  r = await _claude.fetchClaudeUsage();
  assert.ok(r.status === "ok" && r.monthly.usedPercent === 25 && r.monthly.windowMinutes === 43200, JSON.stringify(r));
  // percent가 있으면 그것, cap.money도 한도로
  set(["A"]); replies = [{ data: { spend: { percent: 70, cap: { money: { amount_minor: 1, exponent: 0 } } } } }];
  assert.strictEqual((await _claude.fetchClaudeUsage()).monthly.usedPercent, 70);
  // 잔액만 있는 spend → 옛 extra_usage로(금액 먼저, utilization 무시)
  set(["A"]); replies = [{ data: { spend: { balance: 3 }, extra_usage: { monthly_limit: 1000, used_credits: 100, decimal_places: 2, utilization: 0.1 } } }];
  assert.strictEqual((await _claude.fetchClaudeUsage()).monthly.usedPercent, 10);
  // 금액 없이 utilization만 — 단위를 몰라 안 씀(0.1이 10%인지 0.1%인지)
  set(["A"]); replies = [{ data: { extra_usage: { monthly_limit: 1000, utilization: 0.1 } } }];
  assert.strictEqual((await _claude.fetchClaudeUsage()).code, "shape");
  // 창이 있으면 월은 안 씀(넘친 뒤 추가 사용이라 한도 아님)
  set(["A"]); replies = [{ data: { five_hour: { utilization: 1 }, spend: { percent: 50, limit: 100 } } }];
  assert.strictEqual((await _claude.fetchClaudeUsage()).monthly, null);
  // 한도 0·없음이면 여전히 shape
  set(["A"]); replies = [{ data: { spend: { used: 5, limit: 0 } } }];
  assert.strictEqual((await _claude.fetchClaudeUsage()).code, "shape");

  // 리셋 시각 0·이상값 = 모름
  assert.strictEqual(_claude.parseResetTs(0), null);
  assert.strictEqual(_claude.parseResetTs("1970-01-01T00:00:00Z"), null);
  assert.strictEqual(_claude.parseResetTs(-5), null);
  assert.strictEqual(_claude.parseResetTs(2e9), 2e12);

  // 키체인 이름 — 기본 폴더면 그대로, 바꾼 폴더면 sha256 앞 8자 접미(NFC로 같게)
  assert.strictEqual(_claude.kcService(null), "Claude Code-credentials");
  assert.match(_claude.kcService("/x"), /^Claude Code-credentials-[0-9a-f]{8}$/);
  assert.strictEqual(_claude.kcService("/caf\u00e9"), _claude.kcService("/cafe\u0301"));
  assert.notStrictEqual(_claude.kcService("/x"), _claude.kcService("/y"));

  // ── Codex(#1447)
  let auth = { token: "T", accountId: null }, cr = [], ccalls = 0;
  _codex.setDeps({ now: () => t, auth: async () => auth, fetchJson: async () => { ccalls++; return cr.shift(); } });
  const cw = (p, s) => ({ data: { rate_limit: { primary_window: p, secondary_window: s } } });
  // 창 길이 없으면 primary=세션, secondary=주간(둘 다 주간으로 가서 덮이지 않게)
  cr = [cw({ used_percent: 10 }, { used_percent: 20 })];
  r = await _codex.fetchCodexUsage();
  assert.ok(r.session.usedPercent === 10 && r.session.windowMinutes === 300 && r.weekly.usedPercent === 20 && r.weekly.windowMinutes === 10080, JSON.stringify(r));
  // 길이로 판정(±1분), 순서 바뀌어도
  cr = [cw({ used_percent: 1, limit_window_seconds: 604800 }, { used_percent: 2, limit_window_seconds: 18060 })];
  r = await _codex.fetchCodexUsage();
  assert.ok(r.weekly.usedPercent === 1 && r.session.usedPercent === 2 && r.session.windowMinutes === 301);
  // 주간만(team)
  cr = [cw({ used_percent: 5, limit_window_seconds: 604800 }, null)];
  r = await _codex.fetchCodexUsage();
  assert.ok(!r.session && r.weekly.usedPercent === 5);
  // 창 없으면 좌석별 월 한도(남은 %)
  cr = [{ data: { rate_limit: {}, spend_control: { individual_limit: { remaining_percent: 30, reset_at: 2e9 } } } }];
  r = await _codex.fetchCodexUsage();
  assert.ok(r.monthly.usedPercent === 70 && r.monthly.resetsAt === 2e12, JSON.stringify(r));
  // 401 = 낡은 토큰("한 번 돌리면 갱신"), 옛 값 없음
  cr = [cw({ used_percent: 9 }, null), { error: "http-401" }];
  await _codex.fetchCodexUsage(); r = await _codex.fetchCodexUsage();
  assert.deepStrictEqual([r.status, r.needsRefresh, r.code, r.session], ["error", true, "stale-token", undefined]);
  // 429 = 잠시 전 값 + 쉬는 동안 안 물음
  cr = [cw({ used_percent: 40 }, null), { error: "http-429", retryAfter: 100 }];
  await _codex.fetchCodexUsage(); r = await _codex.fetchCodexUsage();
  assert.ok(r.stale && r.code === "http-429" && r.session.usedPercent === 40);
  ccalls = 0; t += 50_000; r = await _codex.fetchCodexUsage();
  assert.ok(r.code === "cooling" && ccalls === 0);
  // 다른 계정으로 바뀌면 쉬는 중이어도 옛 계정 값 안 보임
  auth = { token: "T", accountId: "B" }; cr = [{ error: "http-500" }]; r = await _codex.fetchCodexUsage();
  assert.ok(!r.stale && r.status === "error", JSON.stringify(r));
  // 로그아웃(auth 없음)이면 옛 값 지움
  auth = null; r = await _codex.fetchCodexUsage();
  assert.ok(r.status === "unavailable" && !r.stale);
  console.log("provider-usage ok");
})().catch((e) => { console.error(e); process.exit(1); });
