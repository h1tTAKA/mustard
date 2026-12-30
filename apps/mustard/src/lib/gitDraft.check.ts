// gitDraft 점검 — node src/lib/gitDraft.check.ts
import assert from "node:assert";
import { cleanDraft, draftPrompt, joinDraft, splitDraft } from "./gitDraft.ts";

const c = { branch: "feat/x", files: "a.ts | 2 +-", patch: "+x", log: "feat: 앞 커밋", commits: "- feat: x", template: "## 요약", hidden: [".env"] };
const p = draftPrompt("commit", c, { locale: "ko", rules: "끝에 이슈 번호", hint: "" });
assert.ok(p.includes("끝에 이슈 번호") && p.includes("feat: 앞 커밋") && p.includes(".env") && !p.includes("## 요약") && !p.includes("already typed"));
assert.ok(draftPrompt("pr", c, { locale: "ko" }).includes("## 요약"));
assert.ok(draftPrompt("commit", { ...c, patch: "" }, { locale: "ko" }).includes("too large"));
assert.equal(cleanDraft("```text\nfeat: a\n\nbody\n```"), "feat: a\n\nbody");
assert.equal(cleanDraft('"feat: a"'), "feat: a");
const code = "```sh\na\n```\nmid\n```sh\nb\n```"; assert.equal(cleanDraft(code), code, "코드 블록 둘은 울타리로 안 봄");
for (const [t, b] of [["제목", "본문\n\n둘째"], ["제목", ""], ["", "본문만"]]) assert.deepStrictEqual(splitDraft(joinDraft(t, b)), { title: t, body: b }); // 되돌리기가 그대로 돌아오게
console.log("gitDraft ok");
