// #1479 데몬 다시 읽기 — 로직만 바꿔 끼워도 열린 터미널(pty)이 그대로인지, 못 읽으면 옛 로직 그대로인지.
// 실제 데몬을 임시 폴더 복사본으로 띄움(node-pty를 못 읽는 환경이면 건너뜀).
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");

const here = __dirname;
const { HOST_VERSION, DAEMON_VERSION } = require("./daemon-version.cjs");
const hostSrc = fs.readFileSync(path.join(here, "terminal-daemon.cjs"), "utf8");
assert.strictEqual(Number(/const HOST_VERSION = (\d+);/.exec(hostSrc)?.[1]), HOST_VERSION, "껍데기 HOST_VERSION = daemon-version.cjs");

// 패키징 — 데몬이 require하는 파일이 전부 extraResources에(로직이 빠지면 데몬이 안 뜸, 리뷰)
// extraResources 블록 안(다음 최상위 키 전), 주석 줄은 빼고 봄(리뷰)
const lines = fs.readFileSync(path.join(here, "..", "electron-builder.yml"), "utf8").split("\n");
const start = lines.findIndex((l) => /^extraResources:/.test(l));
const end = lines.findIndex((l, i) => i > start && /^[A-Za-z]/.test(l));
const extra = lines.slice(start + 1, end < 0 ? undefined : end).filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#.*$/, "").trim());
assert.ok(start >= 0, "extraResources 있음");
for (const f of ["terminal-daemon.cjs", "terminal-daemon-logic.cjs", "daemon-version.cjs", "terminal-env.cjs", "term-buffer.cjs"]) { const i = extra.indexOf(`- from: electron/${f}`); assert.ok(i >= 0 && extra[i + 1] === `to: electron/${f}`, `extraResources에 ${f} → electron/${f}`); }

// 앱 본체(main.cjs)는 asar 쪽 app/electron/에서 돎 — extraResources로만 들어가는 파일을 "./파일"로 읽으면 패키지 앱이 안 뜸(#1449 실측)
const mainSrc = fs.readFileSync(path.join(here, "main.cjs"), "utf8");
for (const f of ["terminal-daemon-logic.cjs", "daemon-version.cjs", "terminal-env.cjs", "term-buffer.cjs"]) assert.ok(!new RegExp(`require\\(\\s*["'\`]\\./${f.replace(/\.cjs$/, "").replace(/[.-]/g, "\\$&")}(\\.cjs)?["'\`]`).test(mainSrc), `main.cjs가 ${f}를 ./로 읽음 — app.isPackaged면 process.resourcesPath/electron에서`); // 따옴표 종류·확장자 생략도(리뷰)

let ptyOk = true;
try { require("node-pty"); } catch { ptyOk = false; }
if (process.platform === "win32") { console.log("terminal-daemon: 윈도 — 다시 읽기 점검 건너뜀"); process.exit(0); }
if (!ptyOk) { if (process.env.CI) assert.fail("CI에서 node-pty를 못 읽음 — 점검이 조용히 건너뛰지 않게"); console.log("terminal-daemon: node-pty 없음(Electron용 빌드?) — 다시 읽기 점검 건너뜀"); process.exit(0); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mtd-"));
for (const f of ["terminal-daemon.cjs", "terminal-daemon-logic.cjs", "daemon-version.cjs", "terminal-env.cjs", "term-buffer.cjs"]) fs.copyFileSync(path.join(here, f), path.join(dir, f));
const sock = path.join(dir, "s.sock"), token = "t0k";
const nodePath = path.dirname(path.dirname(require.resolve("node-pty/package.json")));
const d = spawn(process.execPath, [path.join(dir, "terminal-daemon.cjs")], { env: { ...process.env, NUNOPI_TERM_SOCK: sock, NUNOPI_TERM_TOKEN: token, NODE_PATH: nodePath, NUNOPI_TERM_SHELL: "/bin/sh" }, stdio: "ignore" });

(async () => {
  let c;
  for (let i = 0; i < 50 && !c; i++) { await new Promise((r) => setTimeout(r, 100)); c = await new Promise((r) => { const s = net.connect(sock); s.on("connect", () => r(s)); s.on("error", () => r(null)); }); }
  assert.ok(c, "데몬 연결");
  let buf = "", out = "";
  const waiters = [];
  c.on("data", (ch) => {
    buf += ch; let nl;
    while ((nl = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1); if (m.t === "data") out += m.data; for (const w of [...waiters]) if (w.t === m.t) { waiters.splice(waiters.indexOf(w), 1); w.r(m); } }
  });
  const req = (msg, t) => new Promise((r, j) => { waiters.push({ t, r }); c.write(JSON.stringify(msg) + "\n"); setTimeout(() => j(new Error(`timeout ${t}`)), 3000); });
  const seen = async (s) => { for (let i = 0; i < 50; i++) { if (out.includes(s)) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`no output ${s}`); };
  await req({ t: "attach", token }, "ready");
  assert.ok((await req({ t: "ensure", id: "a", cwd: dir, cols: 80, rows: 24 }, "ensured")).ok);
  c.write(JSON.stringify({ t: "input", id: "a", data: "echo hi$((1+1))\n" }) + "\n"); await seen("hi2");
  const l1 = await req({ t: "list" }, "listed");
  assert.strictEqual(l1.version, DAEMON_VERSION); assert.strictEqual(l1.host, HOST_VERSION);
  const pid = l1.sessions[0].pid;

  // 로직 버전만 올려 다시 읽기 → 같은 셸 유지
  fs.writeFileSync(path.join(dir, "daemon-version.cjs"), `module.exports = { DAEMON_VERSION: ${DAEMON_VERSION + 1}, HOST_VERSION: ${HOST_VERSION} };`);
  const r1 = await req({ t: "reload" }, "reloaded");
  assert.ok(r1.ok && r1.version === DAEMON_VERSION + 1, "다시 읽음");
  const l2 = await req({ t: "list" }, "listed");
  assert.strictEqual(l2.version, DAEMON_VERSION + 1);
  assert.strictEqual(l2.sessions.length, 1); assert.strictEqual(l2.sessions[0].pid, pid, "같은 셸");
  c.write(JSON.stringify({ t: "input", id: "a", data: "echo ok$((2+1))\n" }) + "\n"); await seen("ok3");

  // 더 새 껍데기가 필요한 로직 → 거절, 옛 로직 그대로
  const lg = path.join(dir, "terminal-daemon-logic.cjs");
  fs.writeFileSync(lg, fs.readFileSync(lg, "utf8").replace("const NEEDS_HOST = 1;", "const NEEDS_HOST = 99;"));
  const r2 = await req({ t: "reload" }, "reloaded");
  assert.ok(!r2.ok && /needs host 99/.test(r2.reason) && r2.version === DAEMON_VERSION + 1, "거절");
  // 문법 오류 → 거절
  fs.writeFileSync(lg, "module.exports = {");
  assert.ok(!(await req({ t: "reload" }, "reloaded")).ok);
  c.write(JSON.stringify({ t: "input", id: "a", data: "echo still$((3+1))\n" }) + "\n"); await seen("still4");
  assert.strictEqual((await req({ t: "list" }, "listed")).sessions[0].pid, pid, "실패 뒤에도 같은 셸");

  c.write(JSON.stringify({ t: "kill", id: "a" }) + "\n");
  c.destroy(); d.kill("SIGKILL"); fs.rmSync(dir, { recursive: true, force: true });
  console.log("terminal-daemon OK");
})().catch((e) => { d.kill("SIGKILL"); console.error(e); process.exit(1); });
