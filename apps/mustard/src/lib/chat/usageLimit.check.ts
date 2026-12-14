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
assert.strictEqual(limitResetAt("You've hit your limit · resets 12am (Asia/Seoul)", now), Date.UTC(2026, 11, 14, 15, 0), "자정 = 12am");
assert.strictEqual(limitResetAt("You've hit your limit · resets 12:30pm (UTC)", now), Date.UTC(2026, 11, 14, 12, 30), "12:30pm UTC");
assert.strictEqual(limitResetAt("You've hit your weekly limit · resets Jan 3, 9am (UTC)", Date.UTC(2026, 11, 30, 0, 0)), Date.UTC(2027, 0, 3, 9, 0), "해 넘김");
assert.ok(typeof limitResetAt("You've hit your limit · resets 3pm", now) === "number", "시간대 없으면 이 컴퓨터 기준");
assert.strictEqual(limitResetAt("You've hit your limit · resets 3pm (Asia/Seoul)\n\nHere is why that happens and how to avoid it in your scripts…", now), undefined, "긴 답 앞머리 인용");
assert.strictEqual(limitResetAt("You've hit your limit · resets 3pm (Asia/Seoul)\nThat's the message format.", now), undefined, "짧은 답 첫 줄 인용");
assert.ok(typeof limitResetAt("You've hit your limit · resets 3pm (Asia/Seoul)\n/upgrade to increase your usage limit.", now) === "number", "요금제 안내 줄은 괜찮음");
assert.strictEqual(limitResetAt("You've hit your limit · resets 3pm (Asia/Seoul)\nThat's the limit message.", now), undefined, "한도 낱말이 든 설명 줄");
console.log("usageLimit ok");
