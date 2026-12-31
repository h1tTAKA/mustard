// 일렉트론 셸 — nunopi(Next 앱)를 데스크톱 창으로 감싼다.
// dev: ELECTRON_START_URL(예: http://localhost:3000) 로드(next dev 병행, HMR).
// prod: .next/standalone/server.js를 동적 포트로 spawn 후 그 localhost 로드.
// #981 다른 require·spawn보다 먼저 — 이후 모든 자식(데몬·서버·SNA)이 정리된 env를 상속.
require("./claude-env.cjs").stripParentClaudeEnv(process.env);
// Dock·Finder·open으로 켜면 PATH가 /usr/bin:/bin 정도뿐 → Homebrew·~/.local의 gh·glab·claude·codex를 못 찾음
// (GitHub 패널 "gh가 설치되어 있지 않아요"). 흔한 설치 위치를 뒤에 붙여둠(이미 있으면 그대로, 유저 PATH 우선).
{
  const have = new Set(String(process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin").split(":").filter(Boolean)); // PATH 자체가 없으면 기본값부터
  const extra = ["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", require("node:path").join(require("node:os").homedir(), ".local", "bin")].filter((d) => !have.has(d));
  if (extra.length) process.env.PATH = [...have, ...extra].join(":");
}
const { app, BrowserWindow, Menu, shell, ipcMain, Notification, dialog, clipboard, safeStorage, webContents, WebContentsView, globalShortcut, powerSaveBlocker, nativeImage } = require("electron");
// #1529 화면은 같은 서버에 동시에 6개까지만 연결됨 — 상태 알림·채팅처럼 열어 두는 연결과 커밋 자동 설명이 자리를 다 쓰면
// 봇·채팅 요청이 줄을 서서 멈춘 것처럼 보임. 이 컴퓨터 주소에만 제한을 풂(localhost = 개발 모드). 앱이 준비되기 전에 정해야 함.
app.commandLine.appendSwitch("ignore-connections-limit", "127.0.0.1,localhost");
const { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, cpSync, chmodSync, statSync } = require("node:fs");
const {
  runtimePathsToEnv,
  resolveClaudeCli,
  resolveCodexCli,
  resolveOpenCodeCli,
} = require("@sna-sdk/core/electron");
const { spawn } = require("node:child_process");
const { createDaemonClient } = require("./daemon-client.cjs");
const { ensureSnaDaemon, stopSnaDaemon, snaBusy, detachSnaDaemon } = require("./sna-daemon.cjs"); // #1358 채팅 AI 서버를 앱과 떼어 돌림
const { removeRepoHooks } = require("./agent-hooks.cjs");
const { installClaudeHooks } = require("./claude-hooks.cjs");
const { getProviderUsage } = require("./provider-usage.cjs");
const { startWatch, stopWatch, stopAll: stopAllWatchers } = require("./repo-watcher.cjs");
const { seen: seenText, freshLines } = require("./narration-dedupe.cjs");
const { loadSeen, saveSeen } = require("./narration-seen-store.cjs"); // #1031 레포별 디스크 저장 // #1019 재그리기 중복 내레이션 방지
const { installBrowserGuestPolicy, isAllowedUrl: isBrowserUrl, setAppChords, trackChordHost, forwardAppKeys } = require("./browser-guest.cjs"); // #1034 인앱 브라우저
const { tm } = require("./main-i18n.cjs"); // #1095 사용자 노출 문구 다국어
const githubBridge = require("./github-bridge.cjs"); // GitHub 패널(#809/#810) gh CLI 브릿지
const { join, dirname } = require("node:path");

// Mustard 리브랜딩(#900) — app 이름이 "nunopi"→"Mustard"로 바뀌며 userData 디렉터리도 바뀐다.
// 옛 "nunopi" userData(sqlite·Local Storage·설정)를 새 "Mustard" userData로 1회 복사해 데이터 보존.
// 이미 이관했거나(플래그) 새 쪽에 같은 파일이 있으면 덮지 않음(force:false). 실패해도 앱은 정상 기동.
function migrateUserData() {
  try {
    const cur = app.getPath("userData");           // 새(Mustard)
    const old = join(dirname(cur), "nunopi");       // 옛(nunopi)
    const flag = join(cur, ".migrated-from-nunopi");
    if (!existsSync(old) || existsSync(flag) || old === cur) return;
    mkdirSync(cur, { recursive: true });
    cpSync(old, cur, { recursive: true, force: false, errorOnExist: false });
    writeFileSync(flag, `migrated from ${old}\n`);
    console.log(`[migrate] userData ${old} → ${cur} 복사 완료`);
  } catch (e) {
    console.warn("[migrate] userData 이관 실패(무시, 앱은 정상 기동):", String(e?.message || e));
  }
}
const net = require("node:net");

// 빈 포트 하나 확보(패키지엔 devDep get-port가 없으므로 노드 net로 자체 구현).
function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// 특정 포트가 비어 있는지 확인.
function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", () => resolve(false));
    srv.listen(port, "127.0.0.1", () => srv.close(() => resolve(true)));
  });
}

// Next 서버 포트는 origin(host:port)이 곧 IndexedDB/localStorage 저장소 키라
// 매 실행 같아야 이력·북마크가 유지된다. 첫 실행에 빈 포트를 잡아 userData에
// 영속하고 이후 재사용. (SNA 포트는 origin 무관이라 동적 유지.)
async function getStableAppPort() {
  const file = join(app.getPath("userData"), "app-port.json");
  try {
    const saved = JSON.parse(readFileSync(file, "utf8"))?.port;
    if (Number.isInteger(saved) && (await isPortFree(saved))) return saved;
    if (Number.isInteger(saved)) {
      // 점유(외부 앱, 레어) — 새 포트로 갱신. origin이 바뀌어 기존 저장소와 분리되므로 경고.
      console.warn(`[electron] saved app port ${saved} in use — reallocating (stored data origin will change)`);
    }
  } catch { /* 첫 실행 */ }
  const port = await getFreePort();
  try {
    mkdirSync(app.getPath("userData"), { recursive: true });
    writeFileSync(file, JSON.stringify({ port }));
  } catch (e) { console.warn("[electron] app-port persist failed:", String(e)); }
  return port;
}

const DEV_URL = process.env.ELECTRON_START_URL; // 있으면 dev 모드
let serverProc = null;
let snaHandle = null;
let quitCompletely = false; // #1358 메뉴 "완전히 종료" — 채팅 AI 서버까지 끔
let win = null;

// resolver 실패(미설치)를 삼켜 경로만 반환.
function safeResolve(fn) {
  try { const r = fn(); return r?.path; } catch { return undefined; }
}

// #1171 에이전트 CLI 찾기·확인 — 로그인 셸 PATH를 합치고, 에이전트마다 --version이 통과한 실제 경로·로그인 상태.
// 결과는 ~/.nunopi/agent-detect.json에도 남김 — Next 서버(Crew)가 '안 뜸' 실패 이유를 붙일 때 읽음(main IPC를 못 부르니까).
const agentCli = require("./agent-cli.cjs");
let lastDetect = null, detecting = null, detectSeq = 0, detectTimer = null, snaPaths = null;
// 한 번에 하나(진행 중이면 그걸 같이 기다림) — force(다시 확인)는 새로 돌리고, 늦게 끝난 옛 감지가 새 결과를 덮지 않게 순번 확인(리뷰)
function detectAgents(force = false) {
  if (detecting && !force) return detecting;
  const p = runDetect(force, ++detectSeq);
  detecting = p;
  p.finally(() => { if (detecting === p) detecting = null; }).catch(() => {});
  return p;
}
async function runDetect(force, seq) {
  const { list, sp, at } = await agentCli.detectAll({ force });
  if (seq !== detectSeq) return list;
  if (sp) process.env.PATH = agentCli.mergePath(process.env.PATH, sp); // 이후 자식(SNA·gh 등)도 로그인 셸 PATH로
  lastDetect = { at, list, custom: customIds(), shellOk: !!sp }; // shellOk = 로그인 셸 PATH를 받았나 — 못 받았으면 '못 찾음'이 틀릴 수 있어 Crew가 막지 않음
  writeDetect();
  return list;
}
// custom = 사용자가 경로를 직접 지정한 것(설정·env) — SNA는 그 경로를 쓰니 Crew가 감지 결과로 막지 않게
function customIds() {
  const saved = loadSavedRuntimePaths(), env = process.env;
  return [["claude", saved.claudeCode || env.NUNOPI_CLAUDE_COMMAND?.trim() || env.SNA_CLAUDE_COMMAND?.trim()], ["codex", saved.codex || env.NUNOPI_CODEX_COMMAND?.trim()], ["opencode", saved.opencode || env.NUNOPI_OPENCODE_COMMAND?.trim()]].filter(([, p]) => p).map(([id]) => id);
}
// sna = SNA에 실제로 넘긴 경로(감지 id별) — 감지가 늦게 끝나 SNA가 다른(깨진) 경로를 받았는지 Crew가 비교(리뷰)
function writeDetect() {
  if (!lastDetect) return;
  try {
    const dir = join(require("node:os").homedir(), ".nunopi");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "agent-detect.json"), JSON.stringify({ ...lastDetect, sna: snaPaths }));
  } catch { /* 기록 실패는 무시 — 화면엔 IPC로 감 */ }
}
const detectedPath = (id) => lastDetect?.list.find((a) => a.id === id && a.status === "ok")?.path;

// 유저가 설정 UI에서 지정한 런타임 CLI 경로 — userData/runtime-paths.json 영속.
// 부팅 시 saved > env(NUNOPI_*_COMMAND) > resolver 우선순위로 반영("재시작 후 적용").
const RUNTIME_PATH_KEYS = ["claudeCode", "codex", "opencode", "gh"]; // gh=GitHub CLI(#810), 설정서 경로 지정 가능(없으면 PATH의 gh)
function runtimePathsFile() {
  return join(app.getPath("userData"), "runtime-paths.json");
}
function loadSavedRuntimePaths() {
  try {
    const raw = JSON.parse(readFileSync(runtimePathsFile(), "utf8"));
    const out = {};
    for (const k of RUNTIME_PATH_KEYS) {
      if (typeof raw?.[k] === "string" && raw[k].trim()) out[k] = raw[k].trim();
    }
    return out;
  } catch (e) {
    // 파일 없음(첫 실행)은 정상. 그 외(손상 json 등)는 경고만 남기고 빈 설정으로.
    if (e?.code !== "ENOENT") console.warn("[runtime-paths] load failed:", String(e));
    return {};
  }
}
function saveRuntimePaths(paths) {
  const out = {};
  for (const k of RUNTIME_PATH_KEYS) {
    if (typeof paths?.[k] === "string" && paths[k].trim()) out[k] = paths[k].trim();
  }
  mkdirSync(app.getPath("userData"), { recursive: true });
  writeFileSync(runtimePathsFile(), JSON.stringify(out, null, 2));
  return out;
}

// 런타임 서버를 electron main이 소유(전체 node_modules + asar/native 자동 처리).
// standalone Next는 이 서버에 env로 연결(자체 임베드는 트레이스 누락으로 불가).
async function startRuntimeServer() {
  const saved = loadSavedRuntimePaths();
  // #1171 SNA에 넘길 경로 — 사용자 지정 > env > 감지(--version 통과한 실제 경로, 깨진 shim 건너뜀 #1164) > SNA 자체 찾기.
  // 감지는 최대 5초까지만 기다림(창이 SNA 뒤에 뜨므로 로그인 셸이 느려도 창이 늦지 않게, 리뷰) — 못 끝나면 예전처럼 SNA 찾기로(감지는 뒤에서 마저 끝나 기록·화면에 반영).
  await Promise.race([detectAgents().catch(() => null), new Promise((r) => setTimeout(r, 5000))]);
  const runtimePaths = {
    claudeCode: saved.claudeCode || process.env.NUNOPI_CLAUDE_COMMAND?.trim() || detectedPath("claude") || safeResolve(resolveClaudeCli),
    codex: saved.codex || process.env.NUNOPI_CODEX_COMMAND?.trim() || detectedPath("codex") || safeResolve(resolveCodexCli),
    opencode: saved.opencode || process.env.NUNOPI_OPENCODE_COMMAND?.trim() || detectedPath("opencode") || safeResolve(resolveOpenCodeCli),
    grok: detectedPath("grok"), // SNA가 받는 키(runtimePathsToEnv) — 감지된 것만
    cursor: detectedPath("cursor"),
  };
  for (const k of Object.keys(runtimePaths)) if (!runtimePaths[k]) delete runtimePaths[k];
  console.log("[sna] runtimePaths:", JSON.stringify(runtimePaths));
  snaPaths = { claude: runtimePaths.claudeCode, codex: runtimePaths.codex, opencode: runtimePaths.opencode, grok: runtimePaths.grok, cursor: runtimePaths.cursor };
  writeDetect();
  // 주의: forked 런타임 서버는 better-sqlite3(네이티브)를 로드한다. 패키징(③)에서
  // electron ABI로 rebuild한 뒤 { nativeBinding } 경로를 넘겨야 electron-owned 실행이 됨
  // (미rebuild면 "compiled for a different Node.js version"). ③에서 nativeBinding 추가.
  // 패키지 앱(asar:false): SNA fork(RUN_AS_NODE)가 로드할 better-sqlite3를 electron-ABI 앱 사본으로 명시(#684 ③).
  const nativeBinding = app.isPackaged
    ? join(process.resourcesPath, "app", "node_modules", "better-sqlite3", "build", "Release", "better_sqlite3.node")
    : undefined;
  // #1358 SNA를 앱의 자식이 아니라 떼어 낸 데몬으로 — 앱을 닫아도 채팅 작업이 계속 돌고, 다시 열면 같은 데몬에 붙음.
  //  설정은 예전 startSnaServer와 같은 SNA_* 환경변수로 넘김(SDK 런처는 fork(IPC)가 고정이라 직접 띄움).
  const snaElectron = require.resolve("@sna-sdk/core/electron");
  const snaRoot = join(require("node:path").dirname(snaElectron), "..", "..");
  let consumerModules;
  try { consumerModules = join(require.resolve("better-sqlite3/package.json", { paths: [process.cwd()] }), "..", ".."); } catch { /* SDK와 같음 — 없으면 안 넘김 */ }
  const env = {
    ...runtimePathsToEnv(runtimePaths),
    SNA_APP_ID: "nunopi",
    SNA_ALLOWED_ORIGINS: "",
    SNA_DB_PATH: join(app.getPath("userData"), "sna.db"),
    SNA_MAX_SESSIONS: "8", // #1100 Crew 역할 세션(동시 3) + 분석·해설·질문 대기열(4) + 여유 1 — 기본 5면 Crew가 분석을 굶김
    ...(nativeBinding ? { SNA_SQLITE_NATIVE_BINDING: nativeBinding } : {}),
    ...(consumerModules ? { SNA_MODULES_PATH: consumerModules } : {}),
  };
  const d = await ensureSnaDaemon({
    userData: app.getPath("userData"),
    hostScript: app.isPackaged ? join(process.resourcesPath, "electron", "sna-daemon-host.cjs") : join(__dirname, "sna-daemon-host.cjs"),
    standaloneScript: join(snaRoot, "dist", "server", "standalone.js"),
    snaVersion: (() => { try { return JSON.parse(readFileSync(join(snaRoot, "package.json"), "utf8")).version; } catch { return "?"; } })(),
    env, isPortFree, getFreePort, log: (l) => console.log(l),
  });
  return { connection: { baseUrl: d.baseUrl, authToken: d.authToken } };
}

// standalone 서버 spawn(prod). extraEnv(런타임 커넥션)를 주입. 준비되면 baseUrl 반환.
// #1161 secret = 앱 화면 비밀값 — env가 아니라 전용 파이프(fd 3)로(env는 같은 사용자의 ps로 보일 수 있음, 리뷰). 서버는 MUSTARD_UI_TOKEN_FD를 보고 읽음.
async function startStandaloneServer(extraEnv, secret) {
  const port = await getStableAppPort();
  // 패키지: standalone은 extraResources로 process.resourcesPath/standalone.
  // 미패키지(electron electron/main.cjs): <appRoot>/.next/standalone.
  // 모노레포 standalone은 앱별로 중첩 산출(#898): standalone/apps/mustard/server.js.
  const serverJs = app.isPackaged
    ? join(process.resourcesPath, "standalone", "apps", "mustard", "server.js")
    : join(__dirname, "..", ".next", "standalone", "apps", "mustard", "server.js");
  serverProc = spawn(process.execPath, [serverJs], {
    cwd: dirname(serverJs), // #1000 open/Dock 실행 시 cwd="/" — cwd 기준 resolve가 엉뚱한 곳을 보지 않게(이중 안전)
    env: {
      ...process.env,
      ...extraEnv,
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      ELECTRON_RUN_AS_NODE: "1", // electron 바이너리를 순수 node로 실행
      ...(secret ? { MUSTARD_UI_TOKEN_FD: "3" } : {}),
    },
    stdio: secret ? ["inherit", "inherit", "inherit", "pipe"] : "inherit",
  });
  if (secret) { serverProc.stdio[3].on("error", () => {}); serverProc.stdio[3].end(secret); } // 서버가 먼저 죽어도(EPIPE) main이 같이 죽지 않게(리뷰)
  serverProc.on("exit", (code) => { if (code) console.error("[electron] standalone server exited", code); });

  const base = `http://127.0.0.1:${port}`;
  await waitReady(`${base}/api/sna/status`);
  return base;
}

async function waitReady(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok || r.status === 503) return; // 503=SNA 미기동이어도 서버 자체는 살아있음
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server not ready: ${url}`);
}

// 창 공통 배선 — 외부 링크 처리 + 전체화면 통지(#779). 메인 창·모드 전용 창(#789) 공유.
function wireWindowCommon(w) {
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\/(127\.0\.0\.1|localhost)/.test(url)) return { action: "allow" };
    shell.openExternal(url);
    return { action: "deny" };
  });
  w.on("enter-full-screen", () => w.webContents.send("window:fullscreen", true));
  w.on("leave-full-screen", () => w.webContents.send("window:fullscreen", false));
}

function createWindow(url) {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    // 타이틀바 숨기고 신호등만 — 콘텐츠(탭 바)가 최상단까지(#779).
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 14, y: 13 }, // 탭 바 높이 세로 중앙에 신호등
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true, // #1034 인앱 브라우저 — guest 설정은 browser-guest.cjs가 강제
    },
  });
  win.loadURL(url);
  wireWindowCommon(win);
  // 메인 창 렌더러가 리로드/재네비게이트되면(새로고침·크래시 복구) 그 렌더러가 들고 있던 "탭" 모드 점유는
  // release 없이 사라져 stale로 남는다("이미 열려 있어요" 오탐). 실제 페이지 이동 시 탭 점유를 전부 해제(#872).
  // did-navigate는 SPA 내부 라우팅(did-navigate-in-page)엔 안 걸려 정상 탭 점유는 안 건드린다.
  win.webContents.on("did-navigate", () => clearModeTabClaims());
  win.on("closed", () => { win = null; app.setBadgeCount(0); }); // 숫자는 화면이 세므로, 창이 없으면 지움(#1345)
}

// 모드 전용 창(#789) — 그 모드만 보이는 별도 창. appBase에 ?win=<kind> 를 붙여 로드.
// 렌더러(page.tsx)가 win 파라미터를 읽어 windowMode로 렌더한다. 반환된 창을 호출부가 추적.
function createModeWindow(kind, extra = {}) {
  const sep = appBase.includes("?") ? "&" : "?";
  const w = new BrowserWindow({
    width: 1100,
    height: 820,
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 14, y: 13 },
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true, // #1034 인앱 브라우저 — guest 설정은 browser-guest.cjs가 강제
    },
  });
  const qs = Object.entries(extra).filter(([, v]) => v).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join("");
  w.loadURL(`${appBase}${sep}win=${encodeURIComponent(kind)}${qs}`);
  wireWindowCommon(w);
  return w;
}

// 크로스창 모드 중복 레지스트리(#789) — 한 모드(ask/code/text)는 탭으로든 창으로든 한 번만.
// 탭은 메인 창 렌더러 메모리, 창은 별도 프로세스라 서로 못 보므로 main이 단일 소스로 든다.
// 창 닫힘은 아래 mode-window:open에서 release로 자동 해제(크래시에도 누수 없음).
const openModes = new Map(); // kind -> "tab" | "window"
function broadcastModes() {
  const kinds = [...openModes.keys()];
  for (const w of BrowserWindow.getAllWindows()) {
    try { w.webContents.send("modes:changed", kinds); } catch { /* 창 파괴 중 무시 */ }
  }
}
function claimMode(kind, where) {
  if (openModes.has(kind)) return false;
  openModes.set(kind, where);
  broadcastModes();
  return true;
}
function releaseMode(kind) {
  if (openModes.delete(kind)) broadcastModes();
}
// 메인 창 리로드 시 "탭" 점유 전부 해제(#872) — 리로드된 렌더러가 실제로 가진 모드 탭은 마운트 시 재점유(mode:claim)한다.
// "window" 점유는 별도 창이라 안 건드림(창 닫힘 시 자체 해제).
function clearModeTabClaims() {
  let changed = false;
  for (const [k, where] of openModes) if (where === "tab") { openModes.delete(k); changed = true; }
  if (changed) broadcastModes();
}

// #989 관리형 Claude 훅 설치(비동기, 실패해도 앱 정상) — appBase 확정 후. 화면 긁기는 안전망으로 유지.
// 부팅 토큰 — standalone 서버 env(MUSTARD_HOOK_TOKEN)와 엔드포인트 파일에만. dev(next dev 별도 기동)는 env가 없어 검사 생략.
const HOOK_TOKEN = require("node:crypto").randomBytes(16).toString("hex");
// #1161 앱 화면 비밀값 — Crew 변경 API(권한 허락 등)는 이 값이 든 앱 창 쿠키가 있어야 통과(에이전트가 스크립트로 자기 권한을 승인하지 못하게).
//  서버(전용 파이프)와 앱 창 쿠키에만 줌. main의 process.env엔 안 넣음 — SNA·터미널 데몬이 main env를 물려받아 에이전트에게 새므로.
const UI_TOKEN = require("node:crypto").randomBytes(32).toString("hex");
function setupClaudeHooks(base, token) {
  const saved = loadSavedRuntimePaths();
  const cliPath = saved.claudeCode || process.env.NUNOPI_CLAUDE_COMMAND?.trim() || safeResolve(resolveClaudeCli);
  installClaudeHooks({ userData: app.getPath("userData"), appBase: base, cliPath, token })
    .then((r) => console.log("[claude-hooks]", JSON.stringify(r)))
    .catch((e) => console.warn("[claude-hooks] failed:", String(e?.message || e)));
}

async function boot() {
  // Crew가 막기 직전 ~/.nunopi/agent-detect.request를 건드리면 바로 다시 감지(새 결과로만 막게, 리뷰). 1초 폴링.
  if (!detectTimer) require("node:fs").watchFile(join(require("node:os").homedir(), ".nunopi", "agent-detect.request"), { interval: 1000 }, (cur, prev) => { if (cur.mtimeMs > prev.mtimeMs) void detectAgents(true).catch(() => {}); });
  if (!detectTimer) { setInterval(() => void drainTrackerSync(), 2000).unref(); setInterval(() => void snapshotAssigned().catch(() => {}), 60_000).unref(); } // #1172 Crew의 트래커 동기화 요청·배정 이슈 목록
  detectTimer ??= setInterval(() => void detectAgents().catch(() => {}), 10 * 60_000).unref(); // #1171 activate로 boot가 다시 불려도 한 번만(리뷰). 설치·로그인이 앱 실행 중에 바뀌어도 기록이 따라가게(Crew는 15분 넘은 기록은 안 믿음)
  migrateUserData(); // #900 리브랜딩 — 옛 nunopi userData 1회 이관(창·서버 뜨기 전)
  try { loadRegistry(); } catch { /* #864 재시작 생존 세션 신원 복원 */ }
  if (DEV_URL) {
    void detectAgents().catch(() => {}); // #1171 dev에서도 상태·기록은 남김(SNA는 next dev가 띄움)
    // dev: next dev가 자체 임베드(간섭 방지) → main은 SNA 안 띄움.
    appBase = DEV_URL; // #765 버퍼 드라이버 POST 대상
    writeMcpEndpoint();
    setupClaudeHooks(DEV_URL, "");
    createWindow(DEV_URL);
    return;
  }
  // prod: main이 런타임 서버 소유 → 커넥션을 standalone Next에 env로 주입.
  snaHandle = await startRuntimeServer();
  const base = await startStandaloneServer({
    SNA_BASE_URL: snaHandle.connection.baseUrl,
    SNA_AUTH_TOKEN: snaHandle.connection.authToken,
    MUSTARD_HOOK_TOKEN: HOOK_TOKEN,
  }, UI_TOKEN);
  // #1161 창 띄우기 전에 심음(첫 요청부터 통과). httpOnly = 페이지 스크립트도 못 읽음, 만료 없음 = 디스크에 안 남는 세션 쿠키.
  //  인앱 브라우저는 다른 저장소(persist:mustard-browser)라 이 쿠키가 없음. 쿠키는 포트를 안 가려 127.0.0.1의 다른 포트에도 붙음
  //  → 기본 세션 창은 앱 주소만 열 것(외부·localhost 링크는 인앱 브라우저나 OS 브라우저로, 리뷰).
  await require("electron").session.defaultSession.cookies.set({ url: base, name: "mustard_ui", value: UI_TOKEN, httpOnly: true, sameSite: "strict" });
  appBase = base; // #765 버퍼 드라이버 POST 대상
  { const t = slackTokens(); if (t.app && t.bot) slack.start(); } // #1434 저장된 Slack 연결이 있으면 다시 붙음
  writeMcpEndpoint(); // #1070 MCP가 코드그래프 도구를 앱에 물을 주소
  setupClaudeHooks(base, HOOK_TOKEN);
  createWindow(base);
}

// 설정 UI(renderer) ↔ main IPC — 런타임 CLI 경로 저장/조회 + 재시작.
ipcMain.handle("window:isFullscreen", () => win?.isFullScreen() ?? false); // 초기 전체화면 상태(#779)
// 클립보드 이미지 → 임시 PNG 저장(#799) — 터미널 Cmd+V 이미지 붙여넣기. 경로를 렌더러가 터미널에 주입.
ipcMain.handle("clipboard:save-image", () => {
  try {
    const img = clipboard.readImage();
    if (img.isEmpty()) return { ok: false };
    const p = join(app.getPath("temp"), `nunopi-paste-${Date.now()}.png`);
    writeFileSync(p, img.toPNG());
    return { ok: true, path: p };
  } catch (e) { return { ok: false, error: String(e?.message || e) }; }
});
// 모드 전용 창 열기(#789) — 유효 kind + 아직 어디에도 안 떠 있을 때만. 창 닫히면 자동 해제.
ipcMain.handle("mode-window:open", (_e, kind) => {
  if (kind !== "ask" && kind !== "code" && kind !== "text" && kind !== "memorize") return { ok: false, reason: "invalid" };
  if (!appBase) return { ok: false, reason: "not-ready" }; // boot() 전엔 URL 없음(가드; 실제론 렌더러 IPC가 항상 이후)
  if (!claimMode(kind, "window")) return { ok: false, reason: "exists" };
  try {
    const w = createModeWindow(kind);
    w.on("closed", () => releaseMode(kind));
  } catch (e) {
    releaseMode(kind); // 창 생성 실패 시 점유 해제 — 안 하면 영구 점유로 영영 못 엶.
    return { ok: false, reason: "error", error: String(e?.message || e) };
  }
  return { ok: true };
});
// 인앱 브라우저 분리 창(#1034) — 멀티 모니터. 같은 앱 페이지를 ?win=browser 로 띄우고 BrowserPane만 렌더.
// 모드 창과 달리 여러 개 허용(레포·사이트별로 여러 화면에 띄울 수 있게).
ipcMain.handle("browser-window:open", (_e, payload) => {
  const url = String(payload?.url || "");
  const repo = String(payload?.repo || "");
  if (url && !isBrowserUrl(url)) return { ok: false, reason: "invalid" };
  if (!appBase) return { ok: false, reason: "not-ready" };
  try {
    const w = createModeWindow("browser", { url, repo, devtools: payload?.devtools ? "1" : "" }); // 개발자 도구 열림 이어받기
    w.setTitle("Browser");
  } catch (e) { return { ok: false, reason: "error", error: String(e?.message || e) }; }
  return { ok: true };
});
// 인앱 브라우저 포커스 중 앱이 가져갈 단축키 조합(#1034) — 렌더러가 설정 반영해 보냄.
// 개발자 도구를 같은 화면 안 webview에 띄움(#1034) — 별도 창 대신. 두 id 모두 보낸 창이 품은 webview여야 함
// (렌더러가 아무 id나 보내 다른 창·앱 UI의 devtools를 여는 것 방지).
function ownGuest(sender, id) {
  const wc = webContents.fromId(Number(id));
  return wc && !wc.isDestroyed() && wc.getType() === "webview" && wc.hostWebContents === sender ? wc : null;
}
// 개발자 도구는 창에 붙인 WebContentsView에(#1039 실측) — webview 안에 넣으면 devtools가 "hosted 모드"로 떠서
// 페이지와 연결이 안 됨(Elements 빈 화면). 렌더러가 자리(CSS px)를 알려주면 창 줌만큼 곱해 겹쳐 그림.
// 한계: 네이티브 뷰라 DOM 위에 그려짐 — ⌘K 팔레트 같은 창 전체 모달이 devtools 영역에선 가려짐.
const devtoolsViews = new Map(); // guest id → { view, win }
// 줌은 preload가 webFrame 줌으로 이미 곱해서 보냄(채널이 달라 main의 줌 값이 한 박자 늦을 수 있어서, #1039 리뷰).
const dtBounds = (_sender, r) => {
  const n = (v) => Math.round(Number(v) || 0);
  return { x: n(r?.x), y: n(r?.y), width: Math.max(0, n(r?.w)), height: Math.max(0, n(r?.h)) };
};
function closeDevtoolsView(id) {
  const d = devtoolsViews.get(id);
  if (!d) return;
  devtoolsViews.delete(id);
  try { if (!d.guest.isDestroyed()) d.guest.removeListener("destroyed", d.onGone); } catch { /* ignore */ } // 껐다 켤 때마다 쌓이지 않게
  try { const g = webContents.fromId(id); if (g && !g.isDestroyed() && g.isDevToolsOpened()) g.closeDevTools(); } catch { /* ignore */ }
  try { if (!d.win.isDestroyed()) d.win.contentView.removeChildView(d.view); } catch { /* ignore */ }
  try { if (!d.view.webContents.isDestroyed()) d.view.webContents.close(); } catch { /* ignore */ } // 닫아도 자동으로 안 지워짐(문서)
}
ipcMain.handle("browser:devtools-open", (e, { guestId, rect } = {}) => {
  const guest = ownGuest(e.sender, guestId), win = BrowserWindow.fromWebContents(e.sender);
  if (!guest || !win) return { ok: false };
  if (devtoolsViews.has(guest.id)) return { ok: true };
  const view = new WebContentsView(); // 새로 만든 webContents = 이동한 적 없음(setDevToolsWebContents 조건)
  view.webContents.setWindowOpenHandler(() => ({ action: "deny" })); // devtools 안 링크가 새 창으로 안 뜨게
  const host = e.sender;
  forwardAppKeys(view.webContents, () => host); // devtools에 포커스가 있어도 앱 단축키 동작
  win.contentView.addChildView(view);
  const b = dtBounds(e.sender, rect);
  view.setBounds(b); view.setVisible(b.width > 0 && b.height > 0);
  guest.setDevToolsWebContents(view.webContents);
  guest.openDevTools();
  const onGone = () => closeDevtoolsView(guest.id);
  devtoolsViews.set(guest.id, { view, win, guest, onGone });
  guest.once("destroyed", onGone);
  return { ok: true };
});
// 자리 갱신 — 크기 0(숨은 탭·숨은 레포 탭)이면 안 보이게.
ipcMain.on("browser:devtools-bounds", (e, { guestId, rect } = {}) => {
  const guest = ownGuest(e.sender, guestId), d = guest && devtoolsViews.get(guest.id);
  if (!d) return;
  const b = dtBounds(e.sender, rect);
  d.view.setVisible(b.width > 0 && b.height > 0);
  d.view.setBounds(b);
});
// 선택한 요소 스크린샷(#1037) — 그 영역만 잘라 임시 PNG로, 경로를 에이전트 프롬프트에 넣음(터미널 이미지 붙여넣기 #799와 같은 방식).
ipcMain.handle("browser:capture", async (e, { guestId, rect } = {}) => {
  const guest = ownGuest(e.sender, guestId);
  const n = (v) => Math.max(0, Math.round(Number(v) || 0));
  if (!guest || !rect) return { ok: false };
  // 화면 밖으로 일부 나간 요소 — 음수 x/y는 0으로 당기고 그만큼 폭·높이도 줄임(#1037 리뷰).
  const x = Number(rect.x) || 0, y = Number(rect.y) || 0;
  const r = { x: n(x), y: n(y), width: Math.max(1, n((Number(rect.w) || 0) + Math.min(0, x))), height: Math.max(1, n((Number(rect.h) || 0) + Math.min(0, y))) };
  try {
    const img = await guest.capturePage(r);
    if (img.isEmpty()) return { ok: false };
    const p = join(app.getPath("temp"), `mustard-pick-${Date.now()}.png`);
    writeFileSync(p, img.toPNG());
    return { ok: true, path: p };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
});
ipcMain.handle("browser:devtools-close", (e, { guestId } = {}) => {
  const guest = ownGuest(e.sender, guestId);
  if (guest) closeDevtoolsView(guest.id);
  return { ok: true };
});
// 에이전트용 브라우저 조작(#1041) — 렌더러가 탭(guest)을 레포와 함께 등록, mustard-mcp.cjs가 HTTP로 조작 요청.
const browserControl = require("./browser-control.cjs").createBrowserControl({
  getGuest: (id) => { const wc = webContents.fromId(Number(id)); return wc && !wc.isDestroyed() && wc.getType() === "webview" ? wc : null; },
  // 그 레포 브라우저가 안 열려 있으면 모든 창에 "열어줘" — 그 레포 WorkspaceView가 받아서 엶.
  // 레포 하나만 열리게(#1041 리뷰): 모든 창에 묻고 150ms 동안 "내 레포가 그 cwd를 품음" 답을 모아 가장 깊은 레포만 엶.
  requestOpen: (cwd, url) => {
    const reqId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    openClaims.set(reqId, []);
    for (const w of BrowserWindow.getAllWindows()) { try { w.webContents.send("browser:open-request", { cwd, url, reqId }); } catch { /* 닫히는 중 */ } }
    setTimeout(() => {
      const claims = openClaims.get(reqId) || []; openClaims.delete(reqId);
      const best = claims.sort((a, b) => b.depth - a.depth)[0];
      if (best && !best.sender.isDestroyed()) best.sender.send("browser:open-grant", { reqId, repo: best.repo, url });
    }, 150);
  },
  isAllowedUrl: isBrowserUrl,
  realpath: (p) => realOf(p), // 요청 때 호출(아래 정의) — MCP cwd와 등록 레포를 같은 실경로로 비교
  // 탭 고르기/닫기 — 그 탭(guest)을 품은 창의 렌더러에(그 BrowserPage가 처리).
  tabCommand: (guestId, action) => { const g = webContents.fromId(Number(guestId)); const host = g && !g.isDestroyed() ? g.hostWebContents : null; if (host && !host.isDestroyed()) host.send("browser:tab-command", { guestId: Number(guestId), action }); },
  computer: (tool, args, cwd) => computerUse.agentTool(tool, args, { cwd }), // 컴퓨터 사용(#1175)
  // Crew 지시(#1277) — 허용 동작만 앱 창 비밀값 쿠키로 대신 부름(승인·관문·삭제는 없음). appBase는 부팅 뒤 정해짐
  crew: (tool, args, cwd) => crewControl.call(tool, args, cwd),
});
const crewControl = require("./crew-control.cjs").createCrewControl({ appBase: () => appBase, uiToken: UI_TOKEN });
// 컴퓨터 사용(#1175) — 켜져 있는 동안만 전역 비상 정지 단축키(다른 앱이 앞에 있어도). 누르면 끄고 알림.
const computerUse = require("./computer-use.cjs");
// #1341 받아쓰기 — macOS 음성 인식 도우미(패키지: Resources/mustard-dictate)
const dictation = require("./dictation.cjs");
dictation.setHelper(app.isPackaged ? join(process.resourcesPath, "mustard-dictate") : join(__dirname, "..", "native", "dictation-macos", "dist", "mustard-dictate"));
// 로컬 모델 일꾼(asar 밖 — ELECTRON_RUN_AS_NODE는 asar를 못 읽음)과 엔진 패키지 위치
dictation.setLocalEngine(app.isPackaged ? join(process.resourcesPath, "electron", "stt-worker.mjs") : join(__dirname, "stt-worker.mjs"), app.isPackaged ? join(process.resourcesPath, "node_modules") : join(__dirname, "..", "..", "..", "node_modules"));
const speechModels = require("./speech-models.cjs");
speechModels.setBase(join(app.getPath("userData"), "speech-models"));
const broadcastModel = (p) => { for (const w of BrowserWindow.getAllWindows()) { try { w.webContents.send("speech-models:progress", p); } catch { /* 닫힘 */ } } };
ipcMain.handle("dictation:available", () => dictation.available());
ipcMain.handle("dictation:info", async () => ({ available: dictation.available(), local: dictation.localAvailable(), devices: await dictation.devices(), models: speechModels.status() }));
ipcMain.handle("dictation:start", (e, opts) => {
  const o = typeof opts === "string" ? { locale: opts } : { ...(opts || {}) };
  if (o.engine === "local") { o.modelPath = speechModels.modelPath(String(o.modelId || "")); if (!o.modelPath) o.engine = "system"; } // 모델이 없으면 기본 엔진으로
  return dictation.start(e.sender, o);
});
ipcMain.handle("speech-models:download", (_e, id) => speechModels.download(String(id), broadcastModel));
ipcMain.handle("speech-models:cancel", (_e, id) => { speechModels.cancel(String(id)); return true; });
ipcMain.handle("speech-models:remove", (_e, id) => speechModels.remove(String(id)));
ipcMain.handle("dictation:stop", () => { dictation.stop(); return true; });
ipcMain.handle("dictation:cancel", () => { dictation.cancel(); return true; });
ipcMain.handle("dictation:openSettings", (_e, which) => shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${which === "speech" ? "Privacy_SpeechRecognition" : "Privacy_Microphone"}`));
app.on("will-quit", () => dictation.shutdown());
// #1189 내장 도우미 — 패키징 앱은 Resources, 개발 실행은 build-app.mjs 결과(없으면 외부 드라이버)
computerUse.setHelperApp(app.isPackaged ? join(process.resourcesPath, "Mustard Computer Use.app") : join(__dirname, "..", "native", "computer-use-macos", "dist", "Mustard Computer Use.app"));
const STOP_KEY = process.platform === "darwin" ? "Control+Alt+Command+." : "Control+Alt+Shift+.";
function stopComputerUse() {
  computerUse.stop();
  syncComputerShortcut();
  for (const w of BrowserWindow.getAllWindows()) { try { w.webContents.send("computer:changed"); } catch { /* 닫히는 중 */ } }
  try { new Notification({ title: "Mustard", body: tm("computer.stopped") }).show(); } catch { /* 알림 불가 */ }
}
let stopKeyOk = true;
function syncComputerShortcut() {
  const on = computerUse.readConfig().enabled;
  if (on && !globalShortcut.isRegistered(STOP_KEY)) stopKeyOk = globalShortcut.register(STOP_KEY, stopComputerUse); // 다른 앱이 쓰는 중이면 false → 설정에 경고(리뷰)
  else if (!on && globalShortcut.isRegistered(STOP_KEY)) globalShortcut.unregister(STOP_KEY);
}
app.whenReady().then(syncComputerShortcut);
const computerStatus = async (force) => ({ ...(await computerUse.status({ force })), defaults: computerUse.DEFAULT_BLOCKED, stopKey: STOP_KEY, stopKeyOk, platform: process.platform, log: computerUse.readLog(undefined, 30) });
ipcMain.handle("keyboard:input-source", () => require("./keyboard-source.cjs").inputSourceId().catch(() => null)); // #1213 Option을 Alt로 "자동"
ipcMain.handle("clipboard:write-text", (_e, text) => { if (typeof text === "string" && text.length <= 1_000_000) clipboard.writeText(text); }); // #1196 터미널 OSC 52(창이 앞에 없어도 되게 main에서)
// #1209 브라우저 데이터 지우기 — 인앱 브라우저 세션(모든 레포 공유) 쿠키·저장소·캐시. 열린 페이지는 다시 불러오면 로그아웃 상태.
ipcMain.handle("browser:clear-data", async () => {
  try { const ses = require("electron").session.fromPartition(require("./browser-guest.cjs").PARTITION); await ses.clearStorageData(); await ses.clearCache(); return { ok: true }; }
  catch (e) { return { ok: false, reason: String((e && e.message) || e) }; }
});
// #1200 업데이트 확인 — GitHub 최신 릴리스와 앱 버전 비교(설치는 배포 채널 생기면). 실패는 ok:false로.
const updateCheck = require("./update-check.cjs");
ipcMain.handle("update:check", () => updateCheck.check(app.getVersion(), "h1tTAKA/mustard").catch((e) => ({ ok: false, current: app.getVersion(), reason: String((e && e.message) || e) })));
// #1199 다른 앱에서 열기 — 설치된 앱만(매번 감지, 파일 존재 확인뿐이라 가벼움) + 앱 아이콘. 열 폴더는 main이 검사, 앱은 목록 id로만.
const openIn = require("./open-in.cjs");
// 아이콘 둘레 투명 여백을 잘라 32px로 — 앱마다 같은 크기로 꽉 차게(화면은 둥근 테두리를 둘러 어두운 아이콘도 경계가 보이게)(앱 확인)
function trimIcon(im) {
  const { width: w, height: h } = im.getSize(), b = im.toBitmap();
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (b[(y * w + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return im.resize({ width: 32, height: 32 });
  const s = Math.min(w, h, Math.max(x1 - x0, y1 - y0) + 1); // 정사각이 아닌 이미지에서도 안 넘치게(리뷰)
  const x = Math.max(0, Math.min(w - s, Math.round((x0 + x1 + 1 - s) / 2))), y = Math.max(0, Math.min(h - s, Math.round((y0 + y1 + 1 - s) / 2)));
  return im.crop({ x, y, width: s, height: s }).resize({ width: 32, height: 32, quality: "best" });
}
ipcMain.handle("open-in:list", async () => {
  if (process.platform !== "darwin") return [{ id: "files", kind: "files", name: "", icon: null }];
  const apps = [{ id: "finder", kind: "files", name: "Finder", appPath: "/System/Library/CoreServices/Finder.app" }, ...openIn.detect()];
  return Promise.all(apps.map(async (a) => ({ id: a.id, kind: a.kind, name: a.name, icon: await nativeImage.createThumbnailFromPath(a.appPath, { width: 64, height: 64 }).then((im) => (im.isEmpty() ? null : trimIcon(im).toDataURL())).catch(() => null) }))); // 앱 진짜 아이콘(getFileIcon은 .app에 빈 네모를 줌 — 앱 확인)
});
ipcMain.handle("open-in:open", async (_e, { id, dir } = {}) => {
  const real = openIn.safeDir(dir); // 실제 경로(., .., 링크 푼 것) — 번들 폴더면 null
  if (!real) return { ok: false, reason: "bad dir" };
  if (id === "finder" || id === "files") { const err = await shell.openPath(real); return err ? { ok: false, reason: err } : { ok: true }; }
  const a = process.platform === "darwin" ? openIn.detect().find((x) => x.id === id) : null;
  if (!a) return { ok: false, reason: "not installed" };
  return new Promise((res) => require("node:child_process").execFile("open", ["-a", a.appPath, real], { timeout: 10000 }, (e) => res(e ? { ok: false, reason: String(e.message || e) } : { ok: true })));
});
// #1399 봇 삭제 — 서버가 비켜 둔 봇 폴더를 OS 휴지통으로(경로 검사는 bot-trash.cjs)
ipcMain.handle("bots:trash", async (_e, p) => {
  const real = require("./bot-trash.cjs").trashTarget(p);
  if (!real) return { ok: false, reason: "bad path" };
  try { await shell.trashItem(real); return { ok: true }; } catch (e) { return { ok: false, reason: String(e?.message || e) }; }
});
ipcMain.handle("shell:open-external", (_e, url) => { if (typeof url === "string" && /^https?:\/\//i.test(url)) void shell.openExternal(url); }); // #1193 터미널 링크 — http(s)만
ipcMain.handle("computer:status", (_e, { force } = {}) => computerStatus(!!force));
ipcMain.handle("computer:set", (_e, patch = {}) => {
  const p = {};
  if (typeof patch.enabled === "boolean") p.enabled = patch.enabled;
  if (Array.isArray(patch.blocked)) p.blocked = patch.blocked.filter((s) => typeof s === "string").map((s) => s.trim()).filter(Boolean).slice(0, 100);
  computerUse.writeConfig(p);
  syncComputerShortcut();
  return computerStatus(false);
});
// 권한 받기 = 드라이버가 자기 앱을 띄워 macOS 프롬프트(권한이 드라이버에 붙음). 유저가 시스템 설정에서 켜야 끝남.
ipcMain.handle("computer:grant", (_e, { kind } = {}) => computerUse.grant(kind));
ipcMain.handle("computer:reset", () => computerUse.resetAccess()); // #1189 내장 도우미의 macOS 허용 지우기
const PRIVACY = { accessibility: "Privacy_Accessibility", screen: "Privacy_ScreenCapture" };
ipcMain.handle("computer:open-privacy", (_e, { kind } = {}) => { if (process.platform === "darwin" && PRIVACY[kind]) void shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${PRIVACY[kind]}`); });
const openClaims = new Map(); // reqId → [{ sender, repo, depth }]
const realOf = (p) => { try { return require("node:fs").realpathSync(p); } catch { return String(p || ""); } };
ipcMain.on("browser:claim-open", (e, { reqId, repo, cwd } = {}) => {
  const list = openClaims.get(reqId); if (!list) return;
  const r = realOf(repo).replace(/\/+$/, ""), c = realOf(cwd).replace(/\/+$/, ""); // 심볼릭 링크로 연 레포도 맞게
  if (r && (c === r || c.startsWith(r + "/"))) list.push({ sender: e.sender, repo, depth: r.length });
});
ipcMain.on("browser:register", (e, { guestId, repo, visible } = {}) => { const g = ownGuest(e.sender, guestId); if (g) browserControl.register(g, { repo: realOf(repo), visible }); }); // 실경로로 — MCP의 cwd(process.cwd)는 실경로
ipcMain.on("browser:unregister", (e, { guestId } = {}) => { if (ownGuest(e.sender, guestId)) browserControl.unregister(guestId); });
// 부팅마다 새 토큰으로 띄우고 주소·토큰을 0600 파일에 — MCP 스크립트가 매 요청 때 읽음(포트가 바뀌어도 OK).
const BROWSER_TOKEN = require("node:crypto").randomBytes(24).toString("hex");
// #1070 Mustard MCP(브라우저 + 코드그래프) 엔드포인트 — 브라우저 조작 주소·토큰 + Next 앱 주소. 둘 중 정해지는 대로 다시 씀.
const mcpEndpointFile = () => join(app.getPath("userData"), "mustard-mcp-endpoint.json");
let browserPort = null;
function writeMcpEndpoint() {
  if (!browserPort) return;
  try {
    // 앱 주소가 아직이면(부팅 중) 지난 값 유지 — null로 덮으면 그 사이 뜬 에이전트가 코드그래프 도구를 못 봄(#1070 리뷰). 포트는 보통 고정.
    let prevApp = null; try { prevApp = JSON.parse(readFileSync(mcpEndpointFile(), "utf8")).appUrl || null; } catch { /* 처음 */ }
    writeFileSync(mcpEndpointFile(), JSON.stringify({ url: `http://127.0.0.1:${browserPort}/call`, token: BROWSER_TOKEN, appUrl: appBase || prevApp }), { mode: 0o600 });
    chmodSync(mcpEndpointFile(), 0o600); // mode는 새로 만들 때만 적용 — 이미 있던 파일도 0600으로
  } catch (e) { console.warn("[mustard-mcp] endpoint write failed:", String(e?.message || e)); }
}
app.whenReady().then(() => browserControl.listen(BROWSER_TOKEN)).then(({ port }) => {
  browserPort = port;
  writeMcpEndpoint();
  // 유저 에이전트들에 Mustard MCP 자동 등록(이미 같으면 건너뜀). 안 깔린 에이전트는 건너뜀.
  // 패키징 앱에서만 — dev 실행이 등록을 dev 바이너리·dev userData로 덮어 패키징 앱과 번갈아 깨지지 않게(#1041 리뷰).
  if (!app.isPackaged) return;
  const clis = agentClis();
  return require("./mustard-mcp-install.cjs").installMustardMcp({ // #1070 깔린 에이전트 전부(Claude·Codex·Grok·OpenCode·Cursor·Gemini)
    userData: app.getPath("userData"),
    execPath: process.execPath,
    claudePath: clis.claude, codexPath: clis.codex, grokPath: clis.grok,
  }).then((r) => console.log("[mustard-mcp]", JSON.stringify(r)));
}).catch((err) => console.warn("[browser-control] setup failed:", String(err?.message || err)));
ipcMain.on("browser:set-chords", (e, list) => { trackChordHost(e.sender); setAppChords(e.sender.id, list); });
ipcMain.on("browser:set-default-zoom", (_e, f) => require("./browser-guest.cjs").setDefaultZoom(f)); // #1209 새 탭 기본 줌(설정은 렌더러)
ipcMain.on("browser:set-agent-control", (_e, on) => browserControl.setAgentEnabled(on === true)); // #1209 에이전트 브라우저 조작 켬/끔(설정은 렌더러)
ipcMain.on("browser:set-user-agent", (_e, mode) => require("./browser-guest.cjs").setUserAgentMode(mode)); // #1209 브라우저 ID 정리됨/기본
// 탭 쪽 모드 점유/해제/조회(#789) — 메인 창 렌더러가 모드 탭 추가·닫기·복원 시 호출.
ipcMain.handle("mode:claim", (_e, kind) => ({ ok: claimMode(kind, "tab") }));
ipcMain.handle("mode:release", (_e, kind) => { releaseMode(kind); return { ok: true }; });
ipcMain.handle("mode:isOpen", (_e, kind) => openModes.has(kind));
ipcMain.handle("mode:list", () => [...openModes.keys()]);
ipcMain.handle("runtime-paths:get", () => loadSavedRuntimePaths());
// #1171 에이전트 상태 — force면 로그인 셸 PATH부터 다시(설정의 "다시 확인"). 결과: [{id,label,status,path,version,auth,install,tried}]
// #1184 인자 속 알려진 권한 플래그 → 권한 선택. 렌더러가 옛 추가 인자 옮기기·인자 칸 저장 때 부름.
ipcMain.handle("agents:lift", (_e, { agent, args }) => (agentCatalog.BY_ID.has(agent) ? agentCatalog.liftPermission(agent, String(args || "")) : null));
// 에이전트 CLI 자리 — Mustard MCP 등록과 MCP 관리가 같이 씀
function agentClis() {
  const rp = loadSavedRuntimePaths(), grok = join(require("node:os").homedir(), ".grok", "bin", "grok");
  return { claude: rp.claudeCode || process.env.NUNOPI_CLAUDE_COMMAND?.trim() || safeResolve(resolveClaudeCli), codex: rp.codex || process.env.NUNOPI_CODEX_COMMAND?.trim() || safeResolve(resolveCodexCli), grok: existsSync(grok) ? grok : null };
}
// #1517 MCP 서버·스킬 관리 — 비밀 값은 돌려주지 않음(agent-tools.cjs)
ipcMain.handle("agent-tools", async (_e, { op, ...a } = {}) => {
  const T = require("./agent-tools.cjs"), o = { clis: agentClis() };
  try {
    if (op === "mcp") return { ok: true, data: T.listMcp(o) };
    if (op === "mcp-add") { await T.addMcp(o, a); return { ok: true }; }
    if (op === "mcp-copy") { await T.copyMcp(o, a); return { ok: true }; }
    if (op === "mcp-remove") { await T.removeMcp(o, a); return { ok: true }; }
    if (op === "skills") return { ok: true, data: T.listSkills(o) };
    if (op === "skill-set") { T.setSkill(o, a); return { ok: true }; }
    if (op === "skill-open") { shell.showItemInFolder(join(T.findSkill(o, a.dir).dir, T.findSkill(o, a.dir).on ? "SKILL.md" : "SKILL.md.off")); return { ok: true }; }
    return { ok: false, error: "bad op" };
  } catch (e) { return { ok: false, error: String(e?.message ?? e).slice(0, 300) }; }
});
ipcMain.handle("agents:detect", async (_e, force) => { try { return { ok: true, list: await detectAgents(!!force) }; } catch (e) { return { ok: false, error: String(e?.message ?? e) }; } });
ipcMain.handle("runtime-paths:set", (_e, paths) => { const saved = saveRuntimePaths(paths); if (lastDetect) { lastDetect.custom = customIds(); writeDetect(); } void detectAgents(true).catch(() => {}); return { ok: true, saved }; }); // #1171 사용자 지정 경로(custom)가 바로 감지 기록에(Crew가 옛 기록으로 막지 않게)
// GitHub 패널(#810) — gh 경로는 설정값 우선, 없으면 PATH의 gh. IPC로 인증 상태 진단(서브3~5가 데이터 IPC 추가).
const ghExe = () => loadSavedRuntimePaths().gh || "gh";

// 토큰(PAT) 폴백(#826, 서브6) — gh auth login 없이 PAT를 GH_TOKEN으로 주입.
// safeStorage(OS 키체인)로 암호화 저장. 값은 렌더러 비노출(존재 여부만).
function ghTokenFile() { return join(app.getPath("userData"), "gh-token.json"); }
function loadGhToken() {
  try {
    const { enc } = JSON.parse(readFileSync(ghTokenFile(), "utf8"));
    if (!enc || !safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.decryptString(Buffer.from(enc, "base64")) || null;
  } catch { return null; } // 파일 없음/복호화 실패 → 토큰 없음
}
function saveGhToken(token) {
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, detail: tm("token.noSafeStorage") };
  try {
    mkdirSync(app.getPath("userData"), { recursive: true });
    const enc = safeStorage.encryptString(String(token)).toString("base64");
    writeFileSync(ghTokenFile(), JSON.stringify({ enc }));
    return { ok: true };
  } catch (e) {
    return { ok: false, detail: String(e?.message || e).slice(0, 300) }; // 디스크 풀·권한 등 → reject 대신 에러 객체
  }
}
function clearGhToken() { try { rmSync(ghTokenFile()); } catch { /* 없으면 무시 */ } }
// gh 실행 env — 저장된 토큰 있으면 GH_TOKEN 주입, 없으면 기본 env(undefined → 브릿지가 process.env).
function ghEnv() { const tok = loadGhToken(); return tok ? { ...process.env, GH_TOKEN: tok } : undefined; }

// 연동 확장(#960) — 호스트별 토큰(safeStorage). gh(github)는 위 전용 함수, 여기선 bitbucket/azure.
const TOKEN_HOSTS = ["bitbucket", "azure", "vercel", "supabase", "linear", "jira"];
const glabExe = () => loadSavedRuntimePaths().glab || "glab";
function hostTokenFile(host) { return join(app.getPath("userData"), `token-${host}.json`); }
function loadHostToken(host) {
  try {
    const { enc } = JSON.parse(readFileSync(hostTokenFile(host), "utf8"));
    if (!enc || !safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.decryptString(Buffer.from(enc, "base64")) || null;
  } catch { return null; }
}
function saveHostToken(host, token) {
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, detail: tm("token.noSafeStorage") };
  try {
    mkdirSync(app.getPath("userData"), { recursive: true });
    const enc = safeStorage.encryptString(String(token)).toString("base64");
    writeFileSync(hostTokenFile(host), JSON.stringify({ enc }));
    return { ok: true };
  } catch (e) { return { ok: false, detail: String(e?.message || e).slice(0, 300) }; }
}
function clearHostToken(host) { try { rmSync(hostTokenFile(host)); } catch { /* 없으면 무시 */ } }

// 토큰 IPC(#826) — set(저장)/status(존재 여부만)/clear(삭제).
ipcMain.handle("github:set-token", (_e, { token }) => {
  if (typeof token !== "string" || !token.trim()) return { ok: false, detail: tm("token.empty") };
  return saveGhToken(token.trim());
});
ipcMain.handle("github:token-status", () => ({ hasToken: loadGhToken() != null }));
ipcMain.handle("github:clear-token", () => { clearGhToken(); return { ok: true }; });

// 연동 확장(#960) — GitLab glab 감지(authDiagnose 재사용) + bitbucket/azure 토큰.
ipcMain.handle("integrations:glab-status", (_e, { cwd } = {}) => githubBridge.authDiagnose({ gh: glabExe(), cwd: cwd || undefined, env: undefined }));

// GitLab 조회(#964) — glab JSON을 GitHub 형태(GhPr/GhIssue)로 정규화해 UI 재사용.
function glState(s) { const v = String(s || "").toLowerCase(); return v === "merged" ? "MERGED" : v === "closed" ? "CLOSED" : "OPEN"; } // opened/locked → OPEN
function glActor(a) { return { login: a?.username || a?.name || "", name: a?.name }; }
function glLabels(ls) { return (Array.isArray(ls) ? ls : []).map((l) => ({ name: typeof l === "string" ? l : (l?.name || ""), color: (l && l.color) || "" })); }
function mapGlMr(m) { return { number: m.iid, title: m.title || "", state: glState(m.state), isDraft: !!(m.draft || m.work_in_progress), author: glActor(m.author), createdAt: m.created_at || "", updatedAt: m.updated_at || "", statusCheckRollup: [] }; }
function mapGlIssue(i) { return { number: i.iid, title: i.title || "", state: glState(i.state), labels: glLabels(i.labels), author: glActor(i.author), createdAt: i.created_at || "", updatedAt: i.updated_at || "" }; }
async function glJsonList(cwd, args, mapper) {
  const r = await githubBridge.ghJson({ gh: glabExe(), cwd: cwd || undefined, env: undefined, args });
  if (!r.ok) return r;
  return { ok: true, data: (Array.isArray(r.data) ? r.data : []).map(mapper) };
}
async function glJsonOne(cwd, args, mapper) {
  const r = await githubBridge.ghJson({ gh: glabExe(), cwd: cwd || undefined, env: undefined, args });
  if (!r.ok) return r;
  return { ok: true, data: mapper(r.data) };
}
// glab state 인자: opened/closed/merged/all(gh와 다름). gh 필터(open/closed/all) → glab 매핑.
function glStateArg(state) { return state === "closed" ? "closed" : state === "all" ? "all" : "opened"; }
ipcMain.handle("integrations:glab-mr-list", (_e, { cwd, state, limit }) => {
  const lim = Math.min(Math.max(Number(limit) || 50, 1), 1000);
  return glJsonList(cwd, ["mr", "list", "--output", "json", "--state", glStateArg(state), "--per-page", String(lim)], mapGlMr);
});
ipcMain.handle("integrations:glab-mr-view", (_e, { cwd, number }) => {
  const n = Number(number); if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid mr number" };
  return glJsonOne(cwd, ["mr", "view", String(n), "--output", "json"], (m) => ({ ...mapGlMr(m), assignees: (m.assignees || []).map(glActor), body: m.description || "", comments: [], mergeStateStatus: "", url: m.web_url || "", reactionGroups: [] }));
});
ipcMain.handle("integrations:glab-issue-list", (_e, { cwd, state, limit }) => {
  const lim = Math.min(Math.max(Number(limit) || 50, 1), 1000);
  return glJsonList(cwd, ["issue", "list", "--output", "json", "--state", glStateArg(state), "--per-page", String(lim)], mapGlIssue);
});
ipcMain.handle("integrations:glab-issue-view", (_e, { cwd, number }) => {
  const n = Number(number); if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid issue number" };
  return glJsonOne(cwd, ["issue", "view", String(n), "--output", "json"], (i) => ({ ...mapGlIssue(i), assignees: (i.assignees || []).map(glActor), milestone: i.milestone ? { title: i.milestone.title } : null, body: i.description || "", comments: [], url: i.web_url || "", reactionGroups: [] }));
});
ipcMain.handle("integrations:set-token", (_e, { host, token }) => {
  if (!TOKEN_HOSTS.includes(host)) return { ok: false, detail: "invalid host" };
  if (typeof token !== "string" || !token.trim()) return { ok: false, detail: tm("token.empty") };
  return saveHostToken(host, token.trim());
});
ipcMain.handle("integrations:token-status", (_e, { host }) => ({ hasToken: TOKEN_HOSTS.includes(host) && loadHostToken(host) != null }));
ipcMain.handle("integrations:clear-token", (_e, { host }) => { if (TOKEN_HOSTS.includes(host)) clearHostToken(host); return { ok: true }; });

// #1172 이슈 트래커(Linear·Jira) — 호출은 여기서만(토큰은 화면으로 안 감). Jira 사이트·이메일은 비밀이 아니라 일반 파일.
const trackers = require("./trackers.cjs");
const jiraCfgFile = () => join(app.getPath("userData"), "jira.json");
function loadJiraCfg() { try { const j = JSON.parse(readFileSync(jiraCfgFile(), "utf8")); return { site: String(j.site || ""), email: String(j.email || "") }; } catch { return { site: "", email: "" }; } }
function trackerClient(provider) {
  if (provider === "linear") { const token = loadHostToken("linear"); return token ? trackers.linear({ token }) : null; }
  if (provider === "jira") { const token = loadHostToken("jira"), cfg = loadJiraCfg(); if (!token || !cfg.site) return null; try { return trackers.jira({ ...cfg, site: trackers.siteOf(cfg.site), token }); } catch { return null; } } // https 아니면 연결 안 됨
  return null;
}
const notConnected = { ok: false, state: "not-connected", detail: "" };
const withClient = (provider, fn) => { const c = trackerClient(provider); return c ? trackers.run(() => fn(c)) : notConnected; };
// 연결 저장 — 저장 전에 확인(틀린 키면 저장 안 함). Jira는 사이트·이메일 함께.
ipcMain.handle("trackers:connect", async (_e, { provider, token, site, email }) => {
  if (!["linear", "jira"].includes(provider) || typeof token !== "string" || !token.trim()) return { ok: false, state: "error", detail: tm("token.empty") };
  if (provider === "jira" && !String(site || "").trim()) return { ok: false, state: "error", detail: "site" };
  let cfg = null;
  try { cfg = provider === "jira" ? { site: trackers.siteOf(site), email: String(email || "").trim() } : null; new URL(cfg?.site || "https://x"); } catch { return { ok: false, state: "error", detail: "site" }; }
  const client = provider === "linear" ? trackers.linear({ token: token.trim() }) : trackers.jira({ ...cfg, token: token.trim() });
  const r = await trackers.run(() => client.check());
  if (!r.ok) return r;
  const saved = saveHostToken(provider, token.trim());
  if (!saved.ok) return { ...saved, state: "error" };
  if (cfg) { mkdirSync(app.getPath("userData"), { recursive: true }); writeFileSync(jiraCfgFile(), JSON.stringify(cfg)); }
  return r;
});
// Slack(#1434 H14) — Socket Mode. App·Bot 토큰은 키체인(token-slack-app/-bot), 렌더러엔 연결 여부·팀 이름만.
const slackTokens = () => ({ app: loadHostToken("slack-app"), bot: loadHostToken("slack-bot") });
const slack = require("./slack.cjs").createSlack({ tokens: slackTokens, appBase: () => appBase, uiToken: UI_TOKEN, log: (m, e) => console.error("[slack]", m, String(e?.message || e)) });
ipcMain.handle("slack:connect", async (_e, { app: appTok, bot } = {}) => {
  const a = String(appTok || "").trim(), b = String(bot || "").trim();
  try { await slack.check(a, b); } catch (e) { return { ok: false, detail: String(e?.message || e).slice(0, 200) }; }
  const s1 = saveHostToken("slack-app", a);
  if (!s1.ok) return s1;
  const s2 = saveHostToken("slack-bot", b);
  if (!s2.ok) { clearHostToken("slack-app"); return s2; }
  slack.start();
  return { ok: true };
});
ipcMain.handle("slack:disconnect", () => { slack.stop(); clearHostToken("slack-app"); clearHostToken("slack-bot"); return { ok: true }; });
ipcMain.handle("slack:status", () => { const t = slackTokens(); return { ok: true, connected: !!(t.app && t.bot), ...slack.status() }; });
app.on("before-quit", () => slack.stop());
ipcMain.handle("trackers:disconnect", (_e, { provider }) => { if (["linear", "jira"].includes(provider)) { clearHostToken(provider); if (provider === "jira") rmSync(jiraCfgFile(), { force: true }); } return { ok: true }; });
// 상태 — 연결 안 됨이면 not-connected, 됐으면 실제 확인(이름·조직)
ipcMain.handle("trackers:status", async (_e, { provider }) => {
  const r = await withClient(provider, (c) => c.check());
  return provider === "jira" ? { ...r, ...loadJiraCfg() } : r;
});
ipcMain.handle("trackers:list", (_e, { provider, query }) => withClient(provider, (c) => c.list({ query: String(query || "").slice(0, 200) })));
ipcMain.handle("trackers:view", (_e, { provider, id }) => withClient(provider, (c) => c.view(String(id))));
ipcMain.handle("trackers:states", (_e, { provider, issue }) => withClient(provider, (c) => c.states(issue)));
ipcMain.handle("trackers:set-state", (_e, { provider, issue, stateId }) => withClient(provider, (c) => c.setState(issue, String(stateId))));
ipcMain.handle("trackers:comment", (_e, { provider, issue, body }) => withClient(provider, (c) => c.comment(issue, String(body || "").slice(0, 20000))));

// ── 상태 동기화(#1172) — 시작 → 진행 중, PR → 이슈에 링크 댓글, (선택) 머지 → 완료. 설정은 main 파일(Crew·main 둘 다 여기서 판단).
const SYNC_DEFAULTS = { start: true, pr: true, done: false };
const syncCfgFile = () => join(app.getPath("userData"), "tracker-sync.json");
function loadSyncCfg() { try { return { ...SYNC_DEFAULTS, ...JSON.parse(readFileSync(syncCfgFile(), "utf8")) }; } catch { return { ...SYNC_DEFAULTS }; } }
ipcMain.handle("trackers:sync-get", () => loadSyncCfg());
ipcMain.handle("trackers:sync-set", (_e, cfg) => {
  const next = { ...loadSyncCfg() };
  for (const k of Object.keys(SYNC_DEFAULTS)) if (typeof cfg?.[k] === "boolean") next[k] = cfg[k];
  try { mkdirSync(app.getPath("userData"), { recursive: true }); writeFileSync(syncCfgFile(), JSON.stringify(next)); } catch { /* 다음에 다시 */ }
  return next;
});
// 브랜치·PR 제목에서 키(ENG-12) — 작업공간 이름에 키가 들어감(#1172)
const trackerKeyIn = (s) => /(?:^|[^A-Za-z0-9])([A-Za-z][A-Za-z0-9_]{1,9}-\d+)(?![A-Za-z0-9])/.exec(String(s || ""))?.[1]?.toUpperCase() ?? null;
// 키만 알면 연결된 트래커에서 찾기(Linear 먼저 — 키로 바로 조회됨)
// 둘 다 연결됐는데 같은 키가 양쪽에 있으면 어느 건지 모르니 건너뜀(엉뚱한 이슈를 안 건드리게, 리뷰)
async function findTrackerIssue(key, provider) {
  const hits = [];
  for (const p of provider ? [provider] : ["linear", "jira"]) {
    const c = (() => { try { return trackerClient(p); } catch { return null; } })();
    if (!c) continue;
    const r = await trackers.run(() => c.view(key));
    if (r.ok && r.data?.key?.toUpperCase() === key) hits.push({ client: c, issue: r.data });
  }
  return hits.length === 1 ? hits[0] : null;
}
async function trackerSync(event, { provider, key, url }) {
  const cfg = loadSyncCfg();
  if (!key || !cfg[event]) return;
  const hit = await findTrackerIssue(String(key).toUpperCase(), provider);
  if (!hit) return;
  const { client, issue } = hit;
  if (event === "pr") { if (url) await trackers.run(() => client.comment(issue, `PR: ${url}`)); return; } // url 없으면 아무것도 안 함(완료로 새지 않게, 리뷰)
  const want = event === "start" ? "started" : "done";
  // 이미 그 단계거나 더 나간 이슈는 안 건드림(완료된 걸 진행 중으로 되돌리지 않게)
  if (["completed", "canceled", "done"].includes(issue.stateType) || (want === "started" && ["started", "indeterminate"].includes(issue.stateType))) return;
  const st = await trackers.run(() => client.states(issue));
  const to = st.ok ? trackers.pickState(st.data, want) : null;
  if (to) await trackers.run(() => client.setState(issue, to.id));
}
// Crew 트리거 "나에게 배정된 새 이슈"(#1172) — 그 트리거가 어느 레포에든 있으면 1분마다 목록을 파일로(Next 서버가 읽음)
async function snapshotAssigned() {
  const nunopi = join(require("node:os").homedir(), ".nunopi");
  let want = new Set();
  try {
    for (const d of require("node:fs").readdirSync(join(nunopi, "crew"))) {
      try { const list = JSON.parse(readFileSync(join(nunopi, "crew", d, "triggers.json"), "utf8")); for (const t of list) if (t?.kind === "tracker-assigned" && t.enabled !== false) want.add(t.provider); } catch { /* 트리거 없는 레포 */ }
    }
  } catch { /* Crew 폴더 없음 */ }
  // #1408 봇 자동화 이벤트(Linear·Jira 나에게 배정)도 같은 목록을 읽음
  const botsDir = process.env.MUSTARD_BOTS_DIR || join(nunopi, "bots");
  try {
    for (const d of require("node:fs").readdirSync(botsDir)) {
      if (d.startsWith(".")) continue; // 휴지통(.deleted-*) 봇은 안 봄(리뷰)
      try { const j = JSON.parse(readFileSync(join(botsDir, d, "automations.json"), "utf8")); for (const a of j.items || []) if (a?.enabled && a.when?.kind === "event" && (a.when.source === "linear" || a.when.source === "jira")) want.add(a.when.source); } catch { /* 자동화 없는 봇 */ }
    }
  } catch { /* 봇 폴더 없음 */ }
  if (!want.size) return;
  for (const p of want) {
    const c = trackerClient(p);
    if (!c) continue;
    const r = await trackers.run(() => c.list({}));
    if (r.ok) { try { writeFileSync(join(nunopi, `tracker-assigned-${p}.json`), JSON.stringify({ at: Date.now(), issues: r.data.map((i) => ({ key: i.key, title: i.title, url: i.url, body: String(i.body || "").slice(0, 6000) })) })); } catch { /* 다음 분에 */ } }
  }
}
// Crew(Next 서버)가 남긴 요청 파일 — 2초마다 보고, 읽은 만큼 지우고 처리
const syncReqFile = () => join(require("node:os").homedir(), ".nunopi", "tracker-sync.jsonl");
let syncBusy = false;
async function drainTrackerSync() {
  if (syncBusy) return;
  syncBusy = true;
  try {
    const f = syncReqFile(), tmp = `${f}.${process.pid}`;
    try { require("node:fs").renameSync(f, tmp); } catch { return; } // 없으면 할 일 없음(옮겨 놓고 읽어 새 줄과 안 섞이게)
    const lines = readFileSync(tmp, "utf8").split("\n").filter(Boolean);
    rmSync(tmp, { force: true });
    for (const l of lines.slice(-50)) { try { const j = JSON.parse(l); if (["start", "pr", "done"].includes(j.event)) await trackerSync(j.event, j); } catch { /* 깨진 줄 무시 */ } }
  } finally { syncBusy = false; }
}

ipcMain.handle("github:auth", (_e, { cwd }) => githubBridge.authDiagnose({ gh: ghExe(), cwd, env: ghEnv(), probe: ["api", "rate_limit"] })); // #1151 로그인 필요면 API로 한 번 더(오프라인 구분)
// 이슈 목록·상세(#813) — gh issue list/view --json. state=open|closed|all(기본 open).
ipcMain.handle("github:issue-list", (_e, { cwd, state, limit }) => {
  const st = state === "closed" ? "closed" : state === "all" ? "all" : "open";
  const lim = Math.min(Math.max(Number(limit) || 50, 1), 1000); // 1..1000 클램프(더 보기 페이지네이션)
  return githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["issue", "list", "--json", "number,title,state,labels,author,createdAt,updatedAt", "--state", st, "--limit", String(lim)] });
});
ipcMain.handle("github:issue-view", (_e, { cwd, number }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid issue number" }; // 숫자만(플래그 오인 방지)
  return githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["issue", "view", String(n), "--json", "number,title,state,labels,author,assignees,milestone,body,comments,createdAt,url,reactionGroups"] });
});
// 이슈 생성(#945) — 성공 시 stdout=생성된 이슈 URL. labels=쉼표 구분 → 각 --label.
ipcMain.handle("github:issue-create", (_e, { cwd, title, body, labels, assignees, milestone }) => {
  if (!title || typeof title !== "string" || !title.trim()) return { ok: false, kind: "error", detail: "title required" };
  const args = ["issue", "create", "--title", title.trim(), "--body", typeof body === "string" ? body : ""];
  // labels: 배열(#1131 사이드바 고르기) 또는 옛 쉼표 문자열
  const ls = Array.isArray(labels) ? labels : typeof labels === "string" ? labels.split(",").map((x) => x.trim()).filter(Boolean) : [];
  args.push(...metaCreateArgs({ labels: ls, assignees, milestone }));
  return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args });
});
// PR 목록·상세(#814) — gh pr list/view --json. statusCheckRollup=CI 체크(서브3 재사용).
// #1141 who = 누구 것: review = 나에게 리뷰 요청, assigned = 내 담당, mine = 내가 만듦. 그 밖 = 전체.
const PR_WHO = { review: ["--search", "review-requested:@me"], assigned: ["--assignee", "@me"], mine: ["--author", "@me"] };
ipcMain.handle("github:pr-list", (_e, { cwd, state, limit, who, head }) => {
  const st = state === "closed" ? "closed" : state === "all" ? "all" : "open";
  const lim = Math.min(Math.max(Number(limit) || 50, 1), 1000);
  const w = typeof who === "string" && Object.hasOwn(PR_WHO, who) ? [...PR_WHO[who]] : [];
  if (typeof head === "string" && head && !head.startsWith("-")) w.push("--head", head); // #1343 그 브랜치의 PR만
  return githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["pr", "list", "--json", "number,title,state,isDraft,author,createdAt,updatedAt,statusCheckRollup,headRefName,headRefOid", "--state", st, "--limit", String(lim), ...w] });
});
// #1143 PR 브랜치 체크아웃 — gh pr checkout N(셸 없음). 작업 중 변경이 있으면 git이 막음(자동 stash 안 함, #1025와 같은 원칙) → 오류 글 그대로.
ipcMain.handle("github:pr-checkout", async (_e, { cwd, number }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid pr number" };
  const head = async () => String((await execFileP("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd, encoding: "utf8", timeout: 5000 }).catch(() => ({ stdout: "" }))).stdout).trim();
  const prev = await head(); // 돌아갈 곳 — 'git checkout -'(직전 위치)은 그사이 다른 곳으로 옮기면 엉뚱해짐(리뷰)
  // GH_PROMPT_DISABLED — 포크 원격 등에서 gh가 묻느라 60초 매달리지 않게(리뷰)
  const r = await githubBridge.ghRun({ gh: ghExe(), cwd, env: { ...(ghEnv() ?? process.env), GH_PROMPT_DISABLED: "1" }, args: ["pr", "checkout", String(n)], timeout: 60000 });
  if (!r.ok) return r;
  return { ok: true, data: { branch: await head(), prev: prev && prev !== "HEAD" ? prev : undefined } };
});
ipcMain.handle("github:pr-view", async (_e, { cwd, number }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid pr number" };
  // #1131 reviews(판정 기록) + 내 로그인(내 PR이면 승인·변경 요청 숨김) — 로그인은 실패해도 상세는 보임
  const [r, me] = await Promise.all([
    githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["pr", "view", String(n), "--json", "number,title,state,isDraft,author,createdAt,assignees,body,comments,statusCheckRollup,mergeStateStatus,url,reactionGroups,reviews,reviewRequests,labels,milestone,headRefOid,headRefName,isCrossRepository"] }), // #1170 headRefName·isCrossRepository = PR을 작업공간(worktree)으로 받을 때
    viewerLogin(cwd).catch(() => null),
  ]);
  return r.ok && r.data ? { ok: true, data: { ...r.data, viewerLogin: me } } : r;
});
// 이슈·PR 사이드바 항목(#1131, GitHub처럼) — 리뷰어·담당자·라벨·마일스톤. 후보 조회 + 추가·제거(gh issue|pr edit, no-shell).
// 값은 "--add-x=값" 한 인자로(값이 "-"로 시작해도 플래그로 안 읽힘). 사람 = login 형식, 라벨·마일스톤 = 한 줄 100자 이하.
const META_FIELDS = new Set(["reviewer", "assignee", "label", "milestone"]);
const GH_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
// 라벨은 쉼표 금지 — gh가 "--add-label=a,b"를 두 라벨로 쪼갬(리뷰). 값은 앞뒤 공백 자른 뒤 검사·전달.
const metaValueOk = (field, v) => typeof v === "string" && (field === "reviewer" || field === "assignee" ? GH_LOGIN.test(v) : v.length > 0 && v.length <= 100 && !/[\u0000-\u001f]/.test(v) && !(field === "label" && v.includes(",")));
const metaClean = (field, xs) => (Array.isArray(xs) ? xs : []).map((v) => (typeof v === "string" ? v.trim() : v)).filter((v) => metaValueOk(field, v));
ipcMain.handle("github:meta-candidates", async (_e, { cwd, field }) => {
  if (!META_FIELDS.has(field)) return { ok: false, kind: "error", detail: "invalid field" };
  if (field === "label") {
    const r = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["label", "list", "--json", "name,color", "--limit", "300"] });
    return r.ok ? { ok: true, data: (Array.isArray(r.data) ? r.data : []).filter((l) => metaValueOk("label", l?.name)).map((l) => ({ value: l.name, color: l.color })) } : r;
  }
  const path = field === "milestone" ? "repos/{owner}/{repo}/milestones?state=open&per_page=100" : "repos/{owner}/{repo}/assignees?per_page=100";
  const r = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "--paginate", "--slurp", path] });
  if (!r.ok) return r;
  const all = Array.isArray(r.data) ? r.data.flat() : [];
  const me = field === "reviewer" ? await viewerLogin(cwd).catch(() => null) : null; // 리뷰어 후보에서 나는 뺌(GitHub가 자기 리뷰 요청을 막음, 작성 폼에도 적용)
  return { ok: true, data: all.map((x) => ({ value: field === "milestone" ? x?.title : x?.login })).filter((x) => typeof x.value === "string" && x.value !== me) };
});
ipcMain.handle("github:edit-meta", (_e, { cwd, kind, number, field, add, remove }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid number" };
  if (!META_FIELDS.has(field) || (field === "reviewer" && kind !== "pr")) return { ok: false, kind: "error", detail: "invalid field" };
  const a = metaClean(field, add), d = metaClean(field, remove);
  if (!a.length && !d.length) return { ok: false, kind: "error", detail: "nothing to change" };
  const args = [kind === "pr" ? "pr" : "issue", "edit", String(n)];
  if (field === "milestone") args.push(...(a.length ? [`--milestone=${a[0]}`] : ["--remove-milestone"])); // 하나만(바꾸면 교체)
  else args.push(...a.map((v) => `--add-${field}=${v}`), ...d.map((v) => `--remove-${field}=${v}`));
  return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args });
});
// 생성 폼에서 고른 사이드바 항목 → gh issue|pr create 인자(같은 검사)
function metaCreateArgs({ reviewers, assignees, labels, milestone }) {
  const out = [];
  for (const v of metaClean("reviewer", reviewers)) out.push(`--reviewer=${v}`);
  for (const v of metaClean("assignee", assignees)) out.push(`--assignee=${v}`);
  for (const v of metaClean("label", labels)) out.push(`--label=${v}`);
  for (const v of metaClean("milestone", [milestone]).slice(0, 1)) out.push(`--milestone=${v}`);
  return out;
}
// PR 리뷰 판정 제출(#1131) — gh pr review(no-shell). 변경 요청·코멘트는 본문 필수(GitHub 규칙).
const REVIEW_EVENTS = { approve: "--approve", "request-changes": "--request-changes", comment: "--comment" };
ipcMain.handle("github:pr-review-event", (_e, { cwd, number, event, body }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid pr number" };
  const flag = typeof event === "string" && Object.hasOwn(REVIEW_EVENTS, event) ? REVIEW_EVENTS[event] : null; // 내장 속성(constructor 등) 걸러냄(리뷰)
  if (!flag) return { ok: false, kind: "error", detail: "invalid event" };
  const text = typeof body === "string" ? body.trim() : "";
  if (event !== "approve" && !text) return { ok: false, kind: "error", detail: "empty body" };
  return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["pr", "review", String(n), flag, ...(text ? ["--body", text] : [])] });
});
// 현재 브랜치 CI(#812) — gh pr view(번호 없이 = 현재 브랜치 PR)로 statusCheckRollup. PR 없으면 {noPr:true}.
ipcMain.handle("github:checks", async (_e, { cwd }) => {
  const r = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["pr", "view", "--json", "number,title,state,statusCheckRollup,url,headRefName"] });
  if (!r.ok && /no pull requests found|no default remote|not found/i.test(r.detail || "")) return { ok: true, data: { noPr: true } };
  return r;
});
// 체크 주석(#812) — gh api로 check-run annotations(경고/에러). id는 detailsUrl서 파싱한 job id.
ipcMain.handle("github:check-annotations", (_e, { cwd, checkRunId }) => {
  const id = Number(checkRunId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, kind: "error", detail: "invalid check id" };
  return githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", `repos/{owner}/{repo}/check-runs/${id}/annotations`] });
});
// 작업(job) 스텝 흐름(#812) — Actions job의 steps(Set up job…Complete job). job id=detailsUrl의 job id.
ipcMain.handle("github:job-steps", (_e, { cwd, jobId }) => {
  const id = Number(jobId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, kind: "error", detail: "invalid job id" };
  return githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", `repos/{owner}/{repo}/actions/jobs/${id}`, "--jq", "{steps: .steps}"] });
});
// 이슈·PR 코멘트 작성(#820, 첫 write) — gh issue/pr comment. number 정수·body 비어있지 않음 검증.
ipcMain.handle("github:add-comment", (_e, { cwd, kind, number, body }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid number" };
  if (typeof body !== "string" || !body.trim()) return { ok: false, kind: "error", detail: "empty body" };
  const sub = kind === "pr" ? "pr" : "issue";
  return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: [sub, "comment", String(n), "--body", body] }); // no-shell, body는 인자(개행·특수문자 안전)
});
// 코멘트 수정/삭제(#820) — issue·PR 대화 코멘트는 공통 issues/comments 엔드포인트. commentId=url의 issuecomment id.
// kind "review"(#1127) = PR 줄 리뷰 댓글(pulls/comments), 그 외 = 대화 댓글(issues/comments).
const commentPath = (kind, id) => `repos/{owner}/{repo}/${kind === "review" ? "pulls" : "issues"}/comments/${id}`;
ipcMain.handle("github:edit-comment", (_e, { cwd, commentId, body, kind }) => {
  const id = Number(commentId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, kind: "error", detail: "invalid comment id" };
  if (typeof body !== "string" || !body.trim()) return { ok: false, kind: "error", detail: "empty body" };
  return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "-X", "PATCH", commentPath(kind, id), "-f", `body=${body}`] });
});
ipcMain.handle("github:delete-comment", (_e, { cwd, commentId, kind }) => {
  const id = Number(commentId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, kind: "error", detail: "invalid comment id" };
  return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "-X", "DELETE", commentPath(kind, id)] });
});
// 코멘트 리액션 토글(#820) — 이미 내가 단 리액션이면 삭제, 아니면 추가. content=REST명(+1,-1,laugh…).
const REACTION_CONTENT = new Set(["+1", "-1", "laugh", "hooray", "confused", "heart", "rocket", "eyes"]);
// 캐시 안 함 — gh 계정 전환 시 옛 로그인으로 남의 리액션을 지우는 사고 방지(리뷰 🔴). 토글마다 조회(클릭 액션, 지연 무해).
async function viewerLogin(cwd) {
  const r = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "user", "--jq", "{login: .login}"] });
  return r.ok ? (r.data?.login || null) : null;
}
// kind "review"(#1129) = 줄 리뷰 댓글 리액션(pulls/comments/{id}/reactions)
ipcMain.handle("github:react", async (_e, { cwd, commentId, content, kind }) => {
  const id = Number(commentId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, kind: "error", detail: "invalid comment id" };
  if (!REACTION_CONTENT.has(content)) return { ok: false, kind: "error", detail: "invalid reaction" };
  const base = `${commentPath(kind, id)}/reactions`;
  const login = await viewerLogin(cwd);
  // 그 반응만 걸러 전 페이지(반응 30개 넘어도 내 것 찾게, #1129 리뷰)
  const list = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "--paginate", "--slurp", `${base}?content=${encodeURIComponent(content)}&per_page=100`] });
  if (!login || !list.ok || !Array.isArray(list.data)) return list.ok ? { ok: false, kind: "error", detail: "no viewer" } : list; // 내 것인지 모르면 추가로 넘어가지 않음(#1129 리뷰)
  const mine = list.data.flat().find((r) => r.content === content && r.user?.login === login);
  if (mine) return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "-X", "DELETE", `${base}/${mine.id}`] });
  return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "-X", "POST", base, "-f", `content=${content}`] });
});
// 이슈·PR 본문 리액션 토글(#822) — issues/{n}/reactions(PR도 공통). 코멘트 토글과 동일 로직.
ipcMain.handle("github:body-react", async (_e, { cwd, number, content }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid number" };
  if (!REACTION_CONTENT.has(content)) return { ok: false, kind: "error", detail: "invalid reaction" };
  const login = await viewerLogin(cwd);
  const list = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "--paginate", "--slurp", `repos/{owner}/{repo}/issues/${n}/reactions?content=${encodeURIComponent(content)}&per_page=100`] });
  if (!login || !list.ok || !Array.isArray(list.data)) return list.ok ? { ok: false, kind: "error", detail: "no viewer" } : list; // 내 것인지 모르면 추가로 넘어가지 않음(#1129 리뷰)
  const mine = list.data.flat().find((r) => r.content === content && r.user?.login === login);
  if (mine) return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "-X", "DELETE", `repos/{owner}/{repo}/issues/${n}/reactions/${mine.id}`] });
  return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "-X", "POST", `repos/{owner}/{repo}/issues/${n}/reactions`, "-f", `content=${content}`] });
});
// 이슈·PR 제목·본문 편집(#822) — gh issue/pr edit <n> --title/--body. 준 것만 반영.
ipcMain.handle("github:edit-item", (_e, { cwd, kind, number, title, body }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid number" };
  const sub = kind === "pr" ? "pr" : "issue";
  const args = [sub, "edit", String(n)];
  if (typeof title === "string" && title.trim()) args.push("--title", title);
  if (typeof body === "string" && body.trim()) args.push("--body", body);
  if (args.length === 3) return Promise.resolve({ ok: false, kind: "error", detail: "nothing to edit" });
  return githubBridge.ghRun({ gh: ghExe(), cwd, args });
});
// 이슈·PR 상태 전환(#822) — close/reopen, PR draft↔ready. 화이트리스트로 안전.
ipcMain.handle("github:set-state", (_e, { cwd, kind, number, action }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid number" };
  const sub = kind === "pr" ? "pr" : "issue";
  if (action === "close") return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: [sub, "close", String(n)] });
  if (action === "reopen") return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: [sub, "reopen", String(n)] });
  if (sub === "pr" && action === "ready") return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["pr", "ready", String(n)] });
  if (sub === "pr" && action === "draft") return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["pr", "ready", String(n), "--undo"] });
  return Promise.resolve({ ok: false, kind: "error", detail: "invalid action" });
});
// PR 머지(#822 추가) — method별 플래그 + 병합 후 브랜치 삭제. 되돌릴 수 없음(렌더러서 확인).
ipcMain.handle("github:merge", async (_e, { cwd, number, method }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid number" };
  const flag = { merge: "--merge", squash: "--squash", rebase: "--rebase" }[method] || "--merge";
  // #1172 머지 → 트래커 "완료"(설정 켜진 때만) — 브랜치가 지워지기 전에 이름·제목을 받아 둠
  const info = loadSyncCfg().done ? await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["pr", "view", String(n), "--json", "headRefName,title"] }).catch(() => null) : null;
  const r = await githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["pr", "merge", String(n), flag, "--delete-branch"] });
  const key = info?.ok ? trackerKeyIn(info.data?.headRefName) || trackerKeyIn(info.data?.title) : null;
  if (r?.ok && key) void trackerSync("done", { key }).catch(() => {});
  return r;
});
// PR 리뷰 1(#1123) — 변경 파일(봤음 상태 포함)·파일별 diff·봤음 표시. GraphQL은 gh api가 {owner}/{repo}를 현재 레포로 치환.
const prDiffCache = new Map(); // `${cwd}#${n}` → { at, files }
const prDiffGen = new Map(); // `${cwd}#${n}` → 세대 — 목록 새로고침 중 늦게 끝난 옛 diff가 다시 들어오지 않게(재리뷰)
const PR_FILES_Q = "query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){id headRefOid files(first:100,after:$after){nodes{path additions deletions changeType viewerViewedState}pageInfo{hasNextPage endCursor}}}}}";
ipcMain.handle("github:pr-files", async (_e, { cwd, number }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid pr number" };
  prDiffCache.delete(`${cwd}#${n}`); prDiffGen.set(`${cwd}#${n}`, (prDiffGen.get(`${cwd}#${n}`) ?? 0) + 1);
  // 목록을 새로 불러오면 diff도 새로(push 직후 옛 diff 방지, 리뷰). 세대 표는 상한 없음(#1149) — 받는 중 지워지면 0으로 돌아가 옛 diff가 캐시됨.
  // 한계: PR당 숫자 하나(앱 켜 둔 동안 본 PR 수만큼), 수천 개여도 작음 — 문제 되면 받는 중인 키는 빼고 오래된 것부터 지우기.
  const files = []; let prId = null; let head = null; let after = null; let truncated = false;
  for (let page = 0; page < 30; page++) { // 최대 3,000개
    const args = ["api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-F", `number=${n}`, "-f", `query=${PR_FILES_Q}`];
    if (after) args.push("-f", `after=${after}`);
    const r = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args });
    if (!r.ok) return r;
    const pr = r.data?.data?.repository?.pullRequest;
    if (!pr) return { ok: false, kind: "error", detail: "pull request not found" };
    prId = pr.id; head = pr.headRefOid ?? head; // #1127 리뷰 시점 head — 줄 댓글을 그 커밋 기준으로
    for (const f of pr.files?.nodes ?? []) files.push({ path: f.path, additions: f.additions, deletions: f.deletions, changeType: f.changeType, viewed: f.viewerViewedState === "VIEWED" });
    if (!pr.files?.pageInfo?.hasNextPage) break;
    after = pr.files.pageInfo.endCursor;
    if (page === 29) truncated = true; // 상한 도달 — 화면에 안내(리뷰)
  }
  // #1149 이름 바뀐 파일의 옛 경로 — GraphQL 변경 파일엔 없음 → 바뀐 게 있을 때만 REST(previous_filename)로 보충. 옛 경로로 달린 줄 댓글도 세게. 못 받아도 목록은 그대로.
  if (files.some((f) => f.changeType === "RENAMED")) {
    const rest = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "--paginate", "--slurp", `repos/{owner}/{repo}/pulls/${n}/files?per_page=100`] });
    const prev = new Map((rest.ok && Array.isArray(rest.data) ? rest.data.flat() : []).filter((x) => x && typeof x.previous_filename === "string").map((x) => [x.filename, x.previous_filename]));
    for (const f of files) if (prev.has(f.path)) f.previousPath = prev.get(f.path);
  }
  return { ok: true, data: { prId, head, files, truncated } };
});
// 파일별 diff — gh pr diff는 PR 전체라, 같은 PR을 연달아 열 때 다시 받지 않게 짧게 캐시(30s).
ipcMain.handle("github:pr-file-diff", async (_e, { cwd, number, path }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid pr number" };
  if (typeof path !== "string" || !path) return { ok: false, kind: "error", detail: "path required" };
  const key = `${cwd}#${n}`;
  let hit = prDiffCache.get(key);
  if (!hit || Date.now() - hit.at > 30_000) {
    const gen = prDiffGen.get(key) ?? 0;
    // #1149 이 diff의 커밋 — base·head를 먼저 읽고 그 head의 diff를 compare(세 점 = PR diff와 같은 merge-base 비교)로 받아 못 박음.
    // (gh pr diff는 그때 최신이라 pr view와 반영 시점이 어긋나면 짝이 틀릴 수 있음.) compare 실패(큰 PR 등)면 #1145 방식: gh pr diff + 받기 전·후 head 같을 때만.
    const refsOf = async () => { const v = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["pr", "view", String(n), "--json", "baseRefOid,headRefOid,changedFiles"] }); const ok = (h) => typeof h === "string" && /^[0-9a-f]{40}$/.test(h); return v.ok && ok(v.data?.baseRefOid) && ok(v.data?.headRefOid) ? { base: v.data.baseRefOid, head: v.data.headRefOid, count: v.data.changedFiles } : null; };
    const h1 = await refsOf();
    const c = h1 ? await githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "-H", "Accept: application/vnd.github.diff", `repos/{owner}/{repo}/compare/${h1.base}...${h1.head}`], timeout: 30000 }) : null;
    const cf = c?.ok && c.stdout?.startsWith("diff --git ") ? githubBridge.splitDiffByFile(c.stdout) : null;
    if (cf && Object.keys(cf).length === h1.count) hit = { at: Date.now(), files: cf, head: h1.head }; // 파일 수가 PR과 같을 때만(큰 PR은 오류 없이 잘려 올 수 있음, 리뷰)
    else {
      const r = await githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["pr", "diff", String(n), "--color", "never"], timeout: 30000 });
      if (!r.ok) return r;
      const h2 = h1 ? await refsOf() : null;
      hit = { at: Date.now(), files: githubBridge.splitDiffByFile(r.stdout), ...(h1 && h2 && h1.head === h2.head ? { head: h1.head } : {}) };
    }
    if ((prDiffGen.get(key) ?? 0) === gen) prDiffCache.set(key, hit); // 받는 사이 새로고침됐으면 저장 안 함(이번 응답만 사용)
    if (prDiffCache.size > 20) prDiffCache.delete(prDiffCache.keys().next().value);
  }
  // PR엔 있는데 gh pr diff 결과에 없음(아주 큰 PR 등) → "변경 없음"이 아니라 missing으로(리뷰).
  if (!Object.hasOwn(hit.files, path)) return { ok: true, data: { diff: "", missing: true } };
  return { ok: true, data: { diff: hit.files[path], ...(hit.head ? { head: hit.head } : {}) } };
});
// 봤음 표시 — GitHub에 저장(웹·다른 기기와 같은 상태).
// PR 파일 전체 diff(#1133) — merge base와 head의 원문을 받아 로컬 git diff -U100000(기존 diff 탭과 같은 모양).
// 줄 번호는 head 기준이라 지적·줄 댓글 위치 그대로. 바이너리·1MB 넘음·실패면 { fallback: true } → 화면은 기존 바뀐 구간 diff.
const FULL_MAX = 1_000_000, FULL_LINES = 20_000;
const prCompareCache = new Map(); // `${cwd}#${n}` → { head, at, mb, files: Map(path → { status, prev }) } — head 바뀌면 새로
async function prCompare(cwd, n) {
  const key = `${cwd}#${n}`;
  const v = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["pr", "view", String(n), "--json", "baseRefOid,headRefOid"] });
  if (!v.ok) return null;
  const { baseRefOid: base, headRefOid: head } = v.data || {};
  if (!/^[0-9a-f]{40}$/.test(base || "") || !/^[0-9a-f]{40}$/.test(head || "")) return null;
  const hit = prCompareCache.get(key);
  if (hit && hit.head === head && hit.base === base) return hit;
  const c = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", `repos/{owner}/{repo}/compare/${base}...${head}`] });
  const mb = c.ok ? c.data?.merge_base_commit?.sha : null;
  if (!/^[0-9a-f]{40}$/.test(mb || "")) return null;
  const files = new Map((c.data.files || []).map((f) => [f.filename, { status: f.status, prev: f.previous_filename }]));
  const out = { base, head, mb, files };
  prCompareCache.set(key, out);
  if (prCompareCache.size > 20) prCompareCache.delete(prCompareCache.keys().next().value);
  return out;
}
async function ghRaw(cwd, path, ref) {
  const enc = path.split("/").map(encodeURIComponent).join("/");
  const r = await githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "-H", "Accept: application/vnd.github.raw", `repos/{owner}/{repo}/contents/${enc}?ref=${ref}`] });
  return r.ok ? r.stdout ?? "" : null;
}
ipcMain.handle("github:pr-file-full-diff", async (_e, { cwd, number, path }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0 || typeof path !== "string" || !path || path.startsWith("/") || path.split("/").includes("..")) return { ok: false, kind: "error", detail: "invalid input" };
  const fallback = { ok: true, data: { fallback: true } };
  try {
    const cmp = await prCompare(cwd, n);
    const f = cmp?.files.get(path);
    if (!cmp || !f) return fallback; // compare 목록(300개 상한) 밖이거나 실패
    const oldText = f.status === "added" ? "" : await ghRaw(cwd, f.prev || path, cmp.mb);
    const newText = f.status === "removed" ? "" : await ghRaw(cwd, path, cmp.head);
    if (oldText == null || newText == null) return fallback;
    if (oldText.length > FULL_MAX || newText.length > FULL_MAX || oldText.includes("\0") || newText.includes("\0")) return fallback; // 큰 파일·바이너리
    // UTF-8 아닌 글(Shift_JIS 등)은 깨진 글자(U+FFFD)로 보임 → 구간 diff로. 줄이 너무 많으면 화면 하이라이트가 버거움(리뷰)
    if (oldText.includes("\uFFFD") || newText.includes("\uFFFD") || Math.max(oldText.split("\n").length, newText.split("\n").length) > FULL_LINES) return fallback;
    const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "mustard-prdiff-"));
    try {
      const a = require("node:path").join(dir, "a"), b = require("node:path").join(dir, "b");
      writeFileSync(a, oldText, { mode: 0o600, flag: "wx" }); writeFileSync(b, newText, { mode: 0o600, flag: "wx" });
      let diff = "";
      try { diff = (await execFileP("git", ["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "-U100000", "--", a, b], { encoding: "utf8", timeout: 15000, maxBuffer: 20_000_000 })).stdout; }
      catch (e) { if (e && e.code === 1) diff = e.stdout || ""; else return fallback; } // --no-index는 차이 있으면 exit 1
      const at = diff.indexOf("\n@@");
      if (at < 0) return fallback; // 차이 없음 등
      // 머리말의 임시 경로(a/var/…/a) → 실제 경로. 내용 줄은 그대로
      return { ok: true, data: { head: cmp.head, diff: `diff --git a/${f.prev || path} b/${path}\n--- a/${f.prev || path}\n+++ b/${path}${diff.slice(at)}` } }; // #1145 head = 이 diff의 커밋(줄 댓글 commit_id)
    } finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
  } catch { return fallback; }
});
ipcMain.handle("github:pr-file-viewed", (_e, { cwd, prId, path, viewed }) => {
  if (typeof prId !== "string" || !prId || typeof path !== "string" || !path) return { ok: false, kind: "error", detail: "invalid args" };
  const m = viewed ? "markFileAsViewed" : "unmarkFileAsViewed";
  const q = `mutation($id:ID!,$path:String!){${m}(input:{pullRequestId:$id,path:$path}){clientMutationId}}`;
  return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "graphql", "-f", `id=${prId}`, "-f", `path=${path}`, "-f", `query=${q}`] });
});
// PR 생성(#944) — 성공 시 stdout=생성된 PR URL. base/head 빈값이면 플래그 생략(gh 기본: 현재 브랜치/origin default).
// PR 줄 리뷰 댓글(#1127) — 에이전트 지적을 채택하면 그 파일·줄(head 커밋 기준 새 파일 줄, RIGHT)에 리뷰 댓글로.
// -f(raw)라 본문·경로의 "@"가 파일 읽기로 안 바뀜. no-shell 인자.
// #1145 사람이 직접 — side(RIGHT=새 줄·LEFT=지운 줄), 여러 줄이면 startLine(+startSide). 없으면 예전처럼 RIGHT 한 줄.
const SIDES = new Set(["LEFT", "RIGHT"]);
ipcMain.handle("github:pr-line-comment", async (_e, { cwd, number, path, line, body, commitId, side, startLine, startSide }) => {
  const n = Number(number), ln = Number(line);
  if (!Number.isInteger(n) || n <= 0 || !Number.isInteger(ln) || ln <= 0) return { ok: false, kind: "error", detail: "invalid pr/line" };
  const sd = SIDES.has(side) ? side : "RIGHT";
  const sl = startLine == null ? null : Number(startLine), ss = SIDES.has(startSide) ? startSide : sd;
  if (sl != null && (!Number.isInteger(sl) || sl <= 0 || (ss === sd && sl >= ln))) return { ok: false, kind: "error", detail: "invalid start line" };
  if (typeof path !== "string" || !path || typeof body !== "string" || !body.trim()) return { ok: false, kind: "error", detail: "empty path/body" };
  // 줄 번호는 리뷰 때 diff 기준 → 그때 head 커밋(commitId)에 담(그 뒤 push돼도 같은 코드 줄, GitHub가 지난 코드로 표시). 없으면(옛 저장분) 지금 head.
  let sha = typeof commitId === "string" && /^[0-9a-f]{40}$/.test(commitId) ? commitId : null;
  if (!sha) {
    const head = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["pr", "view", String(n), "--json", "headRefOid"] });
    if (!head.ok) return head;
    sha = head.data?.headRefOid;
  }
  if (typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)) return { ok: false, kind: "error", detail: "no head commit" };
  const r = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "-X", "POST", `repos/{owner}/{repo}/pulls/${n}/comments`, "-f", `body=${body}`, "-f", `commit_id=${sha}`, "-f", `path=${path}`, "-F", `line=${ln}`, "-f", `side=${sd}`, ...(sl != null ? ["-F", `start_line=${sl}`, "-f", `start_side=${ss}`] : [])] });
  if (!r.ok) return r;
  return { ok: true, data: { id: r.data?.id, url: r.data?.html_url } };
});
const PR_THREADS_Q = "query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100,after:$after){nodes{id isResolved comments(first:1){nodes{databaseId}}}pageInfo{hasNextPage endCursor}}}}}";
// 줄 리뷰 댓글에 답글(#1129) — 그 스레드 맨 위 댓글 id로.
ipcMain.handle("github:pr-review-reply", (_e, { cwd, number, commentId, body }) => {
  const n = Number(number), id = Number(commentId);
  if (!Number.isInteger(n) || n <= 0 || !Number.isInteger(id) || id <= 0) return { ok: false, kind: "error", detail: "invalid pr/comment" };
  if (typeof body !== "string" || !body.trim()) return { ok: false, kind: "error", detail: "empty body" };
  return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "-X", "POST", `repos/{owner}/{repo}/pulls/${n}/comments/${id}/replies`, "-f", `body=${body}`] });
});
// 스레드 해결/되돌리기(#1129) — GraphQL resolveReviewThread / unresolveReviewThread.
ipcMain.handle("github:pr-thread-resolve", (_e, { cwd, threadId, resolve }) => {
  if (typeof threadId !== "string" || !/^[A-Za-z0-9_=-]{1,200}$/.test(threadId)) return { ok: false, kind: "error", detail: "invalid thread" };
  const m = resolve ? "resolveReviewThread" : "unresolveReviewThread";
  return githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "graphql", "-f", `query=mutation($id:ID!){${m}(input:{threadId:$id}){thread{id isResolved}}}`, "-f", `id=${threadId}`] });
});
// PR 리뷰 한 번에(#1127, 유저 요청) — 여러 지적을 GitHub 리뷰 1건(COMMENT)의 줄 댓글들로. JSON 본문은 임시 파일(--input, 0600)로 넘기고 바로 지움.
// #1145 보류 리뷰 — event(APPROVE·REQUEST_CHANGES·COMMENT, 기본 COMMENT)·리뷰 본문 body·줄별 side/startLine/startSide. 줄 댓글 없이 판정만도 됨.
const REVIEW_EVENT = new Set(["APPROVE", "REQUEST_CHANGES", "COMMENT"]);
ipcMain.handle("github:pr-review-submit", async (_e, { cwd, number, commitId, comments, event, body }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid pr number" };
  if (typeof commitId !== "string" || !/^[0-9a-f]{40}$/.test(commitId)) return { ok: false, kind: "error", detail: "no head commit" };
  const ev = REVIEW_EVENT.has(event) ? event : "COMMENT";
  const text = typeof body === "string" ? body.trim() : "";
  // 하나라도 잘못되면 전체 거절(일부만 빠진 채 '다 올림'으로 보이지 않게, 리뷰)
  const list = Array.isArray(comments) ? comments : [];
  const okC = (c) => c && typeof c.path === "string" && c.path && Number.isInteger(c.line) && c.line > 0 && typeof c.body === "string" && c.body.trim()
    && (c.side == null || SIDES.has(c.side)) && (c.startSide == null || SIDES.has(c.startSide)) && (c.startLine == null || (Number.isInteger(c.startLine) && c.startLine > 0 && ((c.startSide ?? c.side ?? "RIGHT") !== (c.side ?? "RIGHT") || c.startLine < c.line)));
  if (list.length > 100 || !list.every(okC)) return { ok: false, kind: "error", detail: "invalid comments" };
  if (!list.length && ev === "COMMENT" && !text) return { ok: false, kind: "error", detail: "empty review" }; // 줄 댓글도 본문도 없는 코멘트 리뷰
  if (ev === "REQUEST_CHANGES" && !text && !list.length) return { ok: false, kind: "error", detail: "request changes needs a comment" };
  // 나만 쓰는 새 임시 폴더(mkdtemp, 이름 예측·충돌 없음) 안에 쓰고 폴더째 지움
  const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "mustard-review-"));
  const file = require("node:path").join(dir, "review.json");
  try {
    writeFileSync(file, JSON.stringify({ commit_id: commitId, event: ev, ...(text ? { body: text } : {}), comments: list.map((c) => ({ path: c.path, line: c.line, side: c.side ?? "RIGHT", body: c.body, ...(c.startLine ? { start_line: c.startLine, start_side: c.startSide ?? c.side ?? "RIGHT" } : {}) })) }), { mode: 0o600, flag: "wx" });
    const r = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "-X", "POST", `repos/{owner}/{repo}/pulls/${n}/reviews`, "--input", file] });
    if (!r.ok) return r;
    return { ok: true, data: { id: r.data?.id, url: r.data?.html_url } };
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
});
// PR 줄 리뷰 댓글 목록(#1127) — 대화 탭에 파일:줄과 함께. 코드가 바뀌어 위치가 사라진 댓글(line null)은 outdated.
ipcMain.handle("github:pr-line-comments", async (_e, { cwd, number }) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, kind: "error", detail: "invalid pr number" };
  const r = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args: ["api", "--paginate", "--slurp", `repos/{owner}/{repo}/pulls/${n}/comments`] });
  if (!r.ok) return r;
  const all = Array.isArray(r.data) ? r.data.flat() : [];
  const me = await viewerLogin(cwd); // 내 댓글만 수정·삭제 버튼
  // #1129 스레드 id·해결 여부 — REST엔 없어 GraphQL reviewThreads(첫 댓글 databaseId로 맞춤). 실패해도 댓글은 보임(Resolve 버튼만 없음)
  const threads = new Map();
  for (let page = 0, after = null; page < 10; page++) {
    const args = ["api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-F", `number=${n}`, "-f", `query=${PR_THREADS_Q}`];
    if (after) args.push("-f", `after=${after}`);
    const t = await githubBridge.ghJson({ gh: ghExe(), cwd, env: ghEnv(), args });
    const rt = t.ok ? t.data?.data?.repository?.pullRequest?.reviewThreads : null;
    if (!rt) break;
    for (const th of rt.nodes ?? []) { const first = th.comments?.nodes?.[0]?.databaseId; if (first) threads.set(first, { threadId: th.id, resolved: !!th.isResolved }); }
    if (!rt.pageInfo?.hasNextPage) break;
    after = rt.pageInfo.endCursor;
  }
  // REST 리액션 요약({"+1": n, …}) → 대화 댓글과 같은 reactionGroups 모양(ReactionBar 공용)
  const RX = { "+1": "THUMBS_UP", "-1": "THUMBS_DOWN", laugh: "LAUGH", hooray: "HOORAY", confused: "CONFUSED", heart: "HEART", rocket: "ROCKET", eyes: "EYES" };
  const groups = (rx) => Object.entries(RX).map(([k, e]) => ({ content: e, users: { totalCount: Number(rx?.[k]) || 0 } }));
  // #1145 side·startLine = diff 안 줄 위치(LEFT = 지운 줄)
  return { ok: true, data: all.map((c) => ({ id: c.id, mine: !!me && c.user?.login === me, reactionGroups: groups(c.reactions), ...(threads.get(c.id) ?? {}), path: c.path, line: c.line ?? c.original_line ?? null, outdated: c.line == null, side: c.side ?? "RIGHT", startLine: c.start_line ?? c.original_start_line ?? null, body: String(c.body ?? ""), author: c.user?.login ?? "", createdAt: c.created_at, url: c.html_url, inReplyTo: c.in_reply_to_id ?? null })) };
});
ipcMain.handle("github:pr-create", async (_e, { cwd, base, head, title, body, draft, reviewers, assignees, labels, milestone }) => {
  if (!title || typeof title !== "string" || !title.trim()) return { ok: false, kind: "error", detail: "title required" };
  const args = ["pr", "create", "--title", title.trim(), "--body", typeof body === "string" ? body : ""];
  if (base && typeof base === "string" && base.trim()) args.push("--base", base.trim());
  if (head && typeof head === "string" && head.trim()) args.push("--head", head.trim());
  if (draft) args.push("--draft");
  args.push(...metaCreateArgs({ reviewers, assignees, labels, milestone })); // #1131 사이드바 항목
  const r = await githubBridge.ghRun({ gh: ghExe(), cwd, env: ghEnv(), args });
  // #1172 브랜치·제목에 트래커 키가 있으면 그 이슈에 PR 링크 댓글(설정 켜진 때, 실패해도 PR은 그대로)
  if (r?.ok) {
    const url = String(r.data ?? r.stdout ?? "").split("\n").map((x) => x.trim()).find((x) => /^https?:\/\//.test(x));
    let branch = typeof head === "string" ? head : "";
    if (!branch) branch = await new Promise((res) => require("node:child_process").execFile("git", ["branch", "--show-current"], { cwd, timeout: 5000 }, (_err, out) => res(String(out || "").trim())));
    const key = trackerKeyIn(branch) || trackerKeyIn(title);
    if (url && key) void trackerSync("pr", { key, url }).catch(() => {});
  }
  return r;
});
ipcMain.handle("app:relaunch", () => { app.relaunch(); app.quit(); });
// Claude·Codex 구독 사용 한도 조회(#735) — 로컬 크레덴셜로 각 provider usage 엔드포인트 호출.
ipcMain.handle("provider-usage:get", () => getProviderUsage());
// 레포 파일 워처(#739) — 변경 시 렌더러에 repo:changed push. 활성 레포당 하나(렌더러가 전환 관리).
ipcMain.handle("repo:watch", (e, { id, root }) => startWatch(id, root, (info) => { try { e.sender.send("repo:changed", { id, dead: !!(info && info.dead) }); } catch { /* ignore */ } }));
ipcMain.handle("repo:unwatch", (_e, { id }) => { stopWatch(id); });

// 알림 아이콘 경로 — dev=public, 패키지=standalone/public(존재하는 첫 후보).
function notifyIconPath() {
  const candidates = app.isPackaged
    ? [
        join(process.resourcesPath, "standalone", "public", "brand", "nunopi-appicon-512.png"),
        join(process.resourcesPath, "public", "brand", "nunopi-appicon-512.png"),
      ]
    : [join(__dirname, "..", "public", "brand", "nunopi-appicon-512.png")];
  for (const c of candidates) { try { if (existsSync(c)) return c; } catch { /* ignore */ } }
  return undefined;
}

// 데스크톱 네이티브 알림(분석 완료 등). 창을 보고 있으면(포커스) 스킵 — 안 보고 있을 때만 알림.
// #1217 알림 소리 — 맥 시스템 소리 이름만(목록 밖은 무시), afplay -v 크기(0~1). 미리 듣기도 같은 함수.
// 목록은 packages/core/src/settings.ts NOTIF_SOUNDS와 같게 유지(main은 TS를 못 읽음 — 한쪽만 고치면 그 소리가 조용히 기본음이 됨, 리뷰).
// 앞 소리가 아직 나는 중이면 끄고 새로(크기 칸 연타·알림 겹침에 afplay가 쌓이지 않게, 리뷰).
let notifSoundProc = null;
const NOTIF_SOUNDS = new Set(["Glass", "Ping", "Pop", "Tink", "Hero", "Submarine", "Purr", "Funk", "Blow", "Bottle", "Frog", "Basso", "Morse", "Sosumi"]);
function playNotifSound(name, volume) {
  if (process.platform !== "darwin" || !NOTIF_SOUNDS.has(name)) return false;
  const v = Math.max(0, Math.min(100, Number(volume) || 0)) / 100;
  try { notifSoundProc?.kill(); } catch { /* 이미 끝남 */ }
  const p = require("node:child_process").execFile("afplay", ["-v", String(v), `/System/Library/Sounds/${name}.aiff`], () => { if (notifSoundProc === p) notifSoundProc = null; });
  notifSoundProc = p;
  return true;
}
ipcMain.handle("notify:sound", (_e, { name, volume } = {}) => ({ ok: playNotifSound(name, volume) }));
ipcMain.handle("notify", (_e, payload) => {
  const { title, body, suppressWhileFocused, silent, target, sound, volume } = payload ?? {};
  const own = process.platform === "darwin" && NOTIF_SOUNDS.has(sound); // 고른 소리면 알림 자체는 무음, 소리는 직접
  if (!Notification.isSupported()) return { ok: false, reason: "unsupported" };
  // #928 설정: suppressWhileFocused=false면 포커스여도 알림(기본 true=기존 동작).
  if (suppressWhileFocused !== false && win && win.isFocused()) return { ok: false, reason: "focused" };
  // #939 silent=true면 무음 알림.
  const n = new Notification({ title: title || "nunopi", body: body || "", icon: notifyIconPath(), silent: !!silent || own });
  n.on("click", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    if (process.platform === "darwin") app.focus({ steal: true }); // 다른 앱 위에 있을 때도 앞으로
    win.show(); win.focus();
    // #989 그 레포·터미널로 이동 — 렌더러(WorkspaceTabs·LearningHome)가 받아 탭 전환.
    if (target && typeof target.repoPath === "string") win.webContents.send("notify:activate", { repoPath: target.repoPath, sessionId: typeof target.sessionId === "string" ? target.sessionId : undefined });
  });
  n.show();
  // 고른 소리는 바로 재생 — 'show' 이벤트는 앱이 앞에 없을 때 등 안 오는 경우가 있어 에이전트 알림이 무음이 됐음(#1267).
  //  한계: 알림 권한이 꺼져 있거나 집중 모드여도 소리는 남(설정 설명에 적음).
  if (own && !silent) playNotifSound(sound, volume);
  return { ok: true };
});

// 레포 폴더 선택 — OS 네이티브 폴더 창. { canceled, path }.
ipcMain.handle("repo:pickFolder", async (_e, opts) => {
  // #939 defaultPath — 설정된 워크스페이스 기본 폴더서 열기.
  const defaultPath = opts && typeof opts.defaultPath === "string" && opts.defaultPath ? opts.defaultPath : undefined;
  const res = await dialog.showOpenDialog(win ?? undefined, { properties: ["openDirectory"], defaultPath });
  if (res.canceled || res.filePaths.length === 0) return { canceled: true };
  return { canceled: false, path: res.filePaths[0] };
});

// #1533 내보내기 — 저장 창을 띄우고 결과를 돌려줌
ipcMain.handle("file:saveText", (e, o) => require("./save-file.cjs").saveText(o, (name) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  return w ? dialog.showSaveDialog(w, { defaultPath: name }) : dialog.showSaveDialog({ defaultPath: name });
}));

// #1501 주소로 받기·새 레포·최근 레포 확인
const repoCreate = require("./repo-create.cjs");
ipcMain.handle("repo:clone", (e, o) => repoCreate.cloneRepo(o ?? {}, (pct) => { if (!e.sender.isDestroyed()) e.sender.send("repo:cloneProgress", { id: o?.id, pct }); }));
ipcMain.handle("repo:cloneCancel", (_e, id) => repoCreate.cancelClone(id));
ipcMain.handle("repo:create", (_e, o) => repoCreate.createRepo(o ?? {}));
ipcMain.handle("repo:parseUrl", (_e, s) => repoCreate.parseRepoUrl(s));
ipcMain.handle("repo:existing", (_e, paths) => (Array.isArray(paths) ? paths.slice(0, 50).filter((p) => typeof p === "string" && repoCreate.isDir(p)) : []));
ipcMain.handle("repo:home", () => app.getPath("home"));
app.on("before-quit", () => repoCreate.cancelAll());

// ── 터미널 — pty를 detached 데몬(terminal-daemon.cjs)이 소유(#682). 앱 종료에도 세션(프로세스) 생존.
// 메인은 데몬에 소켓 프록시만. terminal:* IPC 계약(ensure/input/resize/kill/data/exit)은 그대로.
const PTY_BUFFER_MAX = 200_000; // 재생용 스크롤백 상한(문자)
const { trimBuffer } = require(app.isPackaged ? join(process.resourcesPath, "electron", "term-buffer.cjs") : "./term-buffer.cjs"); // #1449 — 패키지 앱: extraResources로 뺀 파일은 app/electron/에 없음(daemon-version과 같이)
const broadcast = (channel, payload) => { for (const w of BrowserWindow.getAllWindows()) { try { w.webContents.send(channel, payload); } catch { /* ignore */ } } };

// 데몬 스크립트 경로 — 패키지는 extraResources(커밋 4), dev는 electron 폴더.
function daemonScriptPath() {
  return app.isPackaged
    ? join(process.resourcesPath, "electron", "terminal-daemon.cjs")
    : join(__dirname, "terminal-daemon.cjs");
}

// 스크롤백 디스크 영속(#680) — 데몬이 유휴 reap된 뒤(콜드 스타트) 이전 내용 재생용. { id: buffer }.
// 데몬이 살아있는 재접속(warm)이면 데몬 buffer가 진실이라 시드 안 함(중복 재생 방지).
const bufFile = () => join(app.getPath("userData"), "terminal-buffers.json");
let savedBuffers = {};
try { savedBuffers = JSON.parse(readFileSync(bufFile(), "utf8")) || {}; } catch { savedBuffers = {}; }
const liveBuffers = new Map(); // id → buffer  — 데몬 data 미러(디스크 영속용)

// #765 버퍼 스크레이핑 상태 드라이버 — liveBuffers를 파싱해 에이전트 상태를 상태 스토어로 POST(훅 대체).
// 데몬 data 미러라 낡은 데몬·서버 재시작·훅 로드 타이밍과 무관하게 동작.
const { parseAgentScreen, agentFromProcess, stripAnsi, recentTitle, lastTitle } = require("./agent-screen.cjs");
let appBase = null;              // Next 서버 베이스 URL(boot서 설정)
const cwdById = new Map();       // id → cwd(레포 매핑)
const procById = new Map();      // id → foreground 프로세스명(데몬 list) — 에이전트 종료(셸 복귀) 게이트
// #1197 잠자기 막기 — off | working(에이전트가 하나라도 일하는 동안) | always(앱이 켜져 있는 동안). 설정은 렌더러가 IPC로 알림.
// prevent-app-suspension = 시스템만 안 잠듦(화면은 꺼져도 됨). lastScreen이 바뀌는 자리마다 updateAwake().
let keepAwakeMode = "off", awakeId = null;
const workSeenAt = new Map(); // id → 화면 파싱이 실제로 working을 본 마지막 시각
function updateAwake() {
  // working이 2분 넘게 갱신 안 되면 빼고 셈 — 상태가 working으로 굳어도 무기한 안 잠드는 일 없게(리뷰). 작업 중이면 30초마다 갱신됨.
  const now = Date.now();
  // 근거 시각은 화면에서 실제로 working을 본 때(workSeenAt) — "판정 불가 → 직전 상태 유지"로 at만 갱신되는 건 안 셈(리뷰)
  const want = keepAwakeMode === "always" || (keepAwakeMode === "working" && [...lastScreen].some(([id, s]) => s.state === "working" && now - (workSeenAt.get(id) || 0) < 120000));
  if (want && awakeId === null) awakeId = powerSaveBlocker.start("prevent-app-suspension");
  else if (!want && awakeId !== null) { powerSaveBlocker.stop(awakeId); awakeId = null; }
}
// #1345 Dock 숫자 — 나를 기다리는 레포 수 + 봇들이 기다리는 일 수. 화면이 세서 알려 줌
ipcMain.on("dock:badge", (e, n) => { if (win && e.sender === win.webContents) app.setBadgeCount(Number.isInteger(n) && n > 0 ? Math.min(n, 999) : 0); });
ipcMain.on("power:keep-awake", (_e, mode) => { keepAwakeMode = mode === "working" || mode === "always" ? mode : "off"; updateAwake(); });
setInterval(updateAwake, 60000).unref?.(); // 갱신이 끊긴 working을 시간으로 정리
const envSecrets = new Map(); // id → 유저 환경변수 값(4자 이상) — 해설로 보낼 출력에서 가림
const lastScreen = new Map();    // id → { state, agent, at, task }(변화·keep-alive 판단)
const screenTimers = new Map();  // id → 디바운스 타이머
const lastTitleRawById = new Map(); // #989 id → 마지막 OSC 타이틀 원문(스트림 전체 추적 — 16KB tail서 밀려도 상태 판정 유지)
const lastTaskById = new Map();  // #970 id → 현재 세션 제목(onData 라이브 추적, 셸 복귀/종료 시 리셋 — 이전 세션 제목 누출 방지)
const mapScreenState = (s) => (s === "idle" ? "done" : s); // 파서 idle → 스토어 done(present/ready)
// 포그라운드가 셸이면 에이전트 종료로 간주(버퍼에 옛 화면이 남아도 무시). 포그라운드 프로세스로 게이트.
const SHELLS = new Set(["zsh", "bash", "sh", "fish", "dash", "ksh", "pwsh", "powershell", "cmd", "login", "screen", "tmux"]);
const isShellProc = (p) => SHELLS.has(String(p || "").trim().toLowerCase().replace(/^-+/, ""));

// #864 신원 확정 — 우리가 탭에서 직접 실행한 에이전트를 기록(tabId→agent). 스크레이프 추측 대신
// 이 기록이 신원의 진실(오판 원천 소멸). 셸 복귀(종료) 시 해제. 유저가 손으로 실행하면 기록 없음 → 스크레이프 fallback.
const launchRegistry = new Map(); // id → agent id
// 에이전트 id → 경로 지정(설정, claude·codex·opencode만 — SNA와 같은 값). 없으면 카탈로그 실행 명령(#1184).
const agentCatalog = require("./agent-catalog.cjs");
function agentCmdOverride(agent) {
  const rp = loadSavedRuntimePaths();
  return { claude: rp.claudeCode, codex: rp.codex, opencode: rp.opencode }[agent] || undefined;
}
// launchRegistry 디스크 영속(#864) — pty는 앱 재시작에도 생존(#682)하는데 registry는 메모리라 재시작 시 날아가
// 살아남은 세션이 스크레이프 fallback으로 오판된다(codex→claude). {id:agent}를 파일에 저장하고 부팅 시 복원.
const registryFile = () => join(app.getPath("userData"), "agent-registry.json");
function saveRegistry() {
  try { const out = {}; for (const [id, reg] of launchRegistry) out[id] = reg.agent; writeFileSync(registryFile(), JSON.stringify(out)); }
  catch { /* 영속 실패 무시 */ }
}
function loadRegistry() {
  try {
    const o = JSON.parse(readFileSync(registryFile(), "utf8"));
    for (const [id, agent] of Object.entries(o)) if (typeof agent === "string" && agent) launchRegistry.set(id, { agent, confirmed: true, at: Date.now() }); // 재시작 전 실행 중이었으니 confirmed
  } catch { /* 파일 없음 등 무시 */ }
}

// 실행 기록 신원 해석 + confirm/clear 관리. reg={agent,confirmed,at}.
// 핵심: 실행 직후엔 foreground가 아직 셸(에이전트 부팅 전)이라, 그때 셸이라고 registry를 지우면 codex가
// 막 떠서 스크레이프 fallback→claude로 오판됨. 그래서 "에이전트가 실제 foreground 점유(non-shell)"를
// 본 뒤에만 confirmed=true, 확정 후 셸 복귀만 종료로 간주(삭제). 미확정+셸=부팅 중이라 신원 유지.
function registryAgent(id, proc) {
  const reg = launchRegistry.get(id);
  if (!reg) return null;
  const shell = proc !== undefined && isShellProc(proc);
  if (!shell) { reg.confirmed = true; return reg.agent; }        // 에이전트 실행 중(확정)
  if (reg.confirmed) { launchRegistry.delete(id); return null; } // 확정 후 셸 = 종료
  if (Date.now() - reg.at > 20000) { launchRegistry.delete(id); return null; } // 20s 내 안 뜨면 포기(오실행)
  return reg.agent;                                              // 부팅 중(미확정 셸) — 신원 유지
}
// 커맨드 basename → agent id. 유저가 셸에 직접 친 실행 커맨드도 잡아 신원 확정(피커 안 써도 정확).
// 카탈로그의 감지 명령·별칭 전부(#1184) + 옛 별칭. gemini도 이제 따로(#864의 antigravity 통일은 실행 목록이 좁던 때 결정).
const CMD_TO_AGENT = new Map([...agentCatalog.identityBins(), ["antigravity", "antigravity"], ["cursor", "cursor"]]); // Map — "constructor" 같은 이름이 Object 프로토타입을 집지 않게(리뷰)
const inputBuf = new Map(); // id → 현재 타이핑 중인 라인(개행 전까지 누적)
// pty 입력 스트림을 감시해 "에이전트 실행 커맨드 + Enter"를 감지 → launchRegistry 갱신. 수동 실행도 신원 확정(#864).
// (셸 복귀 시 registry는 이미 해제되므로, 이전 stale 신원이 남아도 새 커맨드가 덮어씀 → codex→claude 오판 소멸.)
function detectLaunchFromInput(id, data) {
  let s = inputBuf.get(id) || "";
  for (const ch of data) {
    const code = ch.charCodeAt(0);
    if (ch === "\r" || ch === "\n") {
      const line = s.trim(); s = "";
      const tok = line.split(/\s+/).filter((tk) => !/^\w+=/.test(tk))[0] || ""; // FOO=bar 같은 env 할당 스킵
      const base = tok.split("/").pop().toLowerCase();
      const agent = CMD_TO_AGENT.get(base);
      if (agent) launchRegistry.set(id, { agent, confirmed: false, at: Date.now() });
    } else if (code === 0x7f || code === 0x08) { s = s.slice(0, -1); } // backspace
    else if (code === 0x03 || code === 0x15) { s = ""; }               // Ctrl-C / Ctrl-U → 라인 취소
    else if (code >= 0x20) { s += ch; }
  }
  inputBuf.set(id, s.slice(-500)); // 상한(장문 붙여넣기 대비)
}

async function postStatus(body) {
  if (!appBase) return;
  try { await fetch(`${appBase}/api/agent/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  catch { /* 서버 미준비 등 — 다음 틱에 재시도 */ }
}

// #870 터미널 활동 실시간 내레이션 — 에이전트 세션의 버퍼 델타(새 활동)를 관찰해 observe로 보내면
// SNA가 "지금 뭘 하는지 + 개념/용어"를 학습 스트림에 뿜는다. 레포별(cwd 귀속) + 스로틀 + 유의미 델타만.
const narrPending = new Map(); // id → 마지막 내레이션 이후 누적된 새 출력(onData가 append, 관찰기가 소비)
const lastNarr = new Map();   // id → 마지막 내레이션 시각
const lastDiffHash = new Map(); // id → 직전 내레이션에 쓴 git diff 해시(같은 코드 재설명 방지)
// 실제 코드 변경(git diff HEAD) 확보 — 터미널 산문 대신 진짜 코드로 학습(#870). 캡 6KB, 실패 시 "".
// 비동기 execFile — main 이벤트루프 안 막음(동기 execFileSync는 타임아웃까지 최대 3s 블록, UI 프리즈).
const execFileP = require("node:util").promisify(require("node:child_process").execFile);
async function getGitDiff(cwd) {
  try {
    // *.md 제외 — 문서화(학습정리·작업일지·개념정리 등)는 학습 대상 아님(#870). 코드 변경만.
    const { stdout } = await execFileP("git", ["-C", cwd, "diff", "HEAD", "--unified=1", "--", ".", ":(exclude)*.md"], { encoding: "utf8", timeout: 3000, maxBuffer: 4_000_000 });
    return stdout.length > 6000 ? stdout.slice(0, 6000) + "\n…(diff 생략)" : stdout;
  } catch { return ""; } // 깃 아님·HEAD 없음·타임아웃 등
}
function djb2(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return h; }
// 스피너/상태줄 노이즈 제거 — 라이브 타이머·상태줄·글리프만인 줄 버림. 알맹이(툴콜·코드·diff·추론)만 남겨
// 내레이션이 "이건 스피너일 뿐" 같은 무의미 카드(토큰 낭비)를 안 만들게(#870).
function stripNoise(text) {
  return String(text || "").replace(/\r/g, "").split("\n").map((l) => l.trimEnd()).filter((line) => {
    const l = line.trim();
    if (!l) return false;
    if (/\(\d+m?\d*s\b[^)]*tokens?\)/i.test(l)) return false;                 // "(9s · ↓ 9.4k tokens)" 라이브 타이머
    if (/…\s*\(\d/.test(l)) return false;                                     // "Actualizing… (9s"
    if (/esc to interrupt|\? *for shortcuts|auto mode on|shift\+tab|for agents/i.test(l)) return false; // 상태줄
    if (/^[\s✳✱✻✽●○◍◌⏺⠀-⣿]+$/.test(l)) return false;
    if (/\b(Pre|Post)Tool(Use|Batch)\b|\b(SessionStart|UserPromptSubmit|SubagentStop|Stop|Notification)(:\w+)?\s+(says|hook)|running .*hooks?|hook (error|output)|capture is busy|waiting for recovery/i.test(l)) return false; // #1359 훅 상태 줄(해설이 '훅'만 4번 설명하던 원인)
    if (/^[✳✱✻✽·*•]?\s*[A-Z][a-z]+(ing|ed)?…\s*$/.test(l)) return false; // "Twisting…" 같은 대기 표시만 있는 줄                // 스피너 글리프만(브라유+claude). +/-/*/--- 등 diff·기호는 내용이라 안 버림
    return true;
  }).join("\n").trim();
}
const narrInFlight = new Set(); // 관찰 요청 진행 중인 id(느린 analyze 중복 호출 방지)
// #1019·#1031 "이미 본 텍스트" — 레포(cwd)별 공유 + 디스크 저장. 탭 클릭·재시작 resize 재그리기, 그리고 탭을 닫고 새 탭에서
// `claude --resume`이 예전 대화를 다시 찍는 것(#1031: 세션별·메모리였을 땐 새 탭이 빈 기억이라 전부 재해설)을 새 활동으로 안 봄.
const narrSeenByRepo = new Map(); // cwd → 상태(첫 사용 시 파일에서 로드)
const narrSeenDirty = new Set();  // 저장 대기 레포
const narrSeeded = new Set();     // 기존 화면을 이미 시딩한 세션 id(목록 루프 1회)
const narrOverflow = new Map();   // id → 대기 칸(14000자)에서 밀려난 출력(해설 안 함 → 본 것으로만 흡수)
// #1031 해설 게이트 — 에이전트가 "작업 중"이거나 끝난 지 NARR_WORK_GRACE 이내일 때만 해설. 그 밖의 출력(`--resume`이 다시 찍는
// 예전 대화, 탭 전환 재그리기 등)은 에이전트가 입력 대기 중이라 해설하지 않고 "본 것"으로만 흡수(기억 유무와 무관하게 막힘).
const narrWorkingAt = new Map();  // id → 마지막 "작업 중" 시각(화면 판정)
const NARR_WORK_GRACE = 15000;
function absorbOverflow(id) {
  const raw = narrOverflow.get(id);
  if (!raw) return;
  narrOverflow.delete(id);
  const cwd = cwdById.get(id);
  if (cwd) setRepoSeen(cwd, seenText(repoSeen(cwd), stripNoise(stripAnsi(raw))));
}
const narrSeenDir = () => join(app.getPath("userData"), "narration-seen");
const repoKey = (cwd) => String(cwd || "").replace(/\/+$/, "");
function repoSeen(cwd) {
  const k = repoKey(cwd);
  if (!narrSeenByRepo.has(k)) narrSeenByRepo.set(k, loadSeen(narrSeenDir(), k));
  return narrSeenByRepo.get(k);
}
function setRepoSeen(cwd, state) {
  const k = repoKey(cwd);
  if (narrSeenByRepo.get(k) === state) return;
  narrSeenByRepo.set(k, state); narrSeenDirty.add(k);
}
function flushSeen() { for (const k of narrSeenDirty) saveSeen(narrSeenDir(), k, narrSeenByRepo.get(k)); narrSeenDirty.clear(); }
setInterval(flushSeen, 10000);  // 10초마다 바뀐 레포만
app.on("before-quit", flushSeen); // 종료 시 마지막 저장
// 시딩: 앱이 세션의 기존 화면을 처음 볼 때 "본 것"으로. 아직 내레이션 안 한 꼬리(narrPending)는 빼서 진짜 새 활동은 살림.
function seedSeen(id, buffer) {
  const cwd = cwdById.get(id);
  if (!cwd) return;
  narrSeeded.add(id);
  const raw = String(buffer || "");
  const p = narrPending.get(id) || "";
  const base = p && raw.endsWith(p) ? raw.slice(0, raw.length - p.length) : raw;
  setRepoSeen(cwd, seenText(repoSeen(cwd), stripNoise(stripAnsi(base))));
}
const NARR_INTERVAL = 8000;   // 세션당 최소 간격(더 촘촘히 — 노이즈 필터+SKIP가 무의미 호출 걸러 낭비 안 늘어남)
const NARR_MIN_DELTA = 150;   // 노이즈 제거 후 이만큼 알맹이 있어야 내레이션(스피너-only 스킵)
async function observeActivity(id) {
  const cwd = cwdById.get(id);
  if (!cwd || !appBase) return;
  const proc = procById.get(id);
  if (proc !== undefined && isShellProc(proc)) { narrPending.delete(id); return; } // 셸 = 에이전트 없음
  // 신원: 실행기록(#864) 우선, 없으면 스크레이프. 둘 다 없으면(랜덤 프로세스 로그) 스킵.
  const agent = registryAgent(id, proc) || (parseAgentScreen(liveBuffers.get(id) || "", lastTitleRawById.get(id)) || {}).agent;
  if (!agent) { narrPending.delete(id); return; }
  if (narrInFlight.has(id)) return;                                                 // 이전 관찰 진행 중 — 중복 호출 방지
  const now = Date.now();
  if (now - (lastNarr.get(id) || 0) < NARR_INTERVAL) return;                        // 스로틀
  const raw = narrPending.get(id) || "";
  if (!raw) return;                                                                 // 지난 내레이션 이후 새 출력 없음
  let cleaned = stripNoise(stripAnsi(raw));                                         // 스피너·상태줄 노이즈 제거 → 알맹이만
  for (const v of envSecrets.get(id) || []) cleaned = cleaned.split(v).join("***"); // #1197 유저 환경변수 값 가림
  narrPending.set(id, "");                                                          // 소비(비움)
  if (now - (narrWorkingAt.get(id) || 0) > NARR_WORK_GRACE) { setRepoSeen(cwd, seenText(repoSeen(cwd), cleaned)); return; } // 작업 중 아님 → 기억만
  const { fresh: delta, state: seenNext } = freshLines(repoSeen(cwd), cleaned);   // #1019·#1031 이미 본 줄(재그리기·resume 재출력) 제거 → 진짜 새 줄만
  setRepoSeen(cwd, seenNext);
  if (delta.length < NARR_MIN_DELTA || !/[a-zA-Z가-힣]/.test(delta)) return;         // 알맹이 없으면 스킵(토큰 낭비 방지)
  // 실제 코드 변경(diff)을 재료로 — 코드가 바뀌었으면 그 diff로 코드 학습. 안 바뀌었으면 diff 없이 탐색/개념 학습.
  const diffFull = await getGitDiff(cwd);
  const dh = diffFull ? djb2(diffFull) : 0;
  const diffChanged = !!diffFull && dh !== lastDiffHash.get(id);
  if (diffChanged) lastDiffHash.set(id, dh);
  const diff = diffChanged ? diffFull : "";                                         // 코드 그대로면 재전송 안 함(같은 코드 재설명 방지)
  lastNarr.set(id, now);
  narrInFlight.add(id);
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 30000); // analyze 행 방지 — 초과 시 중단(다음 델타서 재시도)
  try {
    await fetch(`${appBase}/api/repo/learn/observe`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cwd, agent, delta: delta.slice(-5000), diff }), signal: ctrl.signal });
  } catch { /* 서버 미준비·타임아웃 등 — 다음 델타서 재시도 */ }
  finally { clearTimeout(to); narrInFlight.delete(id); }
}
async function pushScreenState(id, screen) {
  const cwd = cwdById.get(id);
  if (!cwd || !appBase) return;
  const proc = procById.get(id);
  const ra = registryAgent(id, proc);                           // #864 실행 기록 신원(부팅 중 셸 유지, 확정 후 종료 해제)
  const shell = proc !== undefined && isShellProc(proc);
  // 활성=liveBuffers(full/fresh), 비활성=데몬 screen 힌트(#840). liveBuffers는 안 건드림(영속 안전).
  const parsed = shell ? null : parseAgentScreen(liveBuffers.get(id) ?? screen, lastTitleRawById.get(id)); // {agent,state}|null
  const procAgent = shell ? null : agentFromProcess(proc);      // 프로세스명으로 "존재" 판정(버퍼 미판정 대비)
  // #989 판정 불가 ≠ 완료 — 상태를 모르면 직전 상태 유지. 예전엔 "done"으로 떨어져
  // working→done 가짜 전이 → 알림. 첫 보고(직전 없음)만 done.
  const unknownState = lastScreen.get(id)?.state ?? "done";
  let agent, state;
  // #1036 파서 "unknown"(판정 불가) = 직전 상태 유지 — idle로 떨어뜨리면 가짜 완료 알림.
  const fromParse = (p) => (p.state === "unknown" ? unknownState : mapScreenState(p.state));
  if (ra) { agent = ra; agentSticky.set(id, ra); state = parsed ? fromParse(parsed) : unknownState; } // #864 신원=실행기록(sticky도 동기화 — agentForId와 일관), 상태만 스크레이프
  else if (parsed) { agent = parsed.agent; state = fromParse(parsed); agentSticky.set(id, agent); } // 버퍼가 상태 잡음(working/waiting/유휴→done)
  else if (procAgent) { agent = procAgent; state = unknownState; agentSticky.set(id, agent); }    // 프로세스는 에이전트인데 버퍼 미판정 → 존재
  // 배너 스크롤아웃 등으로 버퍼 미판정이어도, 셸이 아니고 이미 신원이 있으면 유지(#805) — 탭(agentForId)과 동일 sticky.
  // hermes처럼 프로세스명이 python(래퍼 exec)이라 폴백도 안 되는 에이전트가 카드서 사라지던 문제.
  else if (!shell && agentSticky.has(id)) { agent = agentSticky.get(id); state = unknownState; }
  else {
    // 에이전트 없음(종료/셸/미인식) — 이전에 보고했으면 스토어에서 제거해 카드서 사라지게.
    agentSticky.delete(id);
    lastTaskById.delete(id); // #970 셸 복귀(claude 종료) → 이전 세션 제목 폐기(재시작 시 옛 제목 누출 방지)
    lastTitleRawById.delete(id); // #989 같은 이유 — 옛 세션 스피너 타이틀로 새 세션을 working 오판 방지
    if (lastScreen.has(id)) { lastScreen.delete(id); updateAwake(); await postStatus({ cwd, sessionId: id, clear: true }); }
    return;
  }
  // #968/#970 세션 작업 제목 — 탭 라벨(terminal.list)과 동일하게 sessionTitleFor 재사용(16KB parse + onData 라이브 추적 lastTaskById).
  const task = sessionTitleFor(id, proc, screen) || undefined;
  const prev = lastScreen.get(id);
  const now = Date.now();
  // #970 fix: task가 빈값↔제목으로 "생기거나 사라질 때"도 재POST(호버 즉시 반영). 작업 중 제목 텍스트만 바뀌는 건
  // 제외(!!로 존재 여부만 비교) → 과POST 방지. 유휴 세션은 상태 변화가 없어 예전엔 30s 뒤에야 제목이 떴음.
  const changed = !prev || prev.state !== state || prev.agent !== agent || (!!prev.task !== !!task);
  // #1031 해설 게이트용 — 마지막으로 "작업 중"이던 시각. 아래 30s 재POST 억제보다 먼저(#1045): 뒤에 두면 꾸준히 일하는 동안
  // 30초마다만 갱신돼 15초 게이트(NARR_WORK_GRACE)를 절반쯤 벗어나 출력이 해설 없이 "본 것"으로만 처리됐음.
  if (state === "working") narrWorkingAt.set(id, now);
  if (state === "working" && parsed && parsed.state !== "unknown") workSeenAt.set(id, now); // #1197 잠자기 막기 근거
  if (!changed && prev && now - prev.at < 30000) return; // 같은 상태·제목유무면 30s마다만 재POST(TTL 유지, 과POST 억제)
  lastScreen.set(id, { state, agent, at: now, task });
  updateAwake();
  await postStatus({ cwd, agent, state, sessionId: id, source: "screen", task });
}
function scheduleScreenParse(id) {
  if (screenTimers.has(id)) return; // 코얼레스(버스트 억제)
  screenTimers.set(id, setTimeout(() => { screenTimers.delete(id); void pushScreenState(id); }, 150));
}
// 중앙 검출(#840) — 데몬 전 세션(비활성 포함)을 순회해 스크레이핑. 렌더러 마운트/클릭 무관하게 탭바·호버카드·도트 반영.
// 매 틱 list 한 번(기존 refreshProcs가 하던 것) → procById·cwdById 보강 + screen을 pushScreenState 힌트로.
setInterval(async () => {
  let ss;
  try { ss = (await termClient.list()).filter((s) => !isSetupTerm(s.id)); } catch { return; } // 데몬 미응답 — 다음 틱
  procById.clear();
  for (const s of ss) {
    procById.set(s.id, s.process);
    if (s.cwd && !cwdById.has(s.id)) cwdById.set(s.id, s.cwd); // 비활성(ensure 안 됨) 세션 레포 매핑 보강 — 상태 POST용
  }
  for (const s of ss) void pushScreenState(s.id, s.screen); // liveBuffers.keys()가 아니라 전 세션
  for (const s of ss) absorbOverflow(s.id); // #1031 밀려난 출력 = 본 것(관찰 스로틀·에이전트 판정과 무관하게 매 틱)
  for (const s of ss) if (!narrSeeded.has(s.id)) seedSeen(s.id, liveBuffers.get(s.id) || s.screen); // #1019 앱 시작 시 기존 화면 = 본 것
  for (const s of ss) void observeActivity(s.id);            // #870 활동 델타 → 실시간 내레이션(내부 스로틀)
}, 1200);

// 데몬 소켓 클라이언트 — 죽어있으면 fork(detached,unref)로 스폰. data/exit는 렌더러로 브로드캐스트.
// 소켓 주소 — Windows는 파일 경로 리슨 불가라 네임드 파이프(net이 자동 인식).
// 한계: 파이프명 고정(단일 유저 가정). 멀티유저 격리 필요 시 userData 해시 접미.
const termSock = process.platform === "win32"
  ? "\\\\.\\pipe\\nunopi-terminal-daemon"
  : join(app.getPath("userData"), "terminal-daemon.sock");
const termClient = createDaemonClient({
  sock: termSock,
  metaFile: join(app.getPath("userData"), "terminal-daemon.json"),
  daemonScript: daemonScriptPath(),
  // fork는 process.execPath(=electron)로 실행 → ELECTRON_RUN_AS_NODE로 순수 node처럼 데몬 구동.
  spawnEnvExtra: { ELECTRON_RUN_AS_NODE: "1", NUNOPI_TERM_LOG: join(app.getPath("userData"), "terminal-daemon.log"), NUNOPI_TERM_SHELL: process.env.SHELL || (process.platform === "win32" ? "powershell.exe" : "/bin/bash") },
  onData: (id, data) => {
    let b = (liveBuffers.get(id) || "") + data;
    if (b.length > PTY_BUFFER_MAX) b = trimBuffer(b, PTY_BUFFER_MAX); // #1449 시퀀스 경계에서(데몬과 같게)
    liveBuffers.set(id, b);
    // #970 세션 제목 라이브 추적 — 데이터에 OSC 타이틀(ESC]0;/]2;) 있을 때만 최근 tail 스캔(핫패스 보호).
    // 제목이 emit되는 순간 잡아 lastTaskById에 저장 → 유휴에도 유지, 셸 복귀 시 리셋(이전 세션 누출 방지).
    if (data.indexOf("\x1b]0;") >= 0 || data.indexOf("\x1b]2;") >= 0) {
      try { const tt = recentTitle(b); if (tt) lastTaskById.set(id, tt); } catch { /* ignore */ }
      try { const raw = lastTitle(data); if (raw) lastTitleRawById.set(id, raw); } catch { /* ignore */ } // #989 청크 경계에 걸린 OSC는 다음 프레임서 갱신
    }
    let np = (narrPending.get(id) || "") + data; // #870 미내레이션 새 출력 누적(상한 버퍼와 별개 — 델타 유실 방지)
    if (np.length > 14000) {
      // #1031 꼬리 14000자 밖으로 밀려나는 출력은 해설 안 하고 버려짐 — 그래도 "본 것"으로 기억해야 함. 안 그러면 `--resume`이
      // 예전 대화를 쏟아낼 때마다 매번 다른 조각이 꼬리에 걸려 재해설됨(유저 재현: resume마다 다른 해설). 목록 루프에서 흡수.
      // 자르는 위치는 줄바꿈 바로 뒤로(#1032 리뷰) — 14000 지점이 ANSI 제어 코드 한가운데면 양쪽 줄이 깨져 같은 줄로 못 알아봄.
      const nl = np.indexOf("\n", np.length - 14000);
      const cut = nl >= 0 ? nl + 1 : np.length - 14000;
      const ov = (narrOverflow.get(id) || "") + np.slice(0, cut);
      narrOverflow.set(id, ov.length > 1_000_000 ? ov.slice(ov.indexOf("\n", ov.length - 1_000_000) + 1 || ov.length - 1_000_000) : ov);
      np = np.slice(cut);
    }
    narrPending.set(id, np);
    broadcast("terminal:data", { id, data });
    scheduleScreenParse(id); // #765 버퍼 변화 → 상태 파싱(디바운스)
  },
  onExit: (id) => {
    liveBuffers.delete(id); delete savedBuffers[id];
    cwdById.delete(id); lastScreen.delete(id); updateAwake(); agentSticky.delete(id); launchRegistry.delete(id); inputBuf.delete(id); ensuredIds.delete(id); narrPending.delete(id); lastNarr.delete(id); envSecrets.delete(id); workSeenAt.delete(id); narrInFlight.delete(id); narrSeeded.delete(id); narrOverflow.delete(id); narrWorkingAt.delete(id); lastDiffHash.delete(id); lastTaskById.delete(id); // #765·#803·#864·#870·#970 정리
    const tm = screenTimers.get(id); if (tm) { clearTimeout(tm); screenTimers.delete(id); }
    broadcast("terminal:exit", { id });
  },
});

function persistBuffers() {
  const out = { ...savedBuffers }; // 아직 재접속 안 한 id의 저장분 보존
  for (const [id, b] of liveBuffers) out[id] = trimBuffer(b, PTY_BUFFER_MAX);
  try { mkdirSync(app.getPath("userData"), { recursive: true }); writeFileSync(bufFile(), JSON.stringify(out)); } catch { /* ignore */ }
}
// #1211 저장된 스크롤백 지우기 — 데몬에 세션이 없는 탭(닫혔거나 끝난 세션)의 저장 화면만. 살아 있는 세션 것은 그대로.
// #1224 Ghostty 설정 가져오기 — 정해진 위치만 읽음(렌더러가 경로를 고르지 않음). 없거나 256KB 넘으면 null → 화면이 파일 고르기로.
ipcMain.handle("terminal:read-ghostty-config", () => {
  const home = app.getPath("home");
  const xdg = process.env.XDG_CONFIG_HOME || join(home, ".config");
  // Ghostty가 읽는 순서대로 이어 붙임(뒤 파일 값이 이김). 새 이름 config.ghostty도.
  const found = [];
  for (const dir of [join(xdg, "ghostty"), join(home, "Library", "Application Support", "com.mitchellh.ghostty")]) for (const name of ["config", "config.ghostty"]) {
    const p = join(dir, name);
    try { if (statSync(p).isFile() && statSync(p).size <= 256 * 1024) found.push({ path: p, text: readFileSync(p, "utf8") }); } catch { /* 없음 */ }
  }
  return found.length ? { path: found.map((f) => f.path).join(", "), text: found.map((f) => f.text).join("\n") } : null;
});
ipcMain.handle("terminal:clear-saved", async () => {
  // 목록 응답은 FIFO라 앞서 타임아웃된 요청의 늦은 스냅샷(최대 ~1.2초 전)을 받을 수 있음 — 그 사이 새로 생긴 세션은 저장분이 없어 영향 없음(리뷰)
  const ss = await termClient.list({ strict: true }).catch(() => null);
  if (!ss) return { ok: false, cleared: 0 }; // 데몬을 못 물어보면 아무것도 안 지움(살아 있는 세션 것까지 지우지 않게)
  const live = new Set(ss.map((x) => x.id));
  // 데몬에 살아 있는 세션의 저장분은 남김(데몬이 나중에 재시작돼도 그 탭 화면 복원이 사라지지 않게, 리뷰)
  let n = 0; for (const id of Object.keys(savedBuffers)) if (!live.has(id)) { delete savedBuffers[id]; n++; }
  persistBuffers(); return { ok: true, cleared: n };
});
setInterval(persistBuffers, 5000); // 크래시 대비 주기 저장(before-quit은 아래 quit 훅서)
setInterval(saveRegistry, 3000);   // #864 실행 기록 영속(재시작 생존 세션 신원 복원용)

ipcMain.handle("terminal:ensure", async (_e, { id, cwd, cols, rows, dark, shell, shellArgs }) => {
  cwdById.set(id, cwd); // #765 버퍼 파서 상태를 이 레포에 매핑
  try { removeRepoHooks(cwd, app.getPath("userData")); } catch { /* 무시 */ } // #765 예전 #764 훅 주입분 정리(버퍼 스크레이핑이 대체)
  const r = await termClient.ensure({ id, cwd, cols, rows, dark, shell: typeof shell === "string" ? shell.trim().slice(0, 500) : "", shellArgs }); // #914 배경 밝기 힌트(COLORFGBG) 전달, #1196 셸, #1213 셸 인자(데몬이 검사)
  if (!r.ok) return { ok: false, reason: r.reason || "daemon unavailable" };
  let buffer = r.buffer || "";
  // 콜드 스타트(데몬 buffer 빔)인데 디스크 저장분 있으면 이전 내용 재생 시드(#680). warm 재접속이면 skip.
  if (!buffer && savedBuffers[id]) buffer = savedBuffers[id] + `\r\n\x1b[2m${tm("term.previousSession")}\x1b[0m\r\n`;
  delete savedBuffers[id]; // 재생 1회 소비(중복 방지)
  liveBuffers.set(id, buffer);
  seedSeen(id, buffer); // #1019 붙는 순간의 기존 화면 = 본 것(곧 이어질 resize 재그리기를 새 활동으로 안 봄)
  ensuredIds.add(id); // #864 pty 준비 완료 — launchAgent가 새 탭에 커맨드 주입 전 이걸 대기
  return { ok: true, buffer };
});
// #989 중단 추정 — Claude는 Ctrl+C 중단에 훅을 안 보냄 → 그대로 두면 영원히 working.
// Ctrl+C 입력 후 0.5s 지나 서버에 "그 시각 이후 훅 없으면 중단(알림 없는 done)" 요청.
// Esc는 증거로 안 씀 — Claude TUI에서 오버레이 닫기 등 이동에도 쓰여 구분 불가.
function inferInterrupt(id, data) {
  if (data !== "\x03" || !cwdById.has(id)) return;
  const at = Date.now();
  setTimeout(() => { void postStatus({ cwd: cwdById.get(id), sessionId: id, interruptAt: at }); }, 500);
}
ipcMain.on("terminal:input", (_e, { id, data }) => { termClient.input({ id, data }); try { detectLaunchFromInput(id, data); inferInterrupt(id, data); } catch { /* 감지 실패가 입력 막지 않게 */ } });
// #864 에이전트 직접 실행 — 신원을 실행 기록에 확정하고 pty 셸에 실행 커맨드 주입. 반환 후 탭 아이콘/이름=이 에이전트.
// 새 탭은 렌더러가 Terminal 마운트→ensure까지 시간차가 있어, pty 준비(ensuredIds)를 최대 3s 대기 후 주입.
const ensuredIds = new Set(); // ensure 완료된 세션 id
// #1184 명령 = 카탈로그로 조립 — [env] 실행 명령(경로 지정) + 권한 플래그(permission) + 유저 인자(args). 옛 extraArgs = args.
// #1197 지금 터미널의 셸 이름(fish 문법 분기) — 앞 프로그램이 셸이면 그것, 아니면 로그인 셸
function shellNameFor(id) {
  const p = procById.get(id);
  return String(p && isShellProc(p) ? p : process.env.SHELL || "").replace(/^-/, "").split("/").pop();
}
ipcMain.handle("terminal:launchAgent", async (_e, { id, agent, dark, permission, args, extraArgs, cwd, env, trust }) => {
  if (!id || typeof agent !== "string") return { ok: false, reason: "bad args" };
  if (!agentCatalog.BY_ID.has(agent)) return { ok: false, reason: "unknown agent" };
  const choice = agentCatalog.CHOICES.includes(permission) ? permission : "own";
  // #1110 Crew 넘겨받기 — 카드 작업 폴더에서 실행(절대 경로·존재하는 폴더만, 작은따옴표 이스케이프)
  let cdPrefix = "";
  if (typeof cwd === "string" && cwd) {
    if (/[\r\n\0]/.test(cwd)) return { ok: false, reason: "bad cwd" }; // 줄바꿈·NUL 경로 거부(리뷰)
    try { if (!require("node:path").isAbsolute(cwd) || !require("node:fs").statSync(cwd).isDirectory()) return { ok: false, reason: "bad cwd" }; } catch { return { ok: false, reason: "bad cwd" }; }
    cdPrefix = `cd '${cwd.replace(/'/g, "'\\''")}' && `;
  }
  // claude는 자기 theme(settings.json)으로 diff·프롬프트·링크 색을 truecolor로 찍어 터미널 팔레트가 못 이긴다(#922).
  // 터미널 테마에 맞춰 --settings로 세션 theme만 덮어씀(유저 전역 ~/.claude/settings.json은 안 건드림, auth 유지·병합).
  // 유저 지정 per-agent 추가 인자(#927) — 설정서 렌더러가 전달. 로컬 유저 인자라 그대로(권한 플래그는 카탈로그가 앞에).
  const user = [agent === "claude" && typeof dark === "boolean" ? `--settings '{"theme":"${dark ? "dark" : "light"}"}'` : "", typeof args === "string" ? args : typeof extraArgs === "string" ? extraArgs : ""].map((x) => x.trim()).filter(Boolean).join(" ");
  if (typeof env === "string" && env.length > 64000) return { ok: false, reason: "env too long" }; // 자르면 값 중간이 잘린 채 실행 — 거부(리뷰)
  const cmd = agentCatalog.launchLine(agent, { choice, userArgs: user, cmd: agentCmdOverride(agent), userEnv: typeof env === "string" ? env : "", shell: shellNameFor(id) }); // #1197 유저 환경변수 — 해석·따옴표는 카탈로그가, 셸 이름은 fish 문법 분기용
  // 해설(학습 관찰)로 보내는 출력에서 이 값들을 가림 — 명령이 타이핑되면 에코로 화면 출력에 섞임(리뷰)
  // 에코는 따옴표 이스케이프된 모양으로 찍히니 원문 + 셸·fish 이스케이프 모양 모두(리뷰)
  const secrets = [...new Set(Object.entries(agentCatalog.parseEnv(typeof env === "string" ? env : "")).filter(([, v]) => v.length >= 4).flatMap(([k, v]) => [v, agentCatalog.shq(v).slice(1, -1), agentCatalog.fishVal(k, v).slice(1, -1)]))];
  if (secrets.length) envSecrets.set(id, secrets); else envSecrets.delete(id);
  // #1216 작업 폴더 미리 신뢰(설정 켬이 기본) — Mustard 작업공간 + 메인 폴더를 이미 믿은 레포만, Claude가 "믿나요?"를 안 묻게. 실패하면 원래대로 물어볼 뿐.
  if (trust !== false) await require("./agent-trust.cjs").trustAgentFolder(agent, typeof cwd === "string" && cwd ? cwd : cwdById.get(id), { home: app.getPath("home") }).catch(() => {});
  launchRegistry.set(id, { agent, confirmed: false, at: Date.now() }); // 즉시 신원(아이콘). 부팅 중 셸이어도 유지.
  let ready = false;
  for (let i = 0; i < 60; i++) { if (ensuredIds.has(id)) { ready = true; break; } await new Promise((r) => setTimeout(r, 50)); } // 최대 3s pty 대기
  if (!ready) { launchRegistry.delete(id); return { ok: false, reason: "pty not ready" }; } // 준비 실패 → 신원 취소(오아이콘 방지)
  try { termClient.input({ id, data: cdPrefix + cmd + "\r" }); }
  catch (e) { launchRegistry.delete(id); return { ok: false, reason: String((e && e.message) || e) }; }
  return { ok: true };
});
ipcMain.on("terminal:resize", (_e, { id, cols, rows }) => termClient.resize({ id, cols, rows }));
ipcMain.on("terminal:clear", (_e, { id }) => { // #1449 ⌘K — 데몬·앱 재생 버퍼와 디스크 저장분도 비움(앱 재시작 뒤 되살아나지 않게, 리뷰)
  termClient.clear({ id });
  if (typeof id === "string") { liveBuffers.set(id, ""); delete savedBuffers[id]; }
});
// 세션 끄기 — 설정에서 끌 때는 데몬에 보낸 경우에만 main 상태 정리(연결이 없으면 pty가 살아 있는데 상태만 잊는 일 없게, #1211 리뷰)
function killSession(id, force = false) { if (!termClient.kill({ id }) && !force) return false; liveBuffers.delete(id); delete savedBuffers[id]; cwdById.delete(id); lastScreen.delete(id); updateAwake(); agentSticky.delete(id); launchRegistry.delete(id); inputBuf.delete(id); ensuredIds.delete(id); narrPending.delete(id); lastNarr.delete(id); narrInFlight.delete(id); narrSeeded.delete(id); narrOverflow.delete(id); narrWorkingAt.delete(id); lastDiffHash.delete(id); lastTaskById.delete(id); lastTitleRawById.delete(id); envSecrets.delete(id); workSeenAt.delete(id); return true; }
ipcMain.on("terminal:kill", (_e, { id }) => { killSession(id, true); }); // 탭 닫기 = 데몬이 없어도 앱 쪽 기록은 정리(예전 동작) // 탭 닫기 시 데몬 pty·저장분·상태·실행기록 정리
ipcMain.handle("terminal:kill-session", (_e, { id } = {}) => (typeof id === "string" && id ? killSession(id) : false)); // #1211 설정 > 세션 관리(보냈는지 돌려줌)
// 세션의 실행 중 에이전트 id | null(#803) — 터미널 탭 자동 이름·아이콘용.
// 프로세스명만으론 node 래퍼 CLI(codex 등: 네이티브 자식을 spawn해 foreground pgrp 리더가 "node")를 못 잡아,
// 버퍼 스크레이핑(parseAgentScreen)을 1순위로. 셸이면 종료로 간주(null). 버퍼 미판정이면 프로세스명 폴백.
// 세션 신원 고정(#803) — 한번 에이전트로 잡히면 셸 복귀(종료)까지 그 신원 유지.
// codex는 작업 중 배너가 스크롤아웃되면 버퍼 판정이 흔들려(claude 공유 스피너로 오판정) 탭이 깜빡일 수 있어,
// 최초 판정을 셸 복귀까지 붙들어 안정화. 셸이면 해제해 다음 에이전트를 새로 잡음.
// 탭(agentForId)과 카드(pushScreenState) 두 표면이 공유(#805) — 신원이 표면마다 갈리지 않게.
const agentSticky = new Map(); // id → agent id
// screen(#840): 데몬 list가 실어 준 buffer tail을 "파싱 힌트"로 받음. 활성 세션은 liveBuffers(full/fresh) 우선,
// 비활성(ensure 안 됨)은 screen 힌트로 검출. liveBuffers는 절대 안 건드림 — 16KB tail로 덮으면 스크롤백 영속(#680) 손실.
// 신원 판정은 pushScreenState(카드)와 동일 우선순위(#841): 현재 화면 파싱 > 프로세스명 > sticky(폴백).
// 예전엔 sticky를 파싱보다 먼저 return해서, 이전 세션(예: claude) 신원이 고정되면 새 에이전트(codex)를 켜도
// 탭이 claude로 남았다(카드는 파싱 우선이라 codex로 바뀌어 표면 불일치). 현재 파싱을 우선해 신선한 배너가 stale sticky를 덮게.
function agentForId(id, proc, screen) {
  const ra = registryAgent(id, proc);                          // #864 실행 기록 신원(부팅 중 셸도 유지, 확정 후 종료 시 해제)
  if (ra) { agentSticky.set(id, ra); return ra; }
  if (proc !== undefined && isShellProc(proc)) { agentSticky.delete(id); return null; }
  const parsed = parseAgentScreen(liveBuffers.get(id) ?? screen, lastTitleRawById.get(id));
  if (parsed && parsed.agent) { agentSticky.set(id, parsed.agent); return parsed.agent; } // 현재 화면이 잡은 에이전트 우선
  const procAgent = agentFromProcess(proc);
  if (procAgent) { agentSticky.set(id, procAgent); return procAgent; }
  if (agentSticky.has(id)) return agentSticky.get(id); // 배너 스크롤아웃 등 transient null → 마지막 신원 유지
  return null;
}
// 세션 작업 제목(#970) — OSC 타이틀 요약. 탭 라벨·호버 이름용. 셸이면 "".
// ① parseAgentScreen(16KB tail) task 우선(활성 세션). ② 없으면 lastTaskById(onData 라이브 추적으로 저장된
// 현재 세션 제목 — 유휴에도 유지). 전체버퍼 스캔(extractTask)은 안 씀 — ctrl+c 후 재시작 시 이전 세션 scrollback의
// 옛 타이틀을 주워 오는 세션경계 오염 때문(#970 fix). 셸 복귀/종료 시 lastTaskById를 지워 이전 세션 제목이 안 샘.
function sessionTitleFor(id, proc, screen) {
  if (proc !== undefined && isShellProc(proc)) return "";
  // 라이브 추적값(onData가 잡아 셸 복귀 시 리셋 — 현재 세션 것만) 우선. ctrl+c 재시작 직후 옛 타이틀이 16KB 내
  // 남아 parseAgentScreen이 그걸 주워오는 창(리뷰 🟡)을 막음 — 새 세션 제목이 onData로 잡히면 그게 권위.
  const live = lastTaskById.get(id);
  if (live) return live;
  // 폴백(주로 main 재시작 직후, onData가 이번 실행서 타이틀을 못 본 경우) — parseAgentScreen은 내부적으로 16KB tail만 봄.
  const parsed = parseAgentScreen(liveBuffers.get(id) ?? screen ?? "", lastTitleRawById.get(id));
  return (parsed && parsed.task) ? parsed.task : "";
}
// #1036 옛 터미널 데몬 감지 + 재시작 — 데몬은 앱 재시작에도 살아남아 옛 코드(훅 env 없음 등)로 계속 돎.
// 재시작 = 데몬 종료 후 앱 재실행(새 데몬 스폰). 열린 터미널이 전부 꺼지므로 유저가 버튼으로 결정.
// #1479 로직만 바뀐 거면 daemonStatus가 먼저 다시 읽기로 해결(안내 안 뜸) — 안내는 껍데기가 바뀌었거나 다시 읽기 실패일 때만.
// 패키지 앱: electron-builder가 extraResources로 뺀 파일은 app/electron/에서 빠짐(데몬용 resources/electron/에만) → 거기서 읽음.
const { DAEMON_VERSION, HOST_VERSION = 0 } = require(app.isPackaged ? join(process.resourcesPath, "electron", "daemon-version.cjs") : "./daemon-version.cjs");
async function daemonStatus() {
  const sessions = await termClient.list().catch(() => []);
  const info = termClient.info?.() || null;
  if (!info) return { outdated: false, sessions: sessions.length }; // 연결 못 함 — 판단 보류
  let pid = info.pid;
  if (!pid && sessions.length) { const pmap = await ppidMap(); pid = pmap.get(Number(sessions[0].pid)) || 0; } // 옛 데몬은 pid를 안 줌 → 셸의 부모
  // #1479 껍데기는 그대로고 로직만 옛것이면 다시 읽기(터미널 유지) — 앱 실행마다 한 번만 시도, 실패면 지금처럼 안내
  // 진행 중이면 같은 약속을 기다림(그사이 다른 호출이 "옛것"으로 보고 재시작해 버리지 않게, 리뷰)
  if (info.version < DAEMON_VERSION && HOST_VERSION && (info.host || 0) >= HOST_VERSION) {
    const r = await (daemonReloadP ??= termClient.reload().then((x) => { if (!x.ok) console.warn("[term-daemon] 다시 읽기 실패:", x.reason); return x; }));
    if (r.ok && r.version >= DAEMON_VERSION) return { outdated: false, version: r.version, pid, sessions: sessions.length };
  }
  return { outdated: info.version < DAEMON_VERSION, version: info.version, pid, sessions: sessions.length };
}
let daemonReloadP = null;
ipcMain.handle("daemon:status", async () => { const s = await daemonStatus(); return { outdated: s.outdated, sessions: s.sessions }; });
// 데몬 pid 확인 — 셸의 부모 추측은 pid 재사용 등으로 틀릴 수 있어, 실제로 terminal-daemon 프로세스인지 확인(#1036 리뷰).
async function isDaemonPid(pid) {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return false;
  if (process.platform === "win32") return true; // ps 없음 — 셸 부모 추측을 믿음(#1036 재리뷰: 예전 동작 유지)
  try { const { stdout } = await execFileP("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8", timeout: 3000 }); return /terminal-daemon/.test(stdout); } catch { return false; }
}
// 세션이 없어 셸 부모로 못 찾으면 소켓을 연 프로세스로.
async function daemonPidBySock() {
  try { const { stdout } = await execFileP("lsof", ["-t", termSock], { encoding: "utf8", timeout: 3000 }); for (const l of stdout.split("\n")) { const p = Number(l.trim()); if (p !== process.pid && await isDaemonPid(p)) return p; } } catch { /* 없음 */ }
  return 0;
}
ipcMain.handle("daemon:restart", async () => {
  const s = await daemonStatus();
  const pid = (await isDaemonPid(s.pid)) ? s.pid : await daemonPidBySock();
  if (!pid) return { ok: false, reason: "no daemon pid" };
  // SIGKILL — 데몬은 앱 종료에 살아남으려고 SIGTERM을 무시함(#682). 소켓 파일은 새 데몬이 시작 때 지움.
  try { process.kill(pid, "SIGKILL"); } catch (e) { return { ok: false, reason: String(e?.message || e) }; }
  app.relaunch(); // 새 앱이 뜨면서 새 버전 데몬을 스폰
  // app.quit — before-quit에서 standalone 서버를 끔. app.exit는 그걸 건너뛰어 서버가 59720을 물고 남고,
  // 새 앱이 다른 포트로 떠서 저장된 탭·설정이 안 보였음(실측, 포트=origin=저장소).
  setTimeout(() => app.quit(), 300);
  return { ok: true };
});
// #1503 처음 설정의 설치·로그인 터미널 — 에이전트 작업이 아니므로 목록·집계·알림·받을 곳에서 뺌. 그 화면(opts.setup)과 설정 > 세션 관리(strict, 남은 걸 끌 수 있게)만 봄
function isSetupTerm(id) { return String(id).startsWith("setup:"); }
ipcMain.handle("terminal:list", async (_e, opts) => {
  const ss = await termClient.list({ strict: !!opts?.strict }); // 세션 목록(#764) — 레포탭 호버 카드 + 탭 이름(#803) + 세션 제목(#970). strict(#1211 설정 세션 관리)면 조회 실패 = null
  if (!ss) return null;
  // 비활성 탭도 검출: 데몬 screen(buffer tail)을 힌트로 agentForId에 전달(#836/#840). screen은 검출용, 렌더러 미전송(누출 방지).
  return ss.filter((s) => opts?.strict || isSetupTerm(s.id) === !!opts?.setup).map(({ screen, ...s }) => ({ ...s, agent: agentForId(s.id, s.process, screen), sessionTitle: sessionTitleFor(s.id, s.process, screen) }));
});

// 인앱 브라우저 피드백 → 에이전트 터미널(#1037 리뷰). 페이지 글이 들어가므로 **지금 포그라운드가 셸이면 절대 안 보냄**
// (에이전트가 죽고 zsh로 돌아왔는데 신원만 남은 경우 → 붙여넣기+Enter가 셸 명령으로 실행됨). 판단은 main이 직전에.
// 이 레포 탭의 에이전트 세션(셸 아님·에이전트로 판정) — 보내기와 받을 곳 목록(#1372)이 같은 판정을 씀
function liveAgents(cwd, ids) {
  const root = String(cwd || "").replace(/\/+$/, "");
  const allow = Array.isArray(ids) ? new Set(ids.filter((x) => typeof x === "string")) : null; // #1211 이 레포 탭의 세션만(닫힌 레포 세션 제외)
  return async () => (await termClient.list()).filter((s) => {
    const c = String(s.cwd || "").replace(/\/+$/, "");
    return root && !isSetupTerm(s.id) && (c === root || c.startsWith(root + "/")) && (!allow || allow.has(s.id)) && s.process !== undefined && !isShellProc(s.process) && agentForId(s.id, s.process, s.screen);
  });
}
// #1372 받을 곳 고르기 — 보낼 수 있는 터미널 에이전트(이름은 렌더러가 탭 이름으로). 실제 보낼 땐 send-to-agent가 다시 확인
ipcMain.handle("browser:agent-targets", async (_e, { cwd, ids } = {}) => {
  try { return { ok: true, list: (await liveAgents(cwd, ids)()).map((s) => ({ id: s.id, agent: agentForId(s.id, s.process, s.screen), title: sessionTitleFor(s.id, s.process, s.screen) })) }; }
  catch { return { ok: false, list: [] }; }
});
ipcMain.handle("browser:send-to-agent", async (_e, { cwd, preferId, ids, text, exact } = {}) => {
  const root = String(cwd || "").replace(/\/+$/, "");
  if (!root || typeof text !== "string" || !text.trim()) return { ok: false, reason: "bad-args" };
  const live = liveAgents(root, ids);
  let ss;
  try { ss = await live(); } catch { return { ok: false, reason: "error" }; } // 데몬·목록 실패는 "터미널 없음"과 구분(#1129 리뷰)
  const target = ss.find((s) => s.id === preferId) ?? (exact ? undefined : ss[0]); // #1372 고른 탭이면 그 탭만 — 그새 사라졌으면 다른 탭으로 새지 않음
  if (!target) return { ok: false, reason: "no-agent" };
  const r = await pasteToAgent(target.id, text, async () => (await live()).some((s) => s.id === target.id) || ((await sessionKind(target.id)) === "shell" ? "shell" : false));
  return r.reason === "kept" ? { ok: false, reason: "no-agent" } : r; // 브라우저 쪽 응답은 예전 그대로
});
// 세션 맨 앞 프로그램 — 없음·모름(이름 못 읽음)·셸·그 밖(셸 아님). 셸 아님 = 에이전트라는 뜻은 아님(dev 서버도) → Enter 판단은 호출부의 사전 확인과 함께
// 인앱 브라우저 보내기는 Enter를 화면 판정(live)이 에이전트라고 할 때만 침 — 셸이 아닌 아무 프로그램(dev 서버 등)에 Enter가 가지 않게(리뷰 제안 안 받음)
async function sessionKind(id) {
  const ss = await termClient.list({ strict: true }); // 목록을 못 받으면 null — "끝남"과 "모름"을 구분(빈 배열로 받으면 살아 있는 세션을 끝났다고 봄, 리뷰)
  if (!ss) return "unknown";
  const s = ss.find((x) => x.id === id);
  return !s ? "gone" : !s.process ? "unknown" : isShellProc(s.process) ? "shell" : "agent"; // 데몬은 이름을 못 읽으면 ""를 줌 → 모름(리뷰)
}
// 붙여넣기 + Enter. stillAgent() = Enter 직전 확인: true(에이전트) → Enter, "shell"(셸로 바뀐 게 확실) → Ctrl-U로 입력 줄을 비움
// (안 비우면 붙인 글이 셸 입력 줄에 남아 다음 Enter에 명령으로 실행됨), 그 밖(없음·모름·확인 실패) → 키를 안 보냄(쓰던 글을 지우지 않게).
async function pasteToAgent(id, text, stillAgent) {
  const body = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, ""); // ESC·C1(U+0080~009F, CSI 등) 제거(#1169 리뷰)(붙여넣기 조기 종료 방지) — 렌더러도 하지만 신뢰 경계라 한 번 더
  termClient.input({ id, data: `\x1b[200~${body}\x1b[201~` });
  await new Promise((r) => setTimeout(r, 150)); // TUI가 붙여넣기를 다 받은 뒤 Enter
  let still;
  try { still = await stillAgent(); } catch { return { ok: false, reason: "kept" }; } // 이미 붙임 — 확인만 실패(글은 남아 있음)
  if (still === "shell") { termClient.input({ id, data: "\x15" }); return { ok: false, reason: "no-agent" }; }
  if (still !== true) return { ok: false, reason: "kept" }; // 붙인 글이 입력칸에 남음(Enter도 지우기도 안 함) — 다시 붙이라고 하면 두 번 들어감
  termClient.input({ id, data: "\r" });
  return { ok: true, id };
}

// #1194 빠른 명령(셸) — 그 터미널의 맨 앞 프로그램이 셸일 때만 입력(에이전트 화면·dev 서버 등에 명령이 새지 않게, 리뷰). 이 레포 터미널만.
ipcMain.handle("terminal:shell-input", async (_e, { id, cwd, data } = {}) => {
  const root = String(cwd || "").replace(/\/+$/, "");
  if (!root || typeof id !== "string" || typeof data !== "string" || !data) return { ok: false, reason: "bad-args" };
  let s;
  try { s = (await termClient.list()).find((x) => x.id === id); } catch { return { ok: false, reason: "error" }; }
  const c = String(s?.cwd || "").replace(/\/+$/, "");
  if (!s || !(c === root || c.startsWith(root + "/"))) return { ok: false, reason: "no-terminal" };
  if (s.process === undefined || !isShellProc(s.process)) return { ok: false, reason: "busy" };
  // 여러 줄(한 번에 붙여넣기)은 붙여넣기 모드를 아는 셸만 — sh·dash 등은 줄마다 바로 실행되니 거절(리뷰). tmux·screen도 거절 — 안쪽 셸이 무엇인지 몰라 줄마다 실행될 수 있음(리뷰, 한 줄은 그대로 됨)
  if (data.includes("\x1b[200~") && !/^(zsh|bash|fish)$/.test(String(s.process).trim().toLowerCase().replace(/^-+/, ""))) return { ok: false, reason: "multiline" };
  termClient.input({ id, data });
  return { ok: true, id };
});

// ── 포트 패널(#880) — 워크스페이스가 띄운 dev 서버 리스닝 포트 감지. lsof(포트+PID)+세션PID+ps(ppid) 귀속.
const LOCAL_ADDRS = /^(127\.0\.0\.1|::1|\*|0\.0\.0\.0|localhost)$/i;
// lsof로 리스닝(LISTEN) TCP 포트+PID 목록. localhost만. 실패 시 [](패널만 비어 안전).
async function listeningPorts() {
  try {
    const { stdout } = await execFileP("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"], { encoding: "utf8", timeout: 4000, maxBuffer: 4_000_000 });
    const out = [];
    for (const line of stdout.split("\n").slice(1)) { // 첫 줄 헤더
      const parts = line.trim().split(/\s+/);
      if (parts.length < 2) continue;
      const cmd = parts[0], pid = Number(parts[1]);
      if (!Number.isInteger(pid)) continue;
      const nameTok = line.replace(/\s+\(LISTEN\)\s*$/, "").trim().split(/\s+/).pop() || ""; // NAME 열(예: 127.0.0.1:3000)
      const ci = nameTok.lastIndexOf(":");
      if (ci < 0) continue;
      const addr = nameTok.slice(0, ci).replace(/^\[|\]$/g, ""), port = Number(nameTok.slice(ci + 1));
      if (!Number.isInteger(port) || !LOCAL_ADDRS.test(addr)) continue;
      out.push({ cmd, pid, port });
    }
    return out;
  } catch { return []; } // lsof 없음(win)·타임아웃 등
}
// pid→ppid 맵(ps 한 번).
async function ppidMap() {
  try {
    const { stdout } = await execFileP("ps", ["-eo", "pid=,ppid="], { encoding: "utf8", timeout: 4000, maxBuffer: 4_000_000 });
    const m = new Map();
    for (const line of stdout.split("\n")) {
      const t = line.trim().split(/\s+/);
      if (t.length >= 2) { const p = Number(t[0]), pp = Number(t[1]); if (Number.isInteger(p) && Number.isInteger(pp)) m.set(p, pp); }
    }
    return m;
  } catch { return new Map(); }
}
// pid의 부모 체인에 sessionPids 중 하나가 있으면 true(방문 set·최대 뎁스로 루프 방지).
function descendsFrom(pid, sessionPids, pmap) {
  let cur = pid, depth = 0; const seen = new Set();
  while (Number.isInteger(cur) && cur > 1 && depth < 40 && !seen.has(cur)) {
    if (sessionPids.has(cur)) return true;
    seen.add(cur); cur = pmap.get(cur); depth++;
  }
  return false;
}
async function listPorts(cwd) {
  if (!cwd) return [];
  const nc = String(cwd).replace(/\/+$/, "");
  let sessions;
  try { sessions = await termClient.list(); } catch { return []; }
  // 이 워크스페이스 cwd(또는 하위)서 뜬 세션들의 pty pid — dev 서버는 이 pid의 자손.
  const sessionPids = new Set(
    sessions
      .filter((s) => { const c = String(s.cwd || "").replace(/\/+$/, ""); return c === nc || c.startsWith(nc + "/"); })
      .map((s) => Number(s.pid)).filter(Number.isInteger),
  );
  if (sessionPids.size === 0) return [];
  const [ports, pmap] = await Promise.all([listeningPorts(), ppidMap()]);
  const seen = new Set(); const out = [];
  for (const p of ports) {
    if (seen.has(p.port)) continue;
    if (descendsFrom(p.pid, sessionPids, pmap)) { seen.add(p.port); out.push(p); }
  }
  return out.sort((a, b) => a.port - b.port);
}
ipcMain.handle("ports:list", (_e, cwd) => listPorts(cwd));
ipcMain.handle("ports:open", (_e, port) => {
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return { ok: false };
  void shell.openExternal(`http://localhost:${n}`); // 앱 내부 창 아니라 기본 브라우저로(devtools·확장 위해)
  return { ok: true };
});

// 단일 인스턴스.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  // #1027 앱 메뉴 직접 구성 — Electron 기본 메뉴엔 ⌘W(창 닫기=앱 꺼짐)·⌘R(새로고침)·⌘+/−(설정과 따로 노는 확대)가 숨어 있어
// 렌더러 단축키(⌘W 터미널 탭 닫기·⌘=/− 터미널 글자 크기)와 충돌. 입력창에 꼭 필요한 편집(⌘C/V/Z/A)·앱(숨기기·종료)·창(최소화)만 남김.
function selectAllScoped() {
  const wc = webContents.getFocusedWebContents();
  if (!wc) return;
  const js = `(() => { const a = document.activeElement; const el = a && a.closest ? a.closest("[data-select-all]") : null; if (!el) return false;
    const r = document.createRange(); r.selectNodeContents(el.firstElementChild || el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return true; })()`;
  wc.executeJavaScript(js, true).then((done) => { if (!done) wc.selectAll(); }).catch(() => wc.selectAll());
}
// #1358 "완전히 종료" — 채팅 AI 서버까지 끄고(우리 데몬 확인 뒤) 앱 종료
let quitAsking = false, quitting = false;
app.on("before-quit", () => { quitting = true; });
async function quitAll() {
  if (quitAsking || quitCompletely) return;
  // #1509 채팅이 일하는 중이면 먼저 물음. 보통 종료(⌘Q)는 작업이 계속 돌아서 안 물음 — before-quit에서 막으면 다른 정리(서버 끄기 등)는 이미 돌아 반쪽 앱이 됨
  quitAsking = true;
  try {
    const working = await snaBusy(app.getPath("userData"));
    if (quitting) return; // 알아보는 사이 보통 종료(⌘Q)를 누름 — 그쪽대로(작업은 계속)
    if (working) {
      const o = { type: "warning", message: tm("quit.title"), detail: tm("quit.detail"), buttons: [tm("quit.go"), tm("quit.cancel")], defaultId: 1, cancelId: 1 };
      if ((await (win ? dialog.showMessageBox(win, o) : dialog.showMessageBox(o))).response !== 0 || quitting) return;
    }
  } finally { quitAsking = false; }
  quitCompletely = true;
  // #1535 채팅 서버를 끄기 전에 쓰던 답을 저장 — 못 해도 종료는 그대로(다음에 켤 때 멈춤 표시만 붙음)
  if (appBase) try {
    const r = await fetch(`${appBase}/api/chat/quit`, { method: "POST", headers: { Cookie: `mustard_ui=${UI_TOKEN}`, "Content-Type": "application/json" }, body: "{}", signal: AbortSignal.timeout(2000) }); // 쿠키 없으면 설치된 앱에서 403(리뷰)
    if (!r.ok) console.error("[quit] 쓰던 답 저장 실패", r.status);
  } catch (e) { console.error("[quit] 쓰던 답 저장 실패", e?.message || e); }
  try { await stopSnaDaemon(app.getPath("userData")); } catch { /* ignore */ }
  app.quit();
}
function installAppMenu() {
  const mac = process.platform === "darwin";
  const template = [
    // #1358 "완전히 종료" — 보통 종료는 채팅 AI 서버를 남겨 작업을 계속, 이건 그것까지 끔
    ...(mac ? [{ role: "appMenu", submenu: [
      { role: "about" }, { type: "separator" }, { role: "services" }, { type: "separator" },
      { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" },
      { label: "Quit Completely (stop chat agents)", accelerator: "Alt+Cmd+Q", click: () => quitAll() },
      { role: "quit" },
    ] }] : [{ label: "File", submenu: [{ label: "Quit Completely (stop chat agents)", click: () => quitAll() }, { role: "quit" }] }]),
    // #1324 편집 메뉴를 직접 — "전체 선택"(⌘A)만 바꿈: 포커스가 [data-select-all] 영역(코드 탭) 안이면 그 내용만, 아니면 기존 전체 선택.
    // macOS는 메뉴 단축키가 화면 키 처리보다 먼저라 화면에서 막을 수 없음(리뷰). 입력창·터미널·인앱 브라우저는 그대로 selectAll.
    { label: "Edit", submenu: [
      { role: "undo" }, { role: "redo" }, { type: "separator" },
      { role: "cut" }, { role: "copy" }, { role: "paste" }, ...(mac ? [{ role: "pasteAndMatchStyle" }] : []), { role: "delete" },
      { label: "Select All", accelerator: "CmdOrCtrl+A", click: () => selectAllScoped() },
      ...(mac ? [{ type: "separator" }, { label: "Speech", submenu: [{ role: "startSpeaking" }, { role: "stopSpeaking" }] }] : []), // editMenu 역할에 있던 말하기 유지
    ] },
    { label: "View", submenu: [{ role: "toggleDevTools" }] }, // ⌥⌘I — 단축키 충돌 없음, 디버깅용
    { label: "Window", submenu: [{ role: "minimize" }, ...(mac ? [{ role: "zoom" }, { type: "separator" }, { role: "front" }] : [])] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
app.whenReady().then(installAppMenu).catch(() => {});
installBrowserGuestPolicy(app); // #1034 모든 창의 <webview> 보안·정책
app.whenReady().then(boot).catch((e) => { console.error("[electron] boot failed", e); app.quit(); });
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) boot(); });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
  app.on("before-quit", () => {
    try { stopAllWatchers(); } catch { /* ignore */ } // 레포 워처 정리(#739)
    try { persistBuffers(); } catch { /* ignore */ } // 터미널 스크롤백 저장(#680)
    // #1068 정상 종료 = 마지막 생존 시각을 지금으로 → 다음 실행이 "끈 뒤"만 꺼진 구간으로 봄(이미 캐치업된 마지막 작업 재생 X)
    try { const d = process.env.MUSTARD_STREAM_DIR || require("node:path").join(require("node:os").homedir(), ".nunopi", "stream"); require("node:fs").mkdirSync(d, { recursive: true }); require("node:fs").writeFileSync(require("node:path").join(d, "alive.json"), JSON.stringify({ ts: Date.now() })); } catch { /* ignore */ }
    try { serverProc?.kill(); } catch { /* ignore */ }
    // #1358 채팅 AI 서버(SNA)는 안 끔 — 시켜 둔 채팅 작업이 계속 돎. "앱 없음"만 표시(데몬이 일 없으면 30분 뒤 스스로 끔). "완전히 종료"만 데몬까지 끔.
    if (!quitCompletely) { try { detachSnaDaemon(app.getPath("userData")); } catch { /* ignore */ } } // 완전히 종료면 quitAll이 이미 끔
    // 터미널 데몬은 안 죽임 — 세션(프로세스) 생존(#682). 유휴 reap로만 종료.
  });
}
