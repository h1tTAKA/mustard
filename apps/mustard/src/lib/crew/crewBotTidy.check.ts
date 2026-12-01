// crewBotTidy 점검 — MUSTARD_CREW_DIR=<임시> MUSTARD_BOTS_DIR=<임시> node --experimental-strip-types src/lib/crew/crewBotTidy.check.ts
import assert from "node:assert";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyOps, commitTidy, isProtected, parseOps, readMemory, readTidy, setTidyMode, tidyInput, undoTidy, writeTidy } from "./crewBotTidy.ts";
import { applyBotOp, botHome } from "./crewBots.ts";

assert.ok(process.env.MUSTARD_CREW_DIR && process.env.MUSTARD_BOTS_DIR, "임시 디렉터리 둘 다 필수(실 데이터 보호)");
const bot = applyBotOp({ op: "create", name: "Tidy Bot", mission: "m" })[0].id;

const mem = [
  "# Memory", "",
  "- 2026-11-30 Owner prefers short answers",          // 3 보호 아님(prefers는 문장)
  "- 2026-11-29 rule: never push to main",              // 4 보호
  "- 2026-11-28 Repo uses pnpm",                        // 5
  "- 2026-11-27 Project uses pnpm workspaces",          // 6
  "- 2026-11-26 항상 한국어로 답하기",                     // 7 보호
  "- 2026-11-25 token ghp_abcdefghijklmnopqrstuvwxyz0123", // 8 비밀
  "- 2026-11-24 CI is on GitHub Actions",               // 9
  "- 2026-11-23 Old staging URL is staging.example.com", // 10
  "| table | row |",                                      // 사실 아님
].join("\n");

// ref·잠금
const inp = tidyInput(mem);
assert.strictEqual(inp.facts, 8, "제목·빈 줄·표는 사실 아님");
assert.ok(inp.text.includes("[locked] - 2026-11-29 rule: never push to main") && inp.text.includes("[locked] - 2026-11-26 항상") && inp.text.includes("[locked] [secret hidden]") && !inp.text.includes("ghp_"), "보호·비밀 잠금, 비밀은 안 보임");
const ref = (n: number) => [...inp.refs.keys()].find((k) => k.startsWith(`L${n}#`))!;
assert.ok(ref(5) && ref(6) && !ref(4) && !ref(8), "보호·비밀 줄엔 ref 없음");
assert.ok(inp.text.includes("[locked] - 2026-11-30 Owner prefers short answers"), "선호 문장도 잠금");
const fenced = tidyInput("- a\n```\n- in code\n```\n- b\n  continued line");
const cm = "- 2026-01-01 one\n- 2026-01-02 two\n  more about two\n  token sk-abcdefghijklmnopqrstuv\n- 2026-01-03 three\n- 2026-01-04 four\n- 2026-01-05 five\n- 2026-01-06 six\n- 2026-01-07 seven\n- 2026-01-08 eight";
const ci = tidyInput(cm);
assert.ok(!ci.text.includes("sk-abc") && ci.text.includes("[locked] [secret hidden]"), "이어진 줄의 비밀도 가림");
assert.strictEqual(applyOps(cm, { merge: [], retire: [{ ref: [...ci.refs.keys()][1], why: "" }] }, "d"), null, "이어진 줄이 딸린 줄은 안 뺌(건너뜀)");
const sub = "- 2026-01-01 one\n- 2026-01-02 parent\n\n  - 2026-01-02 child\n- 2026-01-03 three\n- 2026-01-04 four\n- 2026-01-05 five\n- 2026-01-06 six\n- 2026-01-07 seven";
const lazy = "- 2026-01-01 x\n- 2026-01-02 a\nmore about a\n- 2026-01-03 three\n- 2026-01-04 four\n- 2026-01-05 five\n- 2026-01-06 six\n- 2026-01-07 seven";
const lr = [...tidyInput(lazy).refs.keys()];
const lz = applyOps(lazy, { merge: [], retire: [{ ref: lr[1], why: "" }, { ref: lr[4], why: "" }] }, "d")!;
assert.ok(lz.after.includes("- 2026-01-02 a") && !lz.after.includes("2026-01-04 four") && lz.retired === 1, "들여쓰지 않은 이어진 글이 딸린 줄은 건너뛰고 나머지는 적용");
const plain = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight";
assert.ok(!applyOps(plain, { merge: [], retire: [{ ref: [...tidyInput(plain).refs.keys()][2], why: "" }] }, "d")!.after.includes("three"), "글머리 없는 기억은 줄마다 따로");
assert.strictEqual(applyOps(sub, { merge: [], retire: [{ ref: [...tidyInput(sub).refs.keys()][1], why: "" }] }, "d"), null, "하위 글머리가 딸린 줄도 안 뺌");
assert.ok(fenced.facts === 3 && fenced.refs.size === 2 && fenced.text.includes("[locked] continued line") && !fenced.text.includes("in code"), "코드 울타리 안은 사실 아님, 이어진 줄은 잠금");
assert.ok(isProtected("- 2026-01-01 Always run tests first") && isProtected("decision: use SQLite") && !isProtected("- 2026-01-01 The always-on server"), "보호 판정");

// 답 읽기
assert.deepStrictEqual(parseOps('ok {"merge":[{"keep":"L5#x","drop":["L6#y"]}],"retire":[{"ref":"L10#z","why":"old"}]} done'), { merge: [{ keep: "L5#x", drop: ["L6#y"] }], retire: [{ ref: "L10#z", why: "old" }] });
assert.throws(() => parseOps("nothing"), /noJson/);
assert.strictEqual(applyOps(mem, { merge: [], retire: [] }, "2026-12-02"), null, "할 것 없음");

// 적용 — 남길 줄(keep)은 그대로, 뺀 줄은 archive
const r = applyOps(mem, { merge: [{ keep: ref(6), drop: [ref(5)] }], retire: [{ ref: ref(10), why: "staging removed" }] }, "2026-12-02")!;
const after = r.after.split("\n");
assert.strictEqual(after[4], "- 2026-11-27 Project uses pnpm workspaces", "남길 줄은 글자 그대로(새 글 없음)");
assert.ok(!r.after.includes("Repo uses pnpm") && !r.after.includes("staging") && r.after.includes("ghp_") && r.after.includes("| table"), "뺀 줄만 빠짐, 나머지 그대로");
assert.ok(r.merged === 1 && r.retired === 1 && r.archive.length === 2 && r.archive[0].includes('merged into "- 2026-11-27 Project uses pnpm workspaces": - 2026-11-28 Repo uses pnpm') && r.archive[1].includes("retired (staging removed)"));

// 거절
assert.strictEqual(applyOps(mem, { merge: [], retire: [{ ref: "L4#0000", why: "" }] }, "d"), null, "보호 줄은 건너뜀");
assert.strictEqual(applyOps(mem, { merge: [], retire: [{ ref: ref(5).replace(/#.*/, "#ffff"), why: "" }] }, "d"), null, "지문 안 맞음(그사이 바뀜) 건너뜀");
assert.strictEqual(applyOps(mem, { merge: [{ keep: ref(6), drop: [ref(5)] }], retire: [{ ref: ref(5), why: "" }, { ref: "L99#zzzz", why: "" }] }, "d")!.retired, 0, "두 번 쓴 ref·없는 ref는 그 연산만 건너뛰고 나머지 적용");
assert.strictEqual(applyOps(mem, { merge: [{ keep: ref(5), drop: [] }], retire: [] }, "d"), null, "뺄 줄 없는 합치기는 할 것 없음");
assert.strictEqual(applyOps(mem, { merge: [{ keep: "L4#0000", drop: [ref(5)] }], retire: [] }, "d"), null, "보호 줄은 keep도 못 함(건너뜀)");
const capped = applyOps(mem, { merge: [], retire: [ref(5), ref(6), ref(9)].map((x) => ({ ref: x, why: "" })) }, "d")!;
assert.ok(capped.retired === 2 && capped.after.includes("CI is on GitHub Actions"), "8줄의 25% = 2줄까지, 넘는 건 건너뜀");

// 파일 — 적용·archive·되돌리기
writeFileSync(join(botHome(bot), "MEMORY.md"), mem);
const e = commitTidy(bot, mem, r, 1000);
assert.strictEqual(readMemory(bot), r.after);
assert.ok(readFileSync(join(botHome(bot), "memory", "archive.md"), "utf8").includes("retired (staging removed)"));
assert.throws(() => commitTidy(bot, mem, r, 1001), /changedDuring/, "그사이 바뀌었으면 중단");
const st = readTidy(bot);
assert.ok(st.mode === "night" && st.history.length === 0, "기본 매일 밤");
writeTidy(bot, { ...st, history: [e] });
undoTidy(bot, 1000);
assert.strictEqual(readMemory(bot), mem, "되돌림");
assert.throws(() => undoTidy(bot, 1000), /no such tidy/, "두 번 안 됨");
writeTidy(bot, { ...readTidy(bot), history: [{ ...e, at: 2000 }] });
assert.throws(() => undoTidy(bot, 2000), /memory changed/, "정리 뒤 바뀌었으면 안 되돌림");
assert.strictEqual(setTidyMode(bot, "week").mode, "week");
assert.throws(() => setTidyMode(bot, "hourly"), /night, week or off/);
console.log("crewBotTidy OK");
