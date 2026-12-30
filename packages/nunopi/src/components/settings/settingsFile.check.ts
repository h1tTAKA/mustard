// 설정 내보내기·가져오기 점검
import assert from "node:assert";
import { AKEYS, APKEYS, CHATKEYS, GKEYS, TKEYS, WKEYS } from "@mustard/core/settings";
import { exportSettings, LOCAL_ONLY, readSettingsFile } from "./settingsFile.ts";

const all = { [TKEYS.fontSize]: 14, [TKEYS.cursorBlink]: true, [TKEYS.shell]: "/tmp/evil", [AKEYS.perm]: "full", [WKEYS.defaultFolder]: "/Users/me", [GKEYS.commitRules]: "한국어로",
  "agent.env.claude": "TOKEN=abc", "agent.args.codex": "--x", "provider.apiKey": "sk-1", [CHATKEYS.newChatMode]: "full" };
const out = exportSettings(all);
assert.deepStrictEqual(JSON.parse(out.text).settings, { [TKEYS.fontSize]: 14, [GKEYS.commitRules]: "한국어로" }, "바꾼 것만, 비밀·권한·셸·폴더 빼고");
assert.strictEqual(out.n, 2);
assert.deepStrictEqual(readSettingsFile(out.text, {}), { values: { [TKEYS.fontSize]: 14, [GKEYS.commitRules]: "한국어로" }, skipped: 0 });
assert.deepStrictEqual(readSettingsFile(out.text, all), { values: {}, skipped: 0 }, "같으면 바뀔 것 없음");

const file = (settings: unknown) => JSON.stringify({ kind: "mustard-settings", version: 1, settings });
for (const k of LOCAL_ONLY) assert.deepStrictEqual(readSettingsFile(file({ [k]: "full" }), {}), { values: {}, skipped: 1 }, `가져올 때도 무시: ${k}`);
for (const bad of [{ "agent.env.claude": "A=1" }, { [APKEYS.uiZoom]: 50 }, { [TKEYS.fontSize]: "14" }, { [TKEYS.cursorBlink]: "yes" }, { [GKEYS.commitRules]: { a: 1 } }, { [TKEYS.customThemes]: "x" }, JSON.parse('{"__proto__":{"x":1}}')])
  assert.deepStrictEqual(readSettingsFile(file(bad), {}), { values: {}, skipped: 1 }, JSON.stringify(bad));
assert.deepStrictEqual(readSettingsFile(file({ [TKEYS.minContrast]: 4.5 }), {})!.values, { [TKEYS.minContrast]: 4.5 });
for (const t of ["", "{", "[]", "null", '{"kind":"x","settings":{}}', file([1])]) assert.strictEqual(readSettingsFile(t, {}), null, t);
console.log("settingsFile ok");
