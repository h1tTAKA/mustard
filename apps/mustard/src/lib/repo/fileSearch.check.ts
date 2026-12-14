// fileSearch 점검 — node --experimental-strip-types src/lib/repo/fileSearch.check.ts
import assert from "node:assert";
import { nameMatches, parseGrepLine, ignoreCase } from "./fileSearch.ts";

const files = ["src/lib/chat/chatSessions.ts", "src/components/Chat.tsx", "docs/chat.md", "README.md", "src/app/page.tsx"];
assert.deepStrictEqual(nameMatches(files, "chat").slice(0, 3), ["docs/chat.md", "src/components/Chat.tsx", "src/lib/chat/chatSessions.ts"], "이름에 든 것 먼저, 짧은 경로 먼저");
assert.deepStrictEqual(nameMatches(files, "src page"), ["src/app/page.tsx"], "말 여러 개는 전부");
assert.deepStrictEqual(nameMatches(files, "  "), []);
assert.strictEqual(nameMatches(Array.from({ length: 200 }, (_, i) => `f${i}.ts`), "f").length, 50);

assert.deepStrictEqual(parseGrepLine("a:b.txt\u000012\u0000hello\tworld", "hello"), { file: "a:b.txt", line: 12, text: "hello  world" }, "파일 이름의 : 안전, 탭은 띄어쓰기");
assert.strictEqual(parseGrepLine("broken", "x"), null);
const long = parseGrepLine(`f\u00001\u0000${"x".repeat(500)}NEEDLE${"y".repeat(500)}`, "needle")!;
assert.ok(long.text.includes("NEEDLE") && long.text.startsWith("…") && long.text.endsWith("…") && long.text.length <= 162, "긴 줄은 찾은 곳 둘레");
assert.ok(ignoreCase("foo") && !ignoreCase("Foo"));
console.log("fileSearch ok");
