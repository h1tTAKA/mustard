"use client";

// 홈 엔트리(#896/#902). 첫 실행이면 온보딩, 그 다음 nunopiEnabled로 학습 홈 vs 워크스페이스 전용 홈 분기.
// 학습 홈은 React.lazy 동적 로드 → nunopi off(Mustard-only) 경로는 학습 청크를 안 싣는다.
// onboarded 판정은 client 마운트 후(localStorage) — SSR 하이드레이션 불일치 방지(null=미확정→배경).
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { OPEN_SETUP_EVENT } from "@mustard/core";
import { isNunopiEnabled } from "@/lib/product";
import WorkspaceOnlyHome from "./WorkspaceOnlyHome";
import Onboarding from "./Onboarding";
import BrowserWindowView from "./BrowserWindowView";

const LearningHome = lazy(() => import("./LearningHome"));
const SPLASH = <div className="h-full w-full bg-white dark:bg-zinc-950" />;

export default function Home() {
  const [onboarded, setOnboarded] = useState<boolean | null>(null);
  const [browserWin, setBrowserWin] = useState<{ url: string; repo: string; devtools: boolean } | null>(null); // #1034 분리 브라우저 창
  const opener = useRef<HTMLElement | null>(null); // 닫으면 열었던 버튼으로 포커스
  const [setup, setSetup] = useState(false); // #1503 설정·시작 화면에서 처음 설정 다시 열기
  useEffect(() => {
    const on = () => { opener.current = document.activeElement as HTMLElement | null; setSetup(true); };
    window.addEventListener(OPEN_SETUP_EVENT, on);
    return () => window.removeEventListener(OPEN_SETUP_EVENT, on);
  }, []);
  useEffect(() => {
    let done = true; // localStorage 불가 환경이면 온보딩 스킵(true)
    try { done = localStorage.getItem("mustard:onboarded") === "1"; } catch { /* keep true */ }
    // client 마운트 후 1회 판정 — SSR 하이드레이션 불일치 회피용 의도된 set-state-in-effect.
    const q = new URLSearchParams(window.location.search);
    /* eslint-disable react-hooks/set-state-in-effect */
    if (q.get("win") === "browser") setBrowserWin({ url: q.get("url") || "", repo: q.get("repo") || "", devtools: q.get("devtools") === "1" });
    setOnboarded(done);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  if (browserWin) return <BrowserWindowView url={browserWin.url} repo={browserWin.repo} devtools={browserWin.devtools} />;
  if (onboarded === null) return SPLASH;                 // client 마운트 전 — 깜빡임 방지
  if (!onboarded) return <Onboarding onDone={() => setOnboarded(true)} />;
  return (<>
    {/* 다시 연 설정(#1503)은 위에 덮음 — 홈을 내리지 않아 터미널·쓰던 글이 그대로 */}
    <div className="contents" inert={setup}>
      {!isNunopiEnabled() ? <WorkspaceOnlyHome /> : <Suspense fallback={SPLASH}><LearningHome /></Suspense>}
    </div>
    {setup && <Onboarding reopen onDone={() => { setSetup(false); requestAnimationFrame(() => opener.current?.focus()); }} />}
  </>);
}
