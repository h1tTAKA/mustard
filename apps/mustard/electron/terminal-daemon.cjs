// 터미널 pty 데몬(#682) — node-pty를 소유하는 독립 프로세스. electron과 분리돼 앱 종료에도 생존.
// electron이 fork(detached,unref)로 스폰, 유닉스 소켓(토큰 인증)으로 통신. 재실행 시 재접속해 live reattach.
// 프로토콜: 개행 구분 JSON. 클라 → { t, ... }, 데몬 → { t, ... }.
//   attach(id?) 인증 → ok. ensure{id,cwd,cols,rows} → ensured{id,ok,buffer}. input{id,data} / resize{id,cols,rows} / clear{id}(재생 버퍼 비움) / kill{id}.
//   list → listed{sessions:[{id,cwd,process,pid}], version, host, pid}(#764). reload → reloaded{ok,version,reason}(#1479). 데몬 push: data{id,data} / exit{id}.
// #1479 이 파일 = 껍데기(소켓·인증·pty 쥐기·유휴 종료) — 거의 안 바뀜. 셸·env·버퍼·메시지 처리는 terminal-daemon-logic.cjs,
// 그쪽만 바뀌면 reload로 다시 읽어 터미널을 유지. 이 파일을 바꾸면 HOST_VERSION을 올리고 daemon-version.cjs와 맞출 것(재시작 필요).
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const HOST_VERSION = 1; // daemon-version.cjs의 HOST_VERSION과 같게(점검: terminal-daemon.test.cjs)

const SOCK = process.env.NUNOPI_TERM_SOCK;   // 소켓 경로
const TOKEN = process.env.NUNOPI_TERM_TOKEN; // 인증 토큰
const IDLE_MS = 30 * 60 * 1000;              // ptys 0 && client 0 지속 시 자동 종료(잔존 방지)
if (!SOCK || !TOKEN) { console.error("[term-daemon] SOCK/TOKEN 필요"); process.exit(1); }

let pty;
try { pty = require("node-pty"); } catch (e) { console.error("[term-daemon] node-pty 없음:", e && e.message); process.exit(1); }

// 데몬은 stdio를 버리고 떠서 console은 안 보임 → 앱이 정해 준 로그 파일에만(없으면 생략)
function log(msg, e) { if (process.env.NUNOPI_TERM_LOG) try { fs.appendFileSync(process.env.NUNOPI_TERM_LOG, `${new Date().toISOString()} ${msg}: ${(e && e.message) || e}\n`); } catch { /* ignore */ } }
// 로직 읽기 — 자기 폴더에서만(앱이 경로를 보내지 않음). 캐시를 지워 디스크의 지금 파일을 읽음.
const LOGIC_DEPS = ["./terminal-daemon-logic.cjs", "./daemon-version.cjs", "./terminal-env.cjs", "./term-buffer.cjs"];
function loadLogic() {
  for (const f of LOGIC_DEPS) { try { delete require.cache[require.resolve(path.join(__dirname, f))]; } catch { /* 없는 파일 */ } }
  const l = require(path.join(__dirname, "terminal-daemon-logic.cjs"));
  if (!(l && typeof l.handle === "function" && typeof l.onData === "function")) throw new Error("bad logic module");
  if ((l.NEEDS_HOST || 0) > HOST_VERSION) throw new Error(`logic needs host ${l.NEEDS_HOST}, this daemon is ${HOST_VERSION}`);
  return l;
}
let logic;
// 로직 파일은 꼭 있어야 함(패키징 누락은 terminal-daemon.test.cjs가 electron-builder.yml로 잡음)
try { logic = loadLogic(); } catch (e) { log("로직 읽기 실패", e); console.error("[term-daemon] 로직 없음:", e && e.message); process.exit(1); }

const ptys = new Map();        // id → { proc, buffer, cwd }
const clients = new Set();     // 인증된 소켓들
let idleTimer = null;

function scheduleIdleReap() {
  if (idleTimer) clearTimeout(idleTimer);
  if (ptys.size === 0 && clients.size === 0) idleTimer = setTimeout(() => { if (ptys.size === 0 && clients.size === 0) shutdown(); }, IDLE_MS);
}
function shutdown() {
  try { fs.unlinkSync(SOCK); } catch { /* ignore */ }
  process.exit(0);
}
function send(sock, msg) { try { sock.write(JSON.stringify(msg) + "\n"); } catch { /* ignore */ } }
function broadcast(msg) { for (const c of clients) send(c, msg); }
// pty 만들기 — 출력·종료 연결은 여기(다시 읽어도 그대로), 출력 쌓기는 그때그때 지금 로직으로
function spawn(id, shell, args, opts, cwd) {
  const proc = pty.spawn(shell, args, opts);
  const s = { proc, buffer: "", cwd };
  proc.onData((data) => { try { logic.onData(s, data); } catch (e) { if (!s.logged) { s.logged = true; log("출력 쌓기 실패", e); } } /* 쌓기 실패해도 화면엔 보냄 */ broadcast({ t: "data", id, data }); });
  proc.onExit(() => { if (ptys.get(id) === s) ptys.delete(id); /* 같은 id로 새로 만든 세션은 안 지움(예전엔 무조건 지움) */ broadcast({ t: "exit", id }); scheduleIdleReap(); });
  ptys.set(id, s);
  return s;
}
const ctx = { ptys, send, spawn, scheduleIdleReap, HOST_VERSION };

const AUTH_TIMEOUT_MS = 5000;      // 인증 없이 열려있는 소켓 방치 방지(FD 누수 차단)
const PREAUTH_BUF_MAX = 4096;      // 미인증 상태 버퍼 상한 — 개행 없는 대량 전송으로 메모리 소모 차단
const server = net.createServer((sock) => {
  let authed = false;
  let buf = "";
  // 인증 지연/무응답 소켓은 타임아웃으로 강제 종료(로컬이라도 접속 스팸 → FD 고갈 방지).
  const authTimer = setTimeout(() => { if (!authed) sock.destroy(); }, AUTH_TIMEOUT_MS);
  sock.on("data", (chunk) => {
    buf += chunk.toString();
    if (!authed && buf.length > PREAUTH_BUF_MAX) { sock.destroy(); return; } // 미인증 폭주 차단
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      // 미인증 상태에선 첫 줄이 반드시 유효한 attach여야 함 — 깨진 JSON이면 즉시 종료(방치 금지).
      let m; try { m = JSON.parse(line); } catch { if (!authed) { sock.destroy(); return; } continue; }
      if (!authed) { // 첫 메시지는 반드시 인증
        if (m.t === "attach" && m.token === TOKEN) { authed = true; clearTimeout(authTimer); clients.add(sock); scheduleIdleReap(); send(sock, { t: "ready" }); }
        else { sock.destroy(); }
        continue;
      }
      if (m.t === "reload") { // #1479 로직만 다시 읽기 — 못 읽으면 옛 로직 그대로
        try { logic = loadLogic(); send(sock, { t: "reloaded", ok: true, version: logic.DAEMON_VERSION }); }
        catch (e) { send(sock, { t: "reloaded", ok: false, version: logic.DAEMON_VERSION, reason: String((e && e.message) || e) }); }
      } else {
        try { logic.handle(ctx, sock, m); } catch (e) { // 메시지 하나 실패로 데몬이 죽지 않게, 기다리는 쪽엔 답(리뷰)
          log(`메시지 처리 실패(${m.t})`, e);
          if (m.t === "ensure") send(sock, { t: "ensured", id: m.id, ok: false, reason: String((e && e.message) || e) });
          else if (m.t === "list") send(sock, { t: "listed", sessions: [], version: logic.DAEMON_VERSION, host: HOST_VERSION, pid: process.pid });
        }
      }
    }
  });
  sock.on("close", () => { clearTimeout(authTimer); clients.delete(sock); scheduleIdleReap(); });
  sock.on("error", () => { clearTimeout(authTimer); clients.delete(sock); });
});

// 앱 종료(SIGTERM)에 안 죽음 — 세션 생존 목적. 유휴 reap으로만 종료.
process.on("SIGTERM", () => { /* ignore — 생존 */ });
process.on("SIGINT", () => { /* ignore */ });

try { fs.unlinkSync(SOCK); } catch { /* stale 소켓 정리 */ }
// readiness는 클라가 소켓 연결 성공으로 판단 — process.send는 disconnect 후 비동기 EPIPE 위험이라 안 씀.
server.listen(SOCK, () => { scheduleIdleReap(); });
server.on("error", (e) => { console.error("[term-daemon] listen 실패:", e && e.message); process.exit(1); });
