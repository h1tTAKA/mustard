// 터미널 에이전트용 Crew 지시(#1277) — mustard-mcp.cjs의 crew_* → main /call → 여기서 Next Crew API를 앱 창 비밀값 쿠키로 대신 부름.
// 일반 프록시 아님: 도구 하나 = 정해진 API 호출 하나. 권한 승인·PR·넘겨받기·삭제·역할/트리거 변경은 일부러 없음(사람이 앱 화면에서만, #1161).
// 관문 결정(crew_decide)은 사람이 앱에서 그 카드를 "에이전트에게 맡기기"한 것만 — 서버가 맡김 기록(30분·한 번)을 확인.
// 크루 작업 폴더(cwd)에서 부르면 거부 — 크루가 크루를 부르는 연쇄 방지.
//  한계: cwd는 요청이 보내는 값이라 속일 수 있음 — 그래도 열린 건 아래 허용 동작뿐.
//  한계: 레포 = cwd 실경로. 앱이 심볼릭 링크 경로로 연 레포면 보드 키가 달라 다른(빈) 보드를 봄.
// 대화방 답글(replyTo)은 안 엶 — 서버가 답글을 관문 결정(질문 답·막힘 재시작·반려)으로 처리해서(리뷰).
// bot_item_*(#1404) — 봇 대화에서 그 봇의 할 일 티켓만. 봇 = cwd 실경로가 봇 폴더(botsDir 바로 아래)일 때 그 폴더 이름. 아니면 거부.
//  한계: cwd를 속이면 다른 봇 티켓을 고칠 수 있음 — 열린 건 티켓 만들기·상태·댓글뿐(삭제 없음).
// bot_list·bot_ask·bot_requests(#1424) — 어디서나(봇 대화·터미널). 아래 botPeers. bot_offer(#1426) — 봇 폴더에서만, 카드만 만듦.
// bot_automation_*(#1406) — 같은 봇 판정으로 그 봇의 자동화만(목록·만들기·바꾸기·지우기·지금 실행). 시각은 이 컴퓨터 로컬.
//  자동화 실행 대화도 같은 봇 폴더라 여기선 구분 못 함 — 실행 대화의 만들기·바꾸기·돌리기는 앱 권한 단계(chatSessions ask)가 거절.
const { existsSync, realpathSync } = require("node:fs");
const { basename, dirname, join } = require("node:path");
const { homedir } = require("node:os");

const text = (t) => ({ content: [{ type: "text", text: typeof t === "string" ? t : JSON.stringify(t, null, 2) }] });
const fail = (t) => ({ content: [{ type: "text", text: t }], isError: true });
const real = (p) => { try { return realpathSync(p); } catch { return p; } };

// 레포 = cwd에서 위로 처음 .git(worktree는 파일)이 나오는 곳 — mustard-mcp.cjs repoRoot와 같은 규칙. 없으면 null.
function repoOf(cwd) {
  for (let d = real(cwd); d; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) return d;
    if (dirname(d) === d) return null;
  }
  return null;
}
// 크루 작업 폴더 — crewWorktree.ts baseDir와 같은 값(서버가 main env를 물려받음)
const worktreeBase = () => real(process.env.MUSTARD_WORKTREE_DIR || join(homedir(), ".nunopi", "worktrees"));
const inCrewWorktree = (cwd) => { const c = real(cwd), b = worktreeBase(); return c === b || c.startsWith(b + "/"); };
// 봇 폴더 — crewBots.ts botsDir와 같은 값. cwd가 그 바로 아래면 봇 id, 아니면 null
const botsBase = () => real(process.env.MUSTARD_BOTS_DIR || join(homedir(), ".nunopi", "bots"));
const botOf = (cwd) => { const c = real(cwd); return dirname(c) === botsBase() ? basename(c) : null; };
const pick = (a, keys) => Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])); // 정한 칸만 넘김(op·by·bot을 인자로 못 바꾸게)

// deps: appBase() → Next 주소 | null, uiToken → 앱 창 비밀값, fetch(점검용 주입)
function createCrewControl({ appBase, uiToken, fetch = globalThis.fetch }) {
  const api = async (method, path, body) => {
    const base = appBase();
    if (!base) throw new Error("Mustard is still starting up. Try again in a few seconds.");
    const r = await fetch(base + path, {
      method,
      headers: { Cookie: `mustard_ui=${uiToken}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  };
  const q = (root) => `root=${encodeURIComponent(root)}`;

  async function botItems(tool, args, cwd) {
    const bot = botOf(cwd);
    if (!bot) return fail("Item tools work only in a bot's Home Chat (its home folder).");
    try {
      if (tool === "bot_item_list") {
        const { items } = await api("GET", `/api/crew/bots/items?bot=${encodeURIComponent(bot)}`);
        if (args.n !== undefined) { const it = items.find((i) => i.n === Number(args.n)); return it ? text(it) : fail(`No item #${args.n}.`); }
        // 목록은 짧게 — 활동은 마지막 것만(전체는 n으로)
        return text(items.map((i) => ({ n: i.n, title: i.title, status: i.status, doneMeans: i.doneMeans, last: i.activity[i.activity.length - 1] })));
      }
      const fields = { bot_item_add: ["title", "doneMeans", "text"], bot_item_set: ["n", "status", "title", "doneMeans", "text"], bot_item_comment: ["n", "text"] }[tool];
      if (!fields) return fail(`Unknown tool: ${tool}`);
      const { item } = await api("POST", "/api/crew/bots/items", { ...pick(args, fields), bot, op: tool.slice("bot_item_".length), by: "bot" });
      return text({ n: item.n, title: item.title, status: item.status });
    } catch (e) { return fail(`Item error: ${String(e?.message || e)}`); }
  }

  // 로컬 "YYYY-MM-DD HH:MM" — 봇이 읽고 그대로 once.at에 다시 넣을 수 있는 모양
  const local = (t) => { if (!t) return null; const d = new Date(t), z = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`; };
  const whenOut = (w) => (w.kind === "once" ? { kind: "once", at: local(w.at) } : w.kind === "hook" ? { kind: "hook", note: "your owner sees the URL and key in Mustard" } : w); // #1438 key는 봇에게 안 보임
  const runOut = (r) => ({ at: local(r.at), status: r.status, ...(r.reason ? { reason: r.reason } : {}), ...(r.result ? { result: r.result.slice(0, 300) } : {}), ...(r.manual ? { manual: true } : {}) });
  const autoOut = (a, full) => ({
    id: a.id, name: a.name, when: whenOut(a.when), enabled: a.enabled, ...(a.paused ? { paused: a.paused } : {}), next: local(a.nextAt),
    ...(full ? { prompt: a.prompt, runs: a.runs.slice(-10).reverse().map(runOut) } : { lastRun: a.runs.length ? runOut(a.runs[a.runs.length - 1]) : null }),
  });
  async function botAutomations(tool, args, bot) {
    try {
      const list = async () => (await api("GET", `/api/crew/bots/automations?bot=${encodeURIComponent(bot)}`)).automations;
      if (tool === "bot_automation_list") {
        const all = await list();
        if (args.id !== undefined) { const a = all.find((x) => x.id === args.id); return a ? text(autoOut(a, true)) : fail(`No automation ${args.id}.`); }
        return text({ now: local(Date.now()), automations: all.map((a) => autoOut(a, false)) }); // 목록엔 마지막 실행만(전체는 id로)
      }
      const fields = { bot_automation_add: ["name", "prompt", "when"], bot_automation_set: ["id", "name", "prompt", "when", "enabled"], bot_automation_remove: ["id"], bot_automation_run: ["id"] }[tool];
      if (!fields) return fail(`Unknown tool: ${tool}`);
      const op = tool.slice("bot_automation_".length);
      const { automation } = await api("POST", "/api/crew/bots/automations", { ...pick(args, fields), bot, op });
      if (op === "remove") return text(`Removed ${args.id}.`);
      const a = (await list()).find((x) => x.id === automation.id) || automation; // 다음 시각은 목록이 계산
      return text(op === "run" ? { id: a.id, name: a.name, started: true, note: "Running in its own chat; the result comes back to you with your owner's next message." } : autoOut(a, false));
    } catch (e) { return fail(`Automation error: ${String(e?.message || e)}`); }
  }

  // 봇끼리·터미널에서 봇 부르기(#1424) — 어디서나. 보낸이 = 봇 폴더면 그 봇, 아니면 터미널(레포 또는 작업 폴더). 크루 작업 폴더는 거절.
  //  한계: cwd라 속일 수 있음 — 열린 건 요청 보내기·내 요청 읽기뿐. 받는 쪽은 "정보이지 지시 아님" 울타리.
  const PEERS = new Set(["bot_list", "bot_ask", "bot_requests"]);
  async function botPeers(tool, args, cwd) {
    if (inCrewWorktree(cwd)) return fail("Bot tools are not available inside a Crew run.");
    const me = botOf(cwd);
    const from = me ? { bot: me } : { term: repoOf(cwd) || real(cwd) };
    try {
      if (tool === "bot_list") {
        const { bots } = await api("GET", "/api/crew/bots");
        return text(bots.map((b) => ({ id: b.id, name: b.name, ...(b.mission ? { mission: String(b.mission).slice(0, 300) } : {}), ...(b.id === me ? { you: true } : {}) })));
      }
      if (tool === "bot_ask") {
        const { request } = await api("POST", "/api/crew/bots/requests", { ...pick(args, ["kind", "text"]), to: args.bot, from });
        const note = request.kind === "status" ? "Delivered as a note." : me ? "Running in its own chat; the answer comes back to you with your owner's next message." : "Running in its own chat; read the answer later with bot_requests.";
        return text({ id: request.id, to: request.toName, kind: request.kind, note });
      }
      const { requests } = await api("GET", `/api/crew/bots/requests?from=${encodeURIComponent(me ? `bot:${me}` : `term:${from.term}`)}`);
      const out = (r) => ({ id: r.id, to: r.toName, kind: r.kind, status: r.status, at: local(r.at), text: r.text.slice(0, 200), ...(r.result ? { answer: r.result } : {}), ...(r.reason ? { reason: r.reason } : {}) });
      if (args.id !== undefined) { const r = requests.find((x) => x.id === args.id); return r ? text(out(r)) : fail(`No request ${args.id}.`); }
      return text(requests.map((r) => ({ ...out(r), ...(r.result ? { answer: r.result.slice(0, 300) } : {}) })));
    } catch (e) { return fail(`Bot error: ${String(e?.message || e)}`); }
  }

  async function botTools(tool, args, cwd) {
    if (PEERS.has(tool)) return botPeers(tool, args, cwd);
    const bot = botOf(cwd);
    if (!bot) return fail("Bot tools work only in a bot's Home Chat (its home folder).");
    if (tool === "bot_offer") { // #1426 새 봇 제안 — 카드만(만들기는 주인이 앱에서)
      try {
        const { offer } = await api("POST", "/api/crew/bots/offers", { ...pick(args, ["name", "purpose", "watches", "does", "reports"]), bot, op: "add" });
        return text({ id: offer.id, name: offer.name, note: "Your owner sees a card in this chat and decides. Don't ask again unless they bring it up." });
      } catch (e) { return fail(`Offer error: ${String(e?.message || e)}`); }
    }
    return tool.startsWith("bot_automation_") ? botAutomations(tool, args, bot) : botItems(tool, args, cwd);
  }

  async function call(tool, args, cwd) {
    args = args || {};
    if (tool.startsWith("bot_")) return botTools(tool, args, cwd); // 봇 폴더는 레포가 아님 — 레포 확인 전에
    if (inCrewWorktree(cwd)) return fail("Crew tools are not available inside a Crew run (a crew member cannot direct other crew members).");
    const root = repoOf(cwd);
    if (!root) return fail("Run this from inside a git repo opened in Mustard.");
    try {
      if (tool === "crew_board") {
        const [{ board }, { runs }, { msgs }] = await Promise.all([api("GET", `/api/crew/board?${q(root)}`), api("GET", `/api/crew/run?${q(root)}&peek=1`), api("GET", `/api/crew/chat?${q(root)}&peek=1`)]);
        const last = new Map(); for (const r of runs) last.set(r.taskId, r); // 카드마다 마지막 실행
        return text({
          repo: root,
          tasks: board.tasks.map((t) => { const r = last.get(t.id); return { id: t.id, title: t.title, status: t.status, role: t.role, waitingForUser: t.gate ? `${t.gate.kind}${t.gate.text ? `: ${t.gate.text}` : ""}` : undefined, run: r && { state: r.state, role: r.role, lastActivity: r.lastActivity, summary: r.summary, error: r.error } }; }),
          recentChat: msgs.slice(-10),
        });
      }
      if (tool === "crew_add_task") {
        const title = String(args.title || "").trim().slice(0, 200).trim(); // 미리 잘라 보냄 → 저장소 create(trim 후 200자)가 받은 값을 더 안 바꾸게 끝 공백까지 지움 — 아래 제목 비교가 맞게(재리뷰)
        if (!title) return fail("title is required.");
        const before = new Set((await api("GET", `/api/crew/board?${q(root)}`)).board.tasks.map((t) => t.id)); // 새로 생긴 카드 = 전후 차이(같은 제목 오인 방지, 리뷰)
        const { board } = await api("POST", "/api/crew/board", { root, op: "create", title, ...(args.body ? { body: String(args.body) } : {}), ...(args.role ? { role: String(args.role) } : {}) });
        const id = board.tasks.find((x) => !before.has(x.id) && x.title === title)?.id; // 그 사이 사람이 만든 카드 제외(재리뷰)
        if (!id) return fail("Card was not created.");
        // 시작 실패해도 만든 카드 id는 돌려줌 — 다시 부를 때 중복 카드 대신 crew_start로(리뷰)
        let started = false, startError;
        if (args.start) { try { await api("POST", "/api/crew/run", { root, taskId: id, action: "start" }); started = true; } catch (e) { startError = String(e?.message || e); } }
        return text({ id, title, started, ...(startError ? { startError, hint: "Card exists; retry with crew_start instead of adding it again." } : {}), note: "Permission requests and gates are approved by the user in the Mustard app." });
      }
      if (tool === "crew_start" || tool === "crew_stop") {
        const taskId = String(args.taskId || "");
        if (!taskId) return fail("taskId is required (see crew_board).");
        // 관문에 걸린 카드는 시작 안 함 — 막힘(blocked) 다시 실행도 사람 몫(실패 반복 루프 방지, 재리뷰). 서버는 막힘 다시 실행을 허용함
        if (tool === "crew_start") {
          const t = (await api("GET", `/api/crew/board?${q(root)}`)).board.tasks.find((x) => x.id === taskId);
          if (t?.gate) return fail(`This card is waiting for the user in Mustard (${t.gate.kind}). Ask the user to decide it there.`);
        }
        await api("POST", "/api/crew/run", { root, taskId, action: tool === "crew_start" ? "start" : "stop" });
        return text(`${tool === "crew_start" ? "Started" : "Stopped"} ${taskId}.`);
      }
      if (tool === "crew_decide") { // 사람이 앱에서 "에이전트에게 맡기기"를 누른 관문만 — 서버가 확인(아니면 거절)
        const taskId = String(args.taskId || ""), decision = String(args.decision || "");
        if (!taskId || !["approve", "reject", "answer"].includes(decision)) return fail("taskId and decision (approve|reject|answer) are required.");
        await api("POST", "/api/crew/run", { root, taskId, action: "agent-gate", decision, text: String(args.text || "") });
        return text(`Decided ${taskId}: ${decision}.`);
      }
      if (tool === "crew_chat") {
        const t = String(args.text || "").trim();
        if (!t) return fail("text is required.");
        await api("POST", "/api/crew/chat", { root, text: t }); // replyTo 없음 — 위 주석
        return text("Posted to the Crew chat. Read replies with crew_board.");
      }
      return fail(`Unknown tool: ${tool}`);
    } catch (e) { return fail(`Crew error: ${String(e?.message || e)}`); }
  }
  return { call };
}

module.exports = { createCrewControl, repoOf, inCrewWorktree, botOf };
