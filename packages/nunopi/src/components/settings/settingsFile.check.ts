// 설정 내보내기·가져오기 점검
import assert from "node:assert";
import { AKEYS, APKEYS, applySettings, BROWSER_KEYS, CHATKEYS, CKEYS, readSettings, setSetting, GKEYS, TKEYS, WKEYS } from "@mustard/core/settings";
import * as F from "./settingsFile.ts";
import { KNOWN_SETTINGS } from "./settingsKeys.ts";

const { LOCAL_ONLY } = F, every = () => true;
const exportSettings = (a: Record<string, unknown>) => F.exportSettings(a, every);
const readSettingsFile = (t: string, now: Record<string, unknown>) => { const r = F.readSettingsFile(t, now, every); return r && { values: r.values, skipped: r.skipped }; };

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
for (const k of [CKEYS.skipDelete, CKEYS.skipCloseTab, WKEYS.killTerminalsOnClose, BROWSER_KEYS.agentControl]) assert.ok(LOCAL_ONLY.includes(k), `안전을 낮추는 설정: ${k}`);
for (const [k, v] of [[BROWSER_KEYS.defaultZoom, 0], [CHATKEYS.width, "huge"], [TKEYS.cursorOpacity, 9], [TKEYS.minContrast, 99]] as const) assert.strictEqual(readSettingsFile(file({ [k]: v }), {})!.skipped, 1, k);
for (const [k, v] of [[APKEYS.uiFont, "toString"], ["git.draftProvider", "nope"], [TKEYS.gpuMode, "x"]]) assert.strictEqual(readSettingsFile(file({ [k]: v }), {})!.skipped, 1, k);
assert.deepStrictEqual(readSettingsFile(file({ "git.draftProvider": "codex-agent" }), {})!.values, { "git.draftProvider": "codex-agent" });
// 테마 — 이름이 같으면 내 것
const { BUILTIN_TERMINAL_THEMES } = await import("@mustard/core/terminalThemes");
const th = (name: string, i: number) => ({ ...BUILTIN_TERMINAL_THEMES[i], name });
const got = readSettingsFile(file({ [TKEYS.customThemes]: [th("Mine", 1), th("New", 1)] }), { [TKEYS.customThemes]: [th("Mine", 0)] })!.values[TKEYS.customThemes] as { name: string; colors: unknown }[];
assert.deepStrictEqual(got.map((x) => x.name), ["Mine", "New"]); assert.deepStrictEqual(got[0].colors, BUILTIN_TERMINAL_THEMES[0].colors);
assert.deepStrictEqual(readSettingsFile(file({ [TKEYS.customThemes]: [th("Mine", 1)] }), { [TKEYS.customThemes]: [th("Mine", 0)] }), { values: {}, skipped: 1 }, "더할 테마가 없으면 바뀐다고 안 함");
assert.deepStrictEqual(readSettingsFile(file({ [TKEYS.customThemes]: [th("Mine", 0)] }), { [TKEYS.customThemes]: [th("Mine", 0)] }), { values: {}, skipped: 0 }, "이미 있는 것은 못 쓴 것이 아님");
const many = Array.from({ length: 99 }, (_, i) => th(`t${i}`, 0)), over = readSettingsFile(file({ [TKEYS.customThemes]: [th("a", 1), th("b", 1)] }), { [TKEYS.customThemes]: many })!;
assert.deepStrictEqual([(over.values[TKEYS.customThemes] as unknown[]).length, over.skipped], [100, 1], "개수가 넘치면 알림");
// 고른 터미널 테마도 내보낸 그대로 들어감
const picked = { [TKEYS.themeDark]: th("Pick", 1), [TKEYS.themeLight]: th("Pick2", 0) };
assert.deepStrictEqual(readSettingsFile(F.exportSettings(picked, () => true).text, {}), { values: picked, skipped: 0 }); assert.strictEqual(readSettingsFile(file({ [TKEYS.themeDark]: { name: "x" } }), {})!.skipped, 1);
const big = readSettingsFile(file({ [TKEYS.themeDark]: { ...th("x".repeat(90_000), 0), junk: "y".repeat(90_000) } }), {})!; assert.ok(big.skipped === 0 && JSON.stringify(big.values).length < 2000, "긴 이름·모르는 칸은 저장하지 않음");
// 예전 방식으로 저장된 글자 굵기 — 앱이 읽는 값(400·700)으로 받고, 자기 파일이면 바뀔 것 없음
const old = { [TKEYS.fontWeight]: "bold", [TKEYS.fontWeightBold]: "normal" }, oldFile = exportSettings(old).text;
assert.deepStrictEqual(readSettingsFile(oldFile, {}), { values: { [TKEYS.fontWeight]: 700, [TKEYS.fontWeightBold]: 400 }, skipped: 0 });
assert.deepStrictEqual([readSettingsFile(oldFile, old), readSettingsFile(oldFile, { [TKEYS.fontWeight]: 700, [TKEYS.fontWeightBold]: 400 })], [{ values: {}, skipped: 0 }, { values: {}, skipped: 0 }]);
for (const bad of ["heavy", 5000, 0]) assert.strictEqual(readSettingsFile(file({ [TKEYS.fontWeight]: bad }), {})!.skipped, 1, String(bad));
assert.deepStrictEqual(readSettingsFile(file({ [TKEYS.fontWeight]: 450 }), { [TKEYS.fontWeight]: 500 }), { values: {}, skipped: 0 }, "화면에 같게 보이면 바뀐다고 안 함");
// 화면에 없는 섹션은 안 바꿈, 이름을 돌려줌
assert.deepStrictEqual(F.readSettingsFile(file({ [TKEYS.fontSize]: 14, [APKEYS.uiZoom]: 1.2 }), {}, (s) => s === "set-appearance"), { values: { [APKEYS.uiZoom]: 1.2 }, labels: ["settings.uiZoom"], skipped: 1 });
// 기본값을 그대로 내보낸 파일은 전부 받아들여야 함(범위·값 표가 실제 기본값과 어긋나면 여기서 걸림)
const { SETTING_DEFAULTS } = await import("@mustard/core/settings");
const base = Object.fromEntries(KNOWN_SETTINGS.flatMap((s) => s.keys).filter((k) => !LOCAL_ONLY.includes(k) && k in SETTING_DEFAULTS).map((k) => [k, SETTING_DEFAULTS[k]]));
assert.deepStrictEqual(readSettingsFile(file(base), {}), { values: {}, skipped: 0 });
// 되돌리기 — 그 뒤에 또 바꾼 것은 둠
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
setSetting(TKEYS.fontSize, 11);
const undo = applySettings({ [TKEYS.fontSize]: 14, [TKEYS.lineHeight]: 1.5, [APKEYS.uiZoom]: 1.2 }); setSetting(APKEYS.uiZoom, 1.3); undo();
assert.deepStrictEqual(readSettings(), { [TKEYS.fontSize]: 11, [APKEYS.uiZoom]: 1.3 });
console.log("settingsFile ok");
