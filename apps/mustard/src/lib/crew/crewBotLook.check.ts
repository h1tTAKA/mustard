// crewBotLook 점검 — MUSTARD_CREW_DIR=<임시> MUSTARD_BOTS_DIR=<임시> node --experimental-strip-types src/lib/crew/crewBotLook.check.ts
import assert from "node:assert";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addSuggestions, feedback, lookDue, parseSuggestions, readLook, readSuggestions, readOnlyAllowed, readOnlyCommand, setLook, setSuggestion, slackAllowed } from "./crewBotLook.ts";
import { applyBotOp, botHome } from "./crewBots.ts";

// 읽기 전용 판정
for (const ok of ["git log --oneline -20", "git status", "git diff main...HEAD", "git show HEAD~1", "git branch -a", "git remote -v", "gh pr list --state open", "gh pr view 12 --comments", "gh run list --limit 5", "gh pr checks 12", "ls -la", "cat README.md", "grep -rn TODO src", "find . -name index.ts"])
  assert.ok(readOnlyCommand(ok), `허용: ${ok}`);
for (const no of ["git push", "git commit -m x", "git checkout main", "git branch -D x", "git -c core.pager=sh log", "git diff --output=x", "git log; rm -rf x", "git log && git push", "cat a > b", "ls | sh", "echo $(rm x)", "echo `rm x`", "gh pr merge 1", "gh pr comment 1 -b hi", "gh api -X POST repos/o/r/issues", "gh api repos/o/r/issues -f title=x", "find . -delete", "find . -exec rm {} ;", "rm x", "npm install", "curl x", "python -c 1", "git log\nrm x", "", "find . -ex''ec rm {} +", "find . -de\\lete", "git -\\-output=/tmp/x log", "gh api repos/o/r/pulls", "rg --pre rm x .", "tree -o x", "file -C", "git diff --ext-diff", "cat $HOME/.ssh/id_rsa", "gh pr view 1 --web", "find . -{ex,}ec rm {} +", "git log -{--output=/tmp/x,}", "find . -name *.ts", "cat ~/.ssh/id_rsa"])
  assert.ok(!readOnlyCommand(no), `거절: ${JSON.stringify(no)}`);
assert.ok(readOnlyAllowed("Read", { file_path: "/x" }) && readOnlyAllowed("Grep", {}) && readOnlyAllowed("mcp__mustard__bot_item_list", {}));
assert.ok(!readOnlyAllowed("WebFetch", {}) && !readOnlyAllowed("WebSearch", {}) && !readOnlyAllowed("Task", {}) && !readOnlyAllowed("MultiEdit", {}), "웹·하위 에이전트·편집 안 됨");
assert.ok(!readOnlyAllowed("Edit", {}) && !readOnlyAllowed("Write", {}) && !readOnlyAllowed("mcp__mustard__bot_item_add", {}) && !readOnlyAllowed("mcp__mustard__bot_automation_add", {}) && !readOnlyAllowed("mcp__mustard__browser_click", {}));
assert.ok(readOnlyAllowed("Bash", { command: "git log -5" }) && !readOnlyAllowed("Bash", { command: "git push" }) && !readOnlyAllowed("Bash", {}));

// 설정·슬롯 — 기본 꺼짐, 켠 뒤 평일 슬롯만
assert.ok(process.env.MUSTARD_CREW_DIR && process.env.MUSTARD_BOTS_DIR, "임시 디렉터리 둘 다 필수(실 데이터 보호)");
const bot = applyBotOp({ op: "create", name: "Look Bot", mission: "m" })[0].id;
const L = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const mon8 = L(2026, 11, 30, 8);
assert.ok(!readLook(bot).on && lookDue(readLook(bot), mon8 + 1e9) === null, "기본 꺼짐");
const s = setLook(bot, { on: true, focus: "  PR   리뷰  " }, mon8);
assert.ok(s.on && s.preset === "twice" && s.focus === "PR 리뷰");
assert.strictEqual(lookDue(s, L(2026, 11, 30, 8, 59)), null);
assert.strictEqual(lookDue(s, L(2026, 11, 30, 9, 1)), L(2026, 11, 30, 9), "9시");
assert.strictEqual(lookDue({ ...s, last: L(2026, 12, 4, 14) }, L(2026, 12, 6, 12)), null, "주말엔 안 돎");
assert.throws(() => setLook(bot, { preset: "hourly" }), /preset/);
assert.throws(() => setLook(bot, { preset: "toString" }), /preset/, "상속 이름 거절");

// 제안 — 검증·중복·자격증명 링크
const parsed = parseSuggestions(`ok {"suggestions":[
  {"title":"PR #12 리뷰 대기 3일째","why":"리뷰 요청이 3일째","ask":"PR 12 리뷰해 줘","link":"https://github.com/o/r/pull/12?x=1"},
  {"title":"토큰 링크","ask":"x","link":"https://u:p@example.com/a"},
  {"title":"","ask":"빈 제목"},
  {"title":"CI 실패","ask":"CI 봐 줘","link":"https://x.com/run?token=abc"},
  {"title":"a","ask":"a"},{"title":"b","ask":"b"},{"title":"c","ask":"c"},{"title":"d","ask":"d"}]}`);
assert.strictEqual(parsed.length, 5, "회당 5개, 빈 제목은 버림");
assert.ok(!parsed[1].link && !parsed[2].link && parsed[0].key === "https://github.com/o/r/pull/12", "자격증명 링크 버림, 키는 쿼리 뺀 링크");
assert.throws(() => parseSuggestions("nothing"), /noJson/);
assert.strictEqual(parseSuggestions('I found {a} things. {"suggestions":[{"title":"x","ask":"y"}]}').length, 1, "앞 글의 중괄호 무시");
assert.strictEqual(parseSuggestions('{"suggestions":[{"title":"t","ask":"key sk-abcdefghijklmnopqrstu"},{"title":"u","ask":"x","link":"https://me@host/x"}]}').length, 1, "비밀 든 제안 버림, 사용자명 링크는 링크만 버림");
const ko = parseSuggestions('{"suggestions":[{"title":"빌드 실패","ask":"x"},{"title":"리뷰 대기","ask":"y"}]}');
assert.ok(ko[0].key !== ko[1].key && ko[0].key === "t:빌드 실패", "한글 제목 키");
const now = L(2026, 12, 1, 9);
assert.strictEqual(addSuggestions(bot, parsed, now), 5);
assert.strictEqual(addSuggestions(bot, parseSuggestions('{"suggestions":[{"title":"PR 12 again","ask":"x","link":"https://github.com/o/r/pull/12/"}]}'), now), 0, "같은 링크는 다시 안 넣음");
const first = readSuggestions(bot)[0];
setSuggestion(bot, first.id, "started", now);
assert.ok(feedback(bot, now).started.includes(first.title) && feedback(bot, now).open.length === 4);
addSuggestions(bot, [], now + 4 * 86_400_000);
assert.ok(readSuggestions(bot).filter((x) => x.state === "open").length === 0, "3일 넘게 열린 건 자동 무시");
// Slack(#1434) — 봇 폴더 안 읽기·할 일·봇 목록만, 명령·밖 파일·숨김·링크로 밖 안 됨
const home = botHome(bot);
writeFileSync(join(home, "notes.md"), "x");
mkdirSync(join(home, ".secret"), { recursive: true }); writeFileSync(join(home, ".secret", "k"), "x");
const outside = mkdtempSync(join(tmpdir(), "out-")); writeFileSync(join(outside, "f"), "x"); symlinkSync(outside, join(home, "link"));
assert.ok(slackAllowed("Read", { file_path: join(home, "notes.md") }, home) && slackAllowed("Read", { file_path: "notes.md" }, home));
assert.ok(slackAllowed("mcp__mustard__bot_item_list", {}, home) && !slackAllowed("mcp__mustard__bot_list", {}, home), "봇 목록은 Slack에 안 보임");
for (const [tool, input] of [["Bash", { command: "ls" }], ["Read", { file_path: "/etc/hosts" }], ["Read", { file_path: join(home, "..", "x") }], ["Read", { file_path: join(home, ".secret", "k") }], ["Read", { file_path: join(home, "link", "f") }], ["Grep", { path: home }], ["Glob", { path: home, pattern: "../../**/*" }], ["WebFetch", {}], ["mcp__mustard__bot_ask", {}]] as const)
  assert.ok(!slackAllowed(tool, input as Record<string, unknown>, home), `Slack 거절: ${tool} ${JSON.stringify(input)}`);
console.log("crewBotLook OK");
