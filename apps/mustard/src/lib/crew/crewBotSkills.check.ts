// crewBotSkills 점검 — node --experimental-strip-types src/lib/crew/crewBotSkills.check.ts (임시 폴더만 씀)
import assert from "node:assert";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, listSkills, SKILL_BYTES } from "./crewBotSkills.ts";

assert.strictEqual(describe("---\nname: x\ndescription: \"When writing release notes\"\n---\n# Steps"), "When writing release notes");
assert.strictEqual(describe("# Release notes\n\nsteps"), "Release notes", "앞머리 없으면 첫 줄");
assert.strictEqual(describe(""), "");

const home = mkdtempSync(join(tmpdir(), "skills-"));
assert.deepStrictEqual(listSkills(home), { skills: [], skipped: 0 }, "skills 폴더 없음");
const add = (name: string, text: string) => { mkdirSync(join(home, "skills", name), { recursive: true }); writeFileSync(join(home, "skills", name, "SKILL.md"), text); };
add("release-notes", "---\nname: release-notes\ndescription: How to write release notes\n---\n1. ...");
add("bad name", "x");
add("big", "x".repeat(SKILL_BYTES + 1));
mkdirSync(join(home, "skills", "empty"));
mkdirSync(join(home, "skills", ".hidden"));
const outside = mkdtempSync(join(tmpdir(), "outside-")); writeFileSync(join(outside, "SKILL.md"), "secret steps");
symlinkSync(outside, join(home, "skills", "linked"));
let r = listSkills(home);
assert.deepStrictEqual(r.skills.map((k) => [k.name, k.description]), [["release-notes", "How to write release notes"]]);
assert.strictEqual(r.skipped, 4, "이름·크기·SKILL.md 없음·링크(숨김은 안 셈)");
for (let i = 0; i < 25; i++) add(`s${String(i).padStart(2, "0")}`, `# skill ${i}`);
r = listSkills(home);
assert.ok(r.skills.length === 20 && r.skipped === 4 + 6, "20개까지");
const home2 = mkdtempSync(join(tmpdir(), "skills2-"));
mkdirSync(join(outside, "x")); writeFileSync(join(outside, "x", "SKILL.md"), "# outside");
symlinkSync(outside, join(home2, "skills"));
assert.deepStrictEqual(listSkills(home2), { skills: [], skipped: 1 }, "skills 폴더 자체가 링크면 안 읽음");
console.log("crewBotSkills OK");
