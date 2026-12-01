// crewBotLook 점검 — MUSTARD_CREW_DIR=<임시> MUSTARD_BOTS_DIR=<임시> node --experimental-strip-types src/lib/crew/crewBotLook.check.ts
import assert from "node:assert";
import { readOnlyAllowed, readOnlyCommand } from "./crewBotLook.ts";

// 읽기 전용 판정
for (const ok of ["git log --oneline -20", "git status", "git diff main...HEAD", "git show HEAD~1", "git branch -a", "git remote -v", "gh pr list --state open", "gh pr view 12 --comments", "gh run list --limit 5", "gh pr checks 12", "gh api repos/o/r/pulls", "ls -la", "cat README.md", "rg TODO src", "find . -name '*.ts'"])
  assert.ok(readOnlyCommand(ok), `허용: ${ok}`);
for (const no of ["git push", "git commit -m x", "git checkout main", "git branch -D x", "git -c core.pager=sh log", "git diff --output=x", "git log; rm -rf x", "git log && git push", "cat a > b", "ls | sh", "echo $(rm x)", "echo `rm x`", "gh pr merge 1", "gh pr comment 1 -b hi", "gh api -X POST repos/o/r/issues", "gh api repos/o/r/issues -f title=x", "find . -delete", "find . -exec rm {} ;", "rm x", "npm install", "curl x", "python -c 1", "git log\nrm x", ""])
  assert.ok(!readOnlyCommand(no), `거절: ${JSON.stringify(no)}`);
assert.ok(readOnlyAllowed("Read", { file_path: "/x" }) && readOnlyAllowed("Grep", {}) && readOnlyAllowed("mcp__mustard__bot_item_list", {}));
assert.ok(!readOnlyAllowed("Edit", {}) && !readOnlyAllowed("Write", {}) && !readOnlyAllowed("mcp__mustard__bot_item_add", {}) && !readOnlyAllowed("mcp__mustard__bot_automation_add", {}) && !readOnlyAllowed("mcp__mustard__browser_click", {}));
assert.ok(readOnlyAllowed("Bash", { command: "git log -5" }) && !readOnlyAllowed("Bash", { command: "git push" }) && !readOnlyAllowed("Bash", {}));
console.log("crewBotLook OK");
