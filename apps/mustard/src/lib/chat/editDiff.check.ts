// editDiff 점검 — node --experimental-strip-types src/lib/chat/editDiff.check.ts
import assert from "node:assert";
import { editDiffOf, lineDiff, trimContext } from "./editDiff.ts";

assert.deepStrictEqual(lineDiff("a\nb\nc", "a\nB\nc"), [{ t: " ", s: "a" }, { t: "-", s: "b" }, { t: "+", s: "B" }, { t: " ", s: "c" }], "같은 줄은 그대로");
const e = editDiffOf("Edit", JSON.stringify({ file_path: "/r/x.ts", old_string: "const a = 1;", new_string: "const a = 2;\nconst b = 3;" }))!;
assert.ok(e.file === "/r/x.ts" && e.add === 2 && e.del === 1);
const w = editDiffOf("Write", JSON.stringify({ file_path: "n.md", content: "# t\nhi" }))!;
assert.ok(w.add === 2 && w.del === 0);
const me = editDiffOf("MultiEdit", JSON.stringify({ file_path: "m.ts", edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "d" }] }))!;
assert.ok(me.add === 2 && me.del === 2 && me.lines.some((l) => l.t === "@"), "수정 사이 구분");
const p = editDiffOf("apply_patch", JSON.stringify({ input: "*** Begin Patch\n*** Update File: src/a.py\n@@ def f():\n-    return 1\n+    return 2\n*** End Patch" }))!;
assert.ok(p.file === "src/a.py" && p.add === 1 && p.del === 1 && p.lines[0].t === "@");
assert.strictEqual(editDiffOf("Edit", '{"file_path":"x","old_str'), null, "잘린 입력은 null(원래 글로)");
assert.strictEqual(editDiffOf("Bash", JSON.stringify({ command: "ls" })), null);
const long = Array.from({ length: 30 }, (_, i) => `l${i}`).join("\n");
const t = trimContext(lineDiff(long, long.replace("l15", "L15")));
assert.ok(t.length < 12 && t[0].t === "@" && t.at(-1)!.t === "@", `둘레만 ${t.length}`);
const big = Array.from({ length: 600 }, (_, i) => `x${i}`).join("\n");
assert.strictEqual(lineDiff(big, big + "\ny").length, 1201, "아주 길면 비교 없이");
console.log("editDiff ok");
