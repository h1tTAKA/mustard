// toolForm 점검 — node --experimental-strip-types src/lib/toolForm.check.ts
import assert from "node:assert";
import { pairs, splitCommand } from "./toolForm.ts";

assert.deepStrictEqual(splitCommand("npx -y  @a/b"), ["npx", "-y", "@a/b"]);
assert.deepStrictEqual(splitCommand(`node "/a b/c.js" --x='1 2' "" a\\ b`), ["node", "/a b/c.js", "--x=1 2", "", "a b"]);
assert.deepStrictEqual(splitCommand("  "), []);
assert.throws(() => splitCommand('node "x'));
assert.deepStrictEqual(pairs("A=1=2\n\n B = x", "="), { A: "1=2", B: " x" });
assert.deepStrictEqual(pairs("Authorization: Bearer a:b", ":"), { Authorization: "Bearer a:b" });
assert.throws(() => pairs("nope", "=")); assert.throws(() => pairs("=x", "="));
console.log("toolForm ok");
