// crewBotTools 점검 — MUSTARD_CREW_DIR=<임시> MUSTARD_BOTS_DIR=<임시> node --experimental-strip-types src/lib/crew/crewBotTools.check.ts
import assert from "node:assert";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installedServers, mcpAllowed, readMcp, writeMcp } from "./crewBotTools.ts";
import { applyBotOp, botHome } from "./crewBots.ts";

assert.ok(process.env.MUSTARD_CREW_DIR && process.env.MUSTARD_BOTS_DIR, "임시 디렉터리 둘 다 필수(실 데이터 보호)");
const bot = applyBotOp({ op: "create", name: "Tools Bot", mission: "m" }).find((x) => x.name === "Tools Bot")!.id;

// 허용 판정 — mcp 아닌 도구는 무관, all이면 다, 목록이면 그것과 mustard만
assert.ok(mcpAllowed("Bash", ["github"]) && mcpAllowed("mcp__notion__search", "all"));
assert.ok(mcpAllowed("mcp__github__list_prs", ["github"]) && mcpAllowed("mcp__mustard__bot_item_list", []));
assert.ok(!mcpAllowed("mcp__notion__search", ["github"]) && !mcpAllowed("mcp__notion__search", []));
assert.ok(!mcpAllowed("mcp__mustard__x__t", []) && !mcpAllowed("mcp__a__b__t", ["a"]), "__로 다른 서버를 흉내 못 냄");
assert.ok(mcpAllowed("mcp__my_srv__t", ["my.srv"]), "Claude가 바꾸는 글자(.→_)도 맞춤");

// 저장 — 기본 all, 깨진 파일도 all, mustard는 목록에서 빼고(늘 허용), 이상한 값은 거절
assert.strictEqual(readMcp(bot), "all");
assert.deepStrictEqual(writeMcp(bot, ["github", "github", "mustard", "../x", 3, "my.srv", "my_srv"]), ["github", "my_srv"], "도구 이름 모양으로, 겹치면 하나");
assert.deepStrictEqual(readMcp(bot), ["github", "my_srv"]);
assert.throws(() => writeMcp(bot, "some"), /mcp must be/);
assert.deepStrictEqual(writeMcp(bot, ["a..b", "github", "my_srv"]), ["github", "my_srv"], "바꾼 뒤 __가 되면 거절");
assert.throws(() => writeMcp("nope", "all"), /not a bot/);
writeFileSync(join(botHome(bot), "tools.json"), "{bad");
assert.strictEqual(readMcp(bot), "all", "깨지면 all");

// 설치된 서버 — 이름만, 하위 표·mustard 제외
const d = mkdtempSync(join(tmpdir(), "mcpcfg-"));
writeFileSync(join(d, "c.json"), JSON.stringify({ mcpServers: { github: { env: { TOKEN: "secret" } }, mustard: {}, "bad name": {}, "a__b": {}, "my.srv": {}, my_srv: {}, "x..y": {} }, projects: { "/p": { mcpServers: { sentry: {} } } } }));
writeFileSync(join(d, "x.toml"), '[mcp_servers.notion]\ncommand = "x"\n[mcp_servers.notion.env]\nK = "v"\n[mcp_servers."linear"]\n');
assert.deepStrictEqual(installedServers({ claude: join(d, "c.json"), codex: join(d, "x.toml") }), ["github", "linear", "my_srv", "notion", "sentry"], "프로젝트 범위도, __ 이름은 뺌, 겹치는 이름은 하나");
assert.deepStrictEqual(installedServers({ claude: join(d, "none.json"), codex: join(d, "none.toml") }), []);
console.log("crewBotTools OK");
