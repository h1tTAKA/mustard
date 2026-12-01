// Next.js가 서버 부팅 시 1회 호출하는 훅. 에이전트 런타임 서버를 미리 띄워
// 첫 분석 지연을 없앤다. 부팅 실패해도 앱은 정상 기동(런타임 사용 시점 에러는 별도 처리).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return; // edge/브라우저 런타임 제외
  // #1161 앱 화면 비밀값 — main이 전용 파이프(fd)로 줌(env는 ps로 보일 수 있음, 리뷰). 서버 메모리에만 두고 파이프는 닫음.
  //  못 읽으면 ""(crossSite가 Crew 변경을 전부 막음 — 비밀값 없이 열리지 않게).
  const fdEnv = process.env.MUSTARD_UI_TOKEN_FD;
  if (fdEnv) {
    let t = "";
    try { const fs = await import("node:fs"); const fd = Number(fdEnv); t = fs.readFileSync(fd, "utf8").trim(); fs.closeSync(fd); } catch (e) { console.error("[crew] app token read failed:", e); }
    (globalThis as { __mustardUiToken?: string }).__mustardUiToken = t;
    delete process.env.MUSTARD_UI_TOKEN_FD;
  }
  // #1406 봇 자동화 실행기 — 레포·화면을 안 열어도 앱이 켜져 있으면 돎
  try { (await import("@/lib/crew/crewBotScheduler")).startBotScheduler(); } catch (e) { console.error("[bots] scheduler start failed:", e); }
  // 외부 런타임 서버(일렉트론 main 소유)면 임베드 스킵 — SnaClient가 SNA_BASE_URL로 연결.
  if (process.env.SNA_BASE_URL) { console.log("[sna] external runtime — skip embed"); void killIdleDefault(); return; }
  try {
    const { getSnaServer } = await import("@mustard/core/sna/server");
    const sna = await getSnaServer();
    console.log("[sna] embedded runtime ready on", sna.port);
    void killIdleDefault();
  } catch (e) {
    console.error("[sna] embedded runtime boot failed:", e);
  }
}

// #1228 SNA 서버는 켜질 때 "default" 세션 claude(약 300MB, MCP 자식 포함)를 무조건 띄우는데 우리는 안 씀
// (해설·질문 = runOnce 새 세션, Crew = sessions.create) → 부팅 직후 끔(뜨는 건 못 막음 — 기동 순간만 있다가 사라짐). 세션은 남고 자동 재시작 없음.
// 기다리지 않음 — SNA가 멈춰 응답이 없어도 Next 부팅(→ 앱 창)이 막히지 않게(리뷰).
// default 세션을 쓰는 기능을 만들면 이 끄기를 빼야 함.
async function killIdleDefault() {
  try {
    const { getSnaClient } = await import("@mustard/core/sna");
    const r = await (await getSnaClient()).agent.kill("default");
    console.log("[sna] idle default session:", r.status);
  } catch (e) {
    console.warn("[sna] idle default kill failed:", e instanceof Error ? e.message : e);
  }
}
