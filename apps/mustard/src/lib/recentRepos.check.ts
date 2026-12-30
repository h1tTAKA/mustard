// recentRepos 점검 — node --experimental-strip-types src/lib/recentRepos.check.ts
import assert from "node:assert";
import { addRecent, dropRecent, parseRecent, seedRecent, shortPath } from "./recentRepos.ts";
const a = addRecent(addRecent([], "/a", 1), "/b", 2);
assert.deepStrictEqual(a.map((x) => x.path), ["/b", "/a"]);
assert.deepStrictEqual(addRecent(a, "/a/", 3), [{ path: "/a", at: 3 }, { path: "/b", at: 2 }], "같은 폴더는 하나로, 맨 앞으로");
assert.strictEqual(Array.from({ length: 30 }).reduce<ReturnType<typeof addRecent>>((l, _, i) => addRecent(l, `/r${i}`, i), []).length, 20);
assert.deepStrictEqual(dropRecent(a, "/b/").map((x) => x.path), ["/a"]);
assert.deepStrictEqual(seedRecent(a, ["/a", "/c", "/c/"]).map((x) => x.path), ["/b", "/a", "/c"], "있던 기록은 그대로, 없는 것만 뒤에");
for (const bad of [null, "", "{", "{}", '[1,{"path":3,"at":1},{"path":"","at":1}]']) assert.deepStrictEqual(parseRecent(bad), []);
assert.strictEqual(shortPath("/Users/x/p/r", "/Users/x"), "~/p/r");
assert.strictEqual(shortPath("/Users/xy/r", "/Users/x"), "/Users/xy/r", "앞 글자만 같은 폴더는 홈이 아님");
assert.ok(shortPath(`/${"d".repeat(80)}/repo`, "").endsWith("/repo"));
console.log("recentRepos OK");
