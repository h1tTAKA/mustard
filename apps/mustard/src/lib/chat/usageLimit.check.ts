// node --experimental-strip-types src/lib/chat/usageLimit.check.ts
import assert from "node:assert";
import { limitResetAt } from "./usageLimit.ts";

const now = Date.UTC(2026, 11, 14, 3, 0); // 서울 12:00
assert.strictEqual(limitResetAt("Claude AI usage limit reached|" + (now / 1000 + 3600), now), now + 3_600_000, "옛 줄");
assert.strictEqual(limitResetAt("You've hit your session limit · resets 3pm (Asia/Seoul)", now), Date.UTC(2026, 11, 14, 6, 0), "오늘 3pm 서울");
assert.strictEqual(limitResetAt("You’ve hit your limit · resets 9:30am (Asia/Seoul)", now), Date.UTC(2026, 11, 15, 0, 30), "지난 시각이면 내일");
assert.strictEqual(limitResetAt("You've hit your weekly limit · resets Dec 16, 3pm (America/New_York)", now), Date.UTC(2026, 11, 16, 20, 0), "날짜+뉴욕");
assert.strictEqual(limitResetAt("You've hit your weekly limit · resets Dec 16 at 3pm (America/New_York)", now), Date.UTC(2026, 11, 16, 20, 0), "at 형태");
assert.strictEqual(limitResetAt("You've hit your limit", now), null, "시각 모름");
assert.strictEqual(limitResetAt("The rate limit middleware resets 3pm", now), undefined, "그냥 글");
assert.strictEqual(limitResetAt("Claude AI usage limit reached|1000000000", now), null, "터무니없는 값");
console.log("usageLimit ok");
