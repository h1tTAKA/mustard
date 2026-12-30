// 설정 이름 ↔ 저장 키 표 점검(#1507)
import assert from "node:assert";
import { readFileSync } from "node:fs";
import * as core from "@mustard/core/settings";
import { KNOWN_SETTINGS, NOT_SETTINGS, changedAgents, settingOf } from "./settingsKeys.ts";
import { SETTINGS_SEARCH } from "./settingsSearchIndex.ts";

// 새 설정을 만들고 표에 안 넣으면 여기서 걸림
const all = [core.TKEYS, core.BROWSER_KEYS, core.UPDATE_KEYS, core.AKEYS, core.CHATKEYS, core.VOICEKEYS, core.NKEYS, core.WKEYS, core.EKEYS, core.CKEYS, core.APKEYS, core.GKEYS, core.CUKEYS, core.ARCHKEYS].flatMap((o) => Object.values(o).filter((v): v is string => typeof v === "string"));
const known = KNOWN_SETTINGS.flatMap((s) => s.keys);
for (const k of all) assert.ok(known.includes(k) || NOT_SETTINGS.includes(k), `표에 없는 설정 키: ${k}`);
assert.strictEqual(new Set(known).size, known.length, "한 키는 한 줄에만");
assert.strictEqual(new Set(KNOWN_SETTINGS.map((s) => s.label)).size, KNOWN_SETTINGS.length);
const msgs = readFileSync(new URL("../../../../core/src/i18n/messages.ts", import.meta.url), "utf8");
for (const s of KNOWN_SETTINGS) assert.strictEqual(msgs.split(`"${s.label}":`).length - 1, 3, `문구 키 없음/중복: ${s.label}`);
// 검색에서도 찾혀야 함
for (const s of KNOWN_SETTINGS) assert.ok((SETTINGS_SEARCH[s.section] ?? []).some((it) => it === s.label || (Array.isArray(it) && it[0] === s.label)), `검색 색인에 없음: ${s.section} ${s.label}`);

// 바뀜 판정
const { isChanged } = core;
assert.strictEqual(isChanged({}, core.TKEYS.fontSize), false);
assert.strictEqual(isChanged({ [core.TKEYS.fontSize]: 12 }, core.TKEYS.fontSize), false, "기본값과 같으면 바꾼 것 아님");
assert.strictEqual(isChanged({ [core.TKEYS.fontSize]: 14 }, core.TKEYS.fontSize), true);
assert.strictEqual(isChanged({ [core.CUKEYS.explainProvider]: "" }, core.CUKEYS.explainProvider), false, "빈 글 = 기본");
assert.strictEqual(isChanged({ [core.TKEYS.colorOverridesDark]: {} }, core.TKEYS.colorOverridesDark), false);
assert.strictEqual(isChanged({ [core.NKEYS.agentAsk]: false }, core.NKEYS.agentAsk), true, "끔도 정한 것");

assert.strictEqual(isChanged({ [core.TKEYS.themeSeparateLight]: false }, core.TKEYS.themeSeparateLight), true, "정한 적 없으면 켬이라 끔은 바꾼 것");
assert.strictEqual(isChanged({ [core.TKEYS.themeSeparateLight]: true }, core.TKEYS.themeSeparateLight), false);
assert.ok(settingOf("settings.catchupDiff")!.also?.includes(core.GKEYS.autoExplainCommits));

// 되돌리기 = 키 지움, 돌려준 함수로 취소
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
core.setSetting(core.TKEYS.gpuMode, "off"); core.setSetting(core.TKEYS.gpu, false); core.setSetting(core.TKEYS.fontSize, 14);
const undo = core.resetSettings(settingOf("settings.terminalGpu")!.keys);
assert.deepStrictEqual(core.readSettings(), { [core.TKEYS.fontSize]: 14 }, "옛 키까지 지우고 다른 설정은 그대로");
core.setSetting(core.TKEYS.fontSize, 15); undo();
assert.deepStrictEqual(core.readSettings(), { [core.TKEYS.fontSize]: 15, [core.TKEYS.gpuMode]: "off", [core.TKEYS.gpu]: false }, "그 사이 바꾼 것은 지키고 되살림");
assert.deepStrictEqual(changedAgents({ "agent.args.codex": "", "agent.env.claude": "K=v", "agent.perm.claude": "auto", "agent.used.pi": 3 }), ["claude"]);
console.log("settingsKeys ok");
