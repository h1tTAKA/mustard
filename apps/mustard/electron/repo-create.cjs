// 주소로 레포 받기·새 레포 만들기(#1501) — main 전용. 셸 없이 git만 부름.
// 받기: 허용한 주소 형식만 → 받을 폴더를 먼저 만들어 자리 잡기(mkdir는 이미 있으면 실패) → git clone --progress → 실패·취소면 이번에 만든 그 폴더만 지움.
// 암호·호스트 확인을 묻느라 멈추지 않게: 새 세션(detached — 터미널이 없어 ssh가 못 물음) + GIT_TERMINAL_PROMPT=0. 키체인·ssh-agent에 있는 로그인은 그대로 씀.
const { spawn } = require("node:child_process");
const { mkdirSync, rmSync, statSync } = require("node:fs");
const { isAbsolute, join } = require("node:path");

// 사람이 붙여 넣는 주소 → { url, name } | null. "주인/이름"은 GitHub 주소로.
function parseRepoUrl(input) {
  const s = typeof input === "string" ? input.trim() : "";
  if (!s || s.length > 2000 || /[\s\u0000-\u001f]/.test(s) || s.startsWith("-")) return null;
  let url = null, path = "";
  if (/^[\w.-]+\/[\w.-]+$/.test(s) && !/^\.{1,2}\//.test(s)) { url = `https://github.com/${s.replace(/\.git$/, "")}.git`; path = s; }
  else if (/^(https?|ssh):\/\//i.test(s)) {
    let u; try { u = new URL(s); } catch { return null; }
    if (!u.hostname || u.hostname.startsWith("-") || /^(-|%2d)/i.test(u.username)) return null; // ssh에 옵션으로 넘어가는 호스트·사용자 막기
    if (/^https?:$/.test(u.protocol)) { u.search = ""; u.hash = ""; const m = /^\/([^/]+\/[^/]+)\/(tree|blob|pull|issues|commit|commits|releases|actions)(\/|$)/.exec(u.pathname); if (m && u.hostname === "github.com") u.pathname = `/${m[1]}`; } // 브라우저에서 복사한 안쪽 주소
    url = u.toString().replace(/\/+$/, ""); path = u.pathname;
  } else { // git@호스트:경로
    const m = /^([\w][\w.-]*)@([\w][\w.-]*):([^:].*)$/.exec(s);
    if (!m || m[3].startsWith("-")) return null;
    url = s; path = m[3];
  }
  const name = path.replace(/\/+$/, "").split("/").pop().replace(/\.git$/i, "");
  return validName(name) ? { url, name } : null;
}

// 폴더 이름 하나로 쓸 수 있나(경로가 되지 않게)
const validName = (n) => typeof n === "string" && n.length > 0 && n.length <= 100 && !/[/\\:\u0000-\u001f]/.test(n) && !n.startsWith("-") && !/^\.+$/.test(n) && n === n.trim();
const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const mask = (s) => String(s).replace(/(\w+:\/\/)[^/@\s]+@/g, "$1…@"); // 주소 속 비밀번호·토큰 가림

const STEPS = [["Counting objects", 0, 3], ["Compressing objects", 3, 5], ["Receiving objects", 5, 80], ["Resolving deltas", 80, 95], ["Updating files", 95, 100]];
// git 진행 글 → 0~100(모르는 줄이면 null)
function progressOf(text) {
  let out = null;
  for (const m of String(text).matchAll(/(Counting objects|Compressing objects|Receiving objects|Resolving deltas|Updating files):\s+(\d+)%/g)) {
    const st = STEPS.find((x) => x[0] === m[1]);
    out = Math.round(st[1] + ((st[2] - st[1]) * Number(m[2])) / 100);
  }
  return out;
}

// 실패 글 → 화면이 고칠 방법을 말할 수 있는 종류
function cloneErrorKind(err) {
  const s = String(err).toLowerCase();
  if (/could not resolve host|failed to connect|connection (refused|timed out|reset)|network is unreachable|operation timed out|operation too slow/.test(s)) return "offline";
  if (/host key verification failed/.test(s)) return "hostKey";
  if (/permission denied|authentication failed|could not read (username|password)|terminal prompts disabled|\b40[13]\b|access denied/.test(s)) return "auth";
  if (/repository not found|not found|does not exist|does not appear to be a git repository/.test(s)) return "notFound";
  if (/no space left/.test(s)) return "disk";
  return "failed";
}

// 주소에 적힌 비밀번호·토큰을 뺀 주소(없으면 null) — 받은 뒤 .git/config에 평문으로 남지 않게. 다음부턴 git의 로그인 저장소(키체인 등)를 씀.
function withoutSecret(url) {
  if (!/^https?:/i.test(url)) return null;
  const u = new URL(url);
  if (!u.username && !u.password) return null;
  u.username = ""; u.password = "";
  return u.toString();
}

const running = new Map(); // id → { cancel, kill }
const ENV = () => ({ ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "https:http:ssh", SSH_ASKPASS_REQUIRE: "never", LC_ALL: "C" });

// 폴더 자리 잡기 — { dir } | { error }
function claim(parent, name) {
  if (typeof parent !== "string" || !isAbsolute(parent) || !isDir(parent)) return { error: "noParent" };
  if (!validName(name)) return { error: "badName" };
  const dir = join(parent, name);
  try { mkdirSync(dir); } catch (e) { return { error: e?.code === "EEXIST" ? "exists" : "noWrite" }; }
  return { dir };
}

function cloneRepo({ id, url, parent, name }, onProgress, git = "git") {
  const u = parseRepoUrl(url);
  if (!u) return Promise.resolve({ ok: false, kind: "badUrl" });
  if (typeof id !== "string" || !id || running.has(id)) return Promise.resolve({ ok: false, kind: "failed" });
  const c = claim(parent, name || u.name);
  if (c.error) return Promise.resolve({ ok: false, kind: c.error });
  return new Promise((res) => {
    let err = "", last = -1, cancelled = false, done = false, child;
    const finish = (code) => {
      if (done) return; done = true; running.delete(id);
      if (code === 0 && !cancelled) {
        const clean = withoutSecret(u.url);
        if (!clean) return res({ ok: true, path: c.dir });
        const wipe = () => { try { rmSync(c.dir, { recursive: true, force: true }); } catch { /* 아래와 같음 */ } res({ ok: false, kind: "failed" }); }; // 토큰을 못 지우면 받은 것도 안 남김
        const s = spawn(git, ["remote", "set-url", "origin", clean], { cwd: c.dir, env: ENV(), stdio: "ignore" });
        s.on("error", wipe); s.on("exit", (x) => (x === 0 ? res({ ok: true, path: c.dir }) : wipe()));
        return;
      }
      try { rmSync(c.dir, { recursive: true, force: true }); } catch { /* 못 지우면 남음 — 다음에 '이미 있음'으로 보임 */ }
      const kind = cancelled ? "cancelled" : cloneErrorKind(err);
      const lines = mask(err).split(/[\r\n]+/).map((x) => x.trim()).filter((x) => /^(fatal|error|remote: (?!Counting|Compressing|Enumerating|Total)|ssh:)/i.test(x));
      res({ ok: false, kind, detail: cancelled ? undefined : (lines.pop() || "").slice(0, 300) });
    };
    try { child = spawn(git, ["-c", "http.lowSpeedLimit=1", "-c", "http.lowSpeedTime=60", "clone", "--progress", "--", u.url, c.dir], { cwd: parent, env: ENV(), detached: true, stdio: ["ignore", "ignore", "pipe"] }); }
    catch { return finish(-1); }
    running.set(id, { cancel: () => { cancelled = true; try { process.kill(-child.pid, "SIGTERM"); } catch { child.kill(); } },
      kill: () => { cancelled = true; try { process.kill(-child.pid, "SIGKILL"); } catch { /* 이미 끝남 */ } try { rmSync(c.dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* 위와 같음 */ } } });
    child.stderr.on("data", (b) => {
      err = (err + b).slice(-20_000);
      const p = progressOf(b);
      if (p !== null && p > last) { last = p; onProgress?.(p); }
    });
    child.on("error", (e) => { err += `\n${e.message}`; finish(-1); });
    child.on("close", (code) => finish(code));
  });
}
const cancelClone = (id) => { const r = running.get(id); r?.cancel(); return !!r; };
const cancelAll = () => { for (const r of running.values()) r.kill(); }; // 앱 종료 — 끝나길 기다릴 수 없으니 바로 죽이고 폴더도 여기서 지움

function createRepo({ parent, name }, git = "git") {
  const c = claim(parent, typeof name === "string" ? name.trim() : "");
  if (c.error) return Promise.resolve({ ok: false, kind: c.error });
  return new Promise((res) => {
    let done = false;
    const finish = (ok) => { if (done) return; done = true; if (!ok) { try { rmSync(c.dir, { recursive: true, force: true }); } catch { /* 위와 같음 */ } } res(ok ? { ok: true, path: c.dir } : { ok: false, kind: "failed" }); };
    try { const ch = spawn(git, ["-c", "init.defaultBranch=main", "init", "--quiet"], { cwd: c.dir, env: ENV(), stdio: "ignore" }); ch.on("error", () => finish(false)); ch.on("close", (code) => finish(code === 0)); }
    catch { finish(false); }
  });
}

module.exports = { parseRepoUrl, validName, progressOf, cloneErrorKind, mask, withoutSecret, cloneRepo, cancelClone, cancelAll, createRepo, isDir };
