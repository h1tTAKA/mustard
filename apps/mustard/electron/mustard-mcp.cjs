// Mustard MCP 서버(#1041 브라우저 → #1070 코드그래프 통합) — 에이전트(Claude/Codex)가 stdio로 띄움. 의존성 없음(혼자 복사돼 실행됨).
// 실행: ELECTRON_RUN_AS_NODE=1 <Mustard 실행파일> mustard-mcp.cjs <엔드포인트 파일>
// 엔드포인트 파일 = { url, token(브라우저 조작), appUrl(Next 앱) } — 매 요청마다 읽음(Mustard 재시작·포트 변경에도 계속 동작).
//  - browser_* → Mustard main의 browser-control. 어느 탭인지는 이 프로세스의 cwd(= 에이전트가 일하는 폴더)로 Mustard가 고름.
//  - katchup_*(코드그래프) → 앱의 /api/repo/mcp/tool. 레포 = cwd에서 위로 .git이 있는 폴더(없으면 cwd) — 레포마다 등록할 필요 없음.
const { readFileSync, existsSync } = require("node:fs");
const { dirname, join } = require("node:path");

const ENDPOINT_FILE = process.argv[2] || "";
const SERVER = { name: "mustard", version: "2.0.0" };

const TAB = { tabId: { type: "number", description: "Optional tab id from browser_status/browser_new_tab. Omit to use the visible tab." } };
const TOOLS = [
  { name: "browser_status", description: "List Mustard in-app browser tabs for this repo: tabId, url, title, visible, and which tab other tools use by default.", inputSchema: { type: "object", properties: {} } },
  { name: "browser_new_tab", description: "Open a new in-app browser tab for this repo (opens the browser if needed) and make it visible. Returns its tabId. Use for side-by-side pages (e.g. monorepo apps on different ports).", inputSchema: { type: "object", properties: { url: { type: "string", description: "Optional http(s) URL; 'localhost:3000' or ':3000' work" } } } },
  { name: "browser_select_tab", description: "Make a tab visible in Mustard (needed before click/type on a background tab).", inputSchema: { type: "object", properties: { tabId: { type: "number" } }, required: ["tabId"] } },
  { name: "browser_close_tab", description: "Close an in-app browser tab.", inputSchema: { type: "object", properties: { tabId: { type: "number" } }, required: ["tabId"] } },
  { name: "browser_navigate", description: "Open a URL in the Mustard in-app browser for this repo (opens the browser if needed). http(s) only; 'localhost:3000' or ':3000' work.", inputSchema: { type: "object", properties: { ...TAB, url: { type: "string" } }, required: ["url"] } },
  { name: "browser_screenshot", description: "Screenshot of the current in-app browser tab (what the user sees). Use after edits to verify the UI.", inputSchema: { type: "object", properties: { ...TAB,} } },
  { name: "browser_read", description: "Current page URL, title, visible text, and a numbered list of clickable/typeable elements with CSS selectors for browser_click/browser_type.", inputSchema: { type: "object", properties: { ...TAB, maxChars: { type: "number", description: "Max text length (default 20000)" } } } },
  { name: "browser_console", description: "Recent console messages from the page (errors, warnings, logs).", inputSchema: { type: "object", properties: { ...TAB, limit: { type: "number", description: "Default 50, max 200" }, level: { type: "string", enum: ["error", "warning", "info", "verbose"] } } } },
  { name: "browser_click", description: "Click an element (real mouse event at its center) by CSS selector from browser_read.", inputSchema: { type: "object", properties: { ...TAB, selector: { type: "string" } }, required: ["selector"] } },
  { name: "browser_type", description: "Click an input by CSS selector, then type text. Optionally clear it first and press Enter.", inputSchema: { type: "object", properties: { ...TAB, selector: { type: "string" }, text: { type: "string" }, clear: { type: "boolean" }, submit: { type: "boolean" } }, required: ["selector", "text"] } },
  // 컴퓨터 사용(#1175) — 유저 컴퓨터의 데스크톱 앱. Mustard가 켜기·막는 앱·비상 정지·기록을 걸고 드라이버(cua-driver)로 넘김.
  { name: "computer_tools", description: "Desktop control of the user's real apps (outside Mustard). Lists the desktop driver's tools. Use only when the user asks you to operate a desktop app and no API/CLI/file route can do it. For the app you are building, use browser_* instead.", inputSchema: { type: "object", properties: {} } },
  { name: "computer_describe", description: "Show the argument schema of one desktop driver tool (from computer_tools).", inputSchema: { type: "object", properties: { tool: { type: "string" } }, required: ["tool"] } },
  { name: "computer_call", description: "Run one desktop driver tool. Loop: snapshot (window state) -> one action -> fresh snapshot to verify; never reuse element tokens/indexes after the screen changes. Prefer accessibility elements over pixel coordinates. Ask the user right before sending messages, submitting forms, publishing, buying, deleting, or changing accounts. Passwords, passkeys and MFA stay with the user. Leave windows, focus and clipboard as you found them. If Mustard says turned off, blocked or stopped, stop and tell the user.", inputSchema: { type: "object", properties: { tool: { type: "string", description: "Driver tool name from computer_tools" }, args: { type: "object", description: "Tool arguments (see computer_describe)" } }, required: ["tool"] } },
  // Crew 지시(#1277) — 이 레포의 역할 에이전트 보드. main이 허용 동작만 대신 부름(권한 승인·관문·삭제는 사람이 앱에서만).
  { name: "crew_board", description: "Read this repo's Mustard Crew board: cards (id, title, status, role, what is waiting for the user) with their latest run (state, last activity, summary) and recent Crew chat.", inputSchema: { type: "object", properties: {} } },
  { name: "crew_add_task", description: "Add a card to this repo's Mustard Crew board for the role agents to work on. Leave role empty to let the scope planner assign it. start=true starts it right away. Permission requests and gates are approved by the user in Mustard, not by you.", inputSchema: { type: "object", properties: { title: { type: "string" }, body: { type: "string", description: "Details / acceptance criteria" }, role: { type: "string", description: "Optional role id, e.g. app-builder, test-engineer, bug-fixer, doc-writer" }, start: { type: "boolean" } }, required: ["title"] } },
  { name: "crew_start", description: "Start a Crew card (taskId from crew_board).", inputSchema: { type: "object", properties: { taskId: { type: "string" } }, required: ["taskId"] } },
  { name: "crew_stop", description: "Stop a running Crew card (taskId from crew_board).", inputSchema: { type: "object", properties: { taskId: { type: "string" } }, required: ["taskId"] } },
  { name: "crew_decide", description: "Decide a Crew card's gate that the user handed to you in Mustard (\"Let the agent decide\"): approve, reject (text = what to fix) or answer (text = the answer to the role's question). Only works for a gate the user delegated; otherwise it is refused. Check the card's branch (git log/diff) before deciding.", inputSchema: { type: "object", properties: { taskId: { type: "string" }, decision: { type: "string", enum: ["approve", "reject", "answer"] }, text: { type: "string" } }, required: ["taskId", "decision"] } },
  { name: "crew_chat", description: "Post a message to this repo's Crew chat as the user's lead agent. '@role-id text' talks to that role: it answers, saves guidance as a team guideline, and starts a card only for a work request. Without @, the crew may open and start a card for a work request. Answers to questions and gate decisions are the user's, in Mustard. Read replies with crew_board.", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  // 봇 할 일 티켓(#1404) — 봇 대화(cwd = 봇 폴더)에서만. 주인은 옆 칸에서 봄.
  { name: "bot_item_list", description: "List your items (to-do tickets #n your owner sees beside this chat): n, title, status, done condition, latest activity. Pass n for one item with its full activity. Only in a bot's Home Chat.", inputSchema: { type: "object", properties: { n: { type: "number" } } } },
  { name: "bot_item_add", description: "Create an item for work that outlasts this reply or that your owner should track. title = the outcome in a few words; doneMeans = how you and your owner will know it is done; text = first note.", inputSchema: { type: "object", properties: { title: { type: "string" }, doneMeans: { type: "string" }, text: { type: "string" } }, required: ["title"] } },
  { name: "bot_item_set", description: "Change an item: status (open, in-progress, waiting, needs-you, done, canceled), title or doneMeans. text = why, in one line (saved in its activity).", inputSchema: { type: "object", properties: { n: { type: "number" }, status: { type: "string", enum: ["open", "in-progress", "waiting", "needs-you", "done", "canceled"] }, title: { type: "string" }, doneMeans: { type: "string" }, text: { type: "string" } }, required: ["n"] } },
  { name: "bot_item_comment", description: "Add a short progress note or question to an item's activity: what you did, the result, what is next.", inputSchema: { type: "object", properties: { n: { type: "number" }, text: { type: "string" } }, required: ["n", "text"] } },
  { name: "bot_list", description: "List the user's Mustard bots (id, name, mission). Each bot has its own mission, memory and chats. Use it to find who to ask or hand work to with bot_ask.", inputSchema: { type: "object", properties: {} } },
  { name: "bot_ask", description: "Send another bot a request. kind: question (it answers), handoff (it does the work and reports back), status (a short FYI; it does not run). Use it for work outside your mission, or when your owner asks you to involve another bot. text = self-contained (the bot does not see this chat). Answers: in a bot's Home Chat they come back with your owner's next message; from a terminal read them with bot_requests.", inputSchema: { type: "object", properties: { bot: { type: "string", description: "Bot id or name from bot_list" }, kind: { type: "string", enum: ["question", "handoff", "status"] }, text: { type: "string" } }, required: ["bot", "kind", "text"] } },
  { name: "bot_requests", description: "Requests you sent with bot_ask (newest first): status (running, done, quiet, failed) and the answer. Pass id for one with its full answer.", inputSchema: { type: "object", properties: { id: { type: "string" } } } },
  { name: "bot_offer", description: "Offer your owner a new bot for work that keeps coming up outside your mission. Your owner sees a card and decides; you never create bots yourself. The new bot starts read-only (it changes nothing until your owner allows it). Check bot_list first so you don't offer one that exists. name = a few words; purpose = one sentence (its mission); watches / does / reports = where it looks, what it does, what it tells your owner. Only in your Home Chat.", inputSchema: { type: "object", properties: { name: { type: "string" }, purpose: { type: "string" }, watches: { type: "string" }, does: { type: "string" }, reports: { type: "string" } }, required: ["name", "purpose"] } },
  { name: "bot_automation_list", description: "List your automations (work your owner set to run on a schedule, each run in its own chat): id, name, when, on/paused, next run, last run. Includes the current local time. Pass id for one automation with its prompt and recent runs. Only in a bot's Home Chat.", inputSchema: { type: "object", properties: { id: { type: "string" } } } },
  { name: "bot_automation_add", description: "Create an automation when your owner asks for recurring or later work (\"every morning check ...\", \"remind me Friday ...\", \"when a new issue comes in ...\", \"tell me when PR 12 is merged\"). name = a few words; prompt = the full task, self-contained (the run starts in a fresh chat with no memory of this one); times are this computer's local time.", inputSchema: { type: "object", properties: { name: { type: "string" }, prompt: { type: "string" }, when: { type: "object", description: "One of: {kind:\"daily\", times:[\"09:00\",...] (1-8), days?:[0-6] (0 = Sunday, default every day)} | {kind:\"every\", hours:1-24, start?:\"08:00\", end?:\"20:00\", days?} | {kind:\"once\", at:\"YYYY-MM-DD HH:MM\"} (local time, within 90 days) | {kind:\"event\", source:\"github\", repo:\"owner/name\", event:\"issue_opened\"|\"pr_opened\"|\"comment\"|\"ci_failed\"|\"pr_merged\"|\"labeled\", label? (labeled), branch? (ci_failed), contains?:\"text the event must include\"} | {kind:\"event\", source:\"linear\"|\"jira\", event:\"assigned\"} | {kind:\"hook\"} (a script on this computer calls a local URL; your owner copies the URL and key from the automation in Mustard). Events are checked every minute; add once:true (+ until?:\"YYYY-MM-DD HH:MM\", default 30 days, max 90) to wait for the next one only." } }, required: ["name", "prompt", "when"] } },
  { name: "bot_automation_set", description: "Change an automation: name, prompt, when, or enabled (false = pause, true = resume). Changing when starts counting from now.", inputSchema: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, prompt: { type: "string" }, when: { type: "object", description: "One of: {kind:\"daily\", times:[\"09:00\",...] (1-8), days?:[0-6] (0 = Sunday, default every day)} | {kind:\"every\", hours:1-24, start?:\"08:00\", end?:\"20:00\", days?} | {kind:\"once\", at:\"YYYY-MM-DD HH:MM\"} (local time, within 90 days) | {kind:\"event\", source:\"github\", repo:\"owner/name\", event:\"issue_opened\"|\"pr_opened\"|\"comment\"|\"ci_failed\"|\"pr_merged\"|\"labeled\", label? (labeled), branch? (ci_failed), contains?:\"text the event must include\"} | {kind:\"event\", source:\"linear\"|\"jira\", event:\"assigned\"} | {kind:\"hook\"} (a script on this computer calls a local URL; your owner copies the URL and key from the automation in Mustard). Events are checked every minute; add once:true (+ until?:\"YYYY-MM-DD HH:MM\", default 30 days, max 90) to wait for the next one only." }, enabled: { type: "boolean" } }, required: ["id"] } },
  { name: "bot_automation_remove", description: "Delete an automation and its run history. Only when your owner asks.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "bot_automation_run", description: "Run an automation now, once, in its own chat (does not change its schedule). Refused while it is already running.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
];

// 레포 루트 = cwd에서 위로 처음 .git(폴더·파일 모두 — worktree는 파일)이 나오는 곳. 없으면 cwd.
function repoRoot(from) {
  for (let d = from; ; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) return d;
    if (dirname(d) === d) return from;
  }
}
const readEndpoint = () => { try { return JSON.parse(readFileSync(ENDPOINT_FILE, "utf8")); } catch { return null; } };
// 코드그래프 도구 목록 — 앱에서(도구 정의는 한 곳). 앱이 안 떠 있으면 브라우저 도구만.
async function graphTools() {
  const ep = readEndpoint();
  if (!ep?.appUrl) return [];
  try {
    const r = await fetch(`${ep.appUrl}/api/repo/mcp/tool`, { signal: AbortSignal.timeout(5000) });
    const d = await r.json();
    return Array.isArray(d?.tools) ? d.tools : [];
  } catch { return []; }
}
async function callGraph(name, args) {
  const ep = readEndpoint();
  if (!ep?.appUrl) return failText("Mustard is not running. Open the Mustard app.");
  try {
    const r = await fetch(`${ep.appUrl}/api/repo/mcp/tool`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ root: repoRoot(process.cwd()), name, args: args || {} }), signal: AbortSignal.timeout(60000) });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d) return failText(d?.error || `Mustard code graph failed (HTTP ${r.status}).`);
    return { content: [{ type: "text", text: String(d.text ?? "") }], isError: !!d.isError };
  } catch (e) { return failText(`Could not reach Mustard: ${String(e?.message || e)}`); }
}

const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
const error = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
const failText = (t) => ({ content: [{ type: "text", text: t }], isError: true });

async function callMustard(name, args) {
  const ep = readEndpoint();
  if (!ep?.url) return failText("Mustard is not running (no browser endpoint). Open the Mustard app.");
  try {
    const r = await fetch(ep.url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${ep.token}` }, body: JSON.stringify({ tool: name, args: args || {}, cwd: process.cwd() }), signal: AbortSignal.timeout(name.startsWith("computer_") ? 75000 : 30000) }); // 드라이버는 60초까지
    if (!r.ok) return failText(`Mustard refused the request (HTTP ${r.status}). Restart the agent if Mustard was restarted.`);
    return await r.json();
  } catch (e) { return failText(`Could not reach Mustard: ${String(e?.message || e)}`); }
}

async function handle(msg) {
  const { id, method, params } = msg;
  if (method === "initialize") return reply(id, { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: SERVER,
    instructions: "Mustard tools. Code graph: before grepping files, use katchup_repo_map for structure, then katchup_find_code/trace_calls/find_all/file_api/search. Feature-level architecture already analyzed in Mustard (features, flows): katchup_features. In-app browser: browser_* to open, read, screenshot and click pages of the app you are building. Desktop apps (only when the user asks): computer_*. Crew (when the user asks to hand work to the role agents): crew_*. Bot items and automations (in a bot's Home Chat): bot_item_*, bot_automation_*. Other bots (anywhere, also from a terminal): bot_list, bot_ask, bot_requests; offer a new bot (Home Chat): bot_offer." });
  if (method === "ping") return reply(id, {});
  if (method === "tools/list") return reply(id, { tools: [...await graphTools(), ...TOOLS] });
  if (method === "tools/call") {
    const name = params?.name;
    if (TOOLS.some((t) => t.name === name)) return reply(id, await callMustard(name, params?.arguments));
    if (typeof name === "string" && name.startsWith("katchup_")) return reply(id, await callGraph(name, params?.arguments));
    return reply(id, failText(`Unknown tool: ${name}`));
  }
  if (id !== undefined && id !== null) error(id, -32601, `Method not found: ${method}`); // 알림(id 없음)은 답 안 함
}

// 줄 단위 JSON-RPC(stdio MCP). 한 줄씩 순서대로 처리. require(점검)일 땐 안 돎.
if (require.main === module) {
  let buf = "";
  let chain = Promise.resolve();
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); continue; }
      chain = chain.then(() => handle(msg)).catch((e) => { if (msg.id != null) error(msg.id, -32603, String(e?.message || e)); });
    }
  });
  process.stdin.on("end", () => { chain.then(() => process.exit(0)); });
}

module.exports = { repoRoot }; // check용(실행 시엔 stdin 루프가 돎)
