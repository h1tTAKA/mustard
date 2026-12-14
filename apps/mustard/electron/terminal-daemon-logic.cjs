// 터미널 데몬 로직(#1479 D1) — 자주 바뀌는 부분(셸·인자·env·버퍼 자르기·메시지 처리). 껍데기(terminal-daemon.cjs)가 쥐고
// 있는 pty는 그대로 두고 이 파일만 다시 읽어 바꿔 끼울 수 있음(reload). 껍데기와 맞춰야 하는 것 = ctx 모양 → NEEDS_HOST.
// 바꾸면 daemon-version.cjs의 DAEMON_VERSION을 올릴 것. ctx 모양을 바꾸면 HOST_VERSION도(그땐 재시작 필요).
const fs = require("node:fs");
const path = require("node:path");

let DAEMON_VERSION = 0;
try { ({ DAEMON_VERSION } = require("./daemon-version.cjs")); } catch { /* 0 = 앱이 옛것으로 봄 */ }
const NEEDS_HOST = 1;
let applyTerminalEnv = (env) => env;
try { ({ applyTerminalEnv } = require("./terminal-env.cjs")); } catch (e) {
  // 데몬은 stdio를 버리고 떠서 console은 안 보임 → 앱이 정해 준 userData 로그 파일에만(없으면 생략)
  if (process.env.NUNOPI_TERM_LOG) try { fs.appendFileSync(process.env.NUNOPI_TERM_LOG, `${new Date().toISOString()} terminal-env 로드 실패 — 색 능력 env 없이 진행: ${(e && e.message) || e}\n`); } catch { /* ignore */ }
}
const PTY_BUFFER_MAX = 200_000;
// #1449 재생 버퍼 자르기(시퀀스 경계) — 파일이 빠져도 데몬은 떠야 함(못 읽으면 예전처럼 뒤만 자름)
let trimBuffer = (b, max = PTY_BUFFER_MAX) => b.slice(-max);
try { ({ trimBuffer } = require("./term-buffer.cjs")); } catch { /* 예전 방식 */ }

// #1196 유저가 고른 셸 — 절대 경로이고 실행할 수 있는 파일일 때만(이상한 값으로 터미널이 안 열리는 일 없게), 아니면 기본 셸
function pickShell(want) {
  const def = process.env.NUNOPI_TERM_SHELL || process.env.SHELL || "/bin/bash";
  if (typeof want !== "string" || !want || !path.isAbsolute(want)) return def;
  try { fs.accessSync(want, fs.constants.X_OK); return fs.statSync(want).isFile() ? want : def; } catch { return def; }
}
// #1213 셸 인자 — 문자열 배열(최대 32개·각 1024자·NUL 없음)일 때만, 아니면 인자 없음(지금처럼).
function pickArgs(a) {
  return Array.isArray(a) && a.length <= 32 && a.every((x) => typeof x === "string" && x.length <= 1024 && !x.includes("\0")) ? a : [];
}
function buildEnv(id, dark) {
  const env = { ...process.env };
  delete env.npm_config_prefix; delete env.NPM_CONFIG_PREFIX; // nvm 경고 방지(#674)
  // #979 부모 Claude Code 런타임 env 제거 — Mustard를 claude 세션 안에서 띄우면 CLAUDE_CODE_CHILD_SESSION 등이 상속돼
  // 터미널의 claude가 자식 세션으로 오인(트랜스크립트 저장 꺼짐)하고, MESSAGING_SOCKET/TOKEN까지 새 격리가 깨짐.
  // 유저가 셸 rc에 둔 CLAUDE_* 설정은 로그인 셸이 다시 읽으므로 상속분만 지워도 안전.
  for (const k of Object.keys(env)) if (k === "CLAUDECODE" || k.startsWith("CLAUDE_")) delete env[k];
  delete env.NUNOPI_TERM_SOCK; delete env.NUNOPI_TERM_TOKEN; delete env.NUNOPI_TERM_SHELL; delete env.NUNOPI_TERM_LOG; // 데몬 내부 env 누출 방지
  env.MUSTARD_TERM_ID = id; // #989 관리형 Claude 훅이 이 세션으로 상태 POST(없으면 훅 no-op = Mustard 밖 claude)
  // 터미널 배경 밝기 힌트(#914) — CLI TUI(claude 등)가 라이트/다크 색을 스스로 고르게. "fg;bg" ANSI 인덱스.
  // 라이트=bg 15(밝음)→"0;15", 다크=bg 0(어두움)→"15;0". OSC11 응답과 병행(env만 보는 도구 커버).
  env.COLORFGBG = dark === false ? "0;15" : "15;0";
  applyTerminalEnv(env); // #1226 색 능력(COLORTERM=truecolor 등) — 앱을 켠 방식과 상관없이 같게(diff 줄 배경)
  return env;
}

// ctx = 껍데기가 주는 것: { ptys, send(sock,msg), spawn(id, shell, args, opts, cwd) → s | throws, scheduleIdleReap, HOST_VERSION }
function ensure(ctx, { id, cwd, cols, rows, dark, shell: wantShell, shellArgs }) {
  let s = ctx.ptys.get(id);
  if (!s) {
    // cols 하한 20 클램프(#832) — 레이아웃 미확정 폭으로 극소 cols가 새 나가도 셸 출력이 세로로 깨지지 않게(FE 폭 가드 백스톱).
    try { s = ctx.spawn(id, pickShell(wantShell), pickArgs(shellArgs), { name: "xterm-256color", cols: Math.max(cols || 80, 20), rows: rows || 24, cwd, env: buildEnv(id, dark) }, cwd); }
    catch (e) { return { id, ok: false, reason: String((e && e.message) || e) }; }
  }
  return { id, ok: true, buffer: s.buffer };
}

// 출력 쌓기 — 껍데기의 onData가 부름(다시 읽은 뒤엔 새 자르기로)
function onData(s, data) {
  s.buffer += data;
  if (s.buffer.length > PTY_BUFFER_MAX) s.buffer = trimBuffer(s.buffer);
}

function handle(ctx, sock, m) {
  if (m.t === "ensure") ctx.send(sock, { t: "ensured", ...ensure(ctx, m) });
  else if (m.t === "input") { const s = ctx.ptys.get(m.id); if (s) { try { s.proc.write(m.data); } catch { /* ignore */ } } }
  else if (m.t === "resize") { const s = ctx.ptys.get(m.id); if (s && m.cols > 0 && m.rows > 0) { try { s.proc.resize(m.cols, m.rows); } catch { /* ignore */ } } }
  else if (m.t === "clear") { const s = ctx.ptys.get(m.id); if (s) s.buffer = ""; } // #1449 ⌘K — 다시 붙을 때 지운 내용이 되살아나지 않게
  else if (m.t === "kill") { const s = ctx.ptys.get(m.id); if (s) { try { s.proc.kill(); } catch { /* ignore */ } ctx.ptys.delete(m.id); } ctx.scheduleIdleReap(); }
  else if (m.t === "list") { // 세션 목록(#764) — 레포탭 호버 카드 + 탭 에이전트 검출(#803/#836).
    const sessions = [];
    for (const [id, s] of ctx.ptys) {
      let procName = "", pid = 0;
      try { procName = s.proc.process || ""; } catch { /* node-pty getter 실패 관대 */ }
      try { pid = s.proc.pid || 0; } catch { /* pid getter도 관대 — 하나 throw로 list 통째 실패 방지 */ }
      // buffer tail 동봉(#836) — main이 ensure(탭 클릭) 없이도 비활성 탭의 에이전트를 파싱하게.
      // parseAgentScreen은 8KB tail만 보므로 16KB면 충분(전체 200KB 전송 낭비 방지).
      sessions.push({ id, cwd: s.cwd, process: procName, pid, screen: s.buffer.slice(-16000) });
    }
    ctx.send(sock, { t: "listed", sessions, version: DAEMON_VERSION, host: ctx.HOST_VERSION, pid: process.pid }); // #1036 앱이 옛 데몬 감지, #1479 host = 껍데기
  }
}

module.exports = { DAEMON_VERSION, NEEDS_HOST, handle, onData, pickShell, pickArgs };
