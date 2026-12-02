// Claude·Codex 구독 사용 한도 조회 결과(#735) — main의 provider-usage.cjs가 반환하는 형태.
export type UsageWindow = {
  usedPercent: number; // 0-100
  windowMinutes: number; // 300(5h) | 10080(7d) | 43200(30d)
  resetsAt: number | null; // unix ms
  resetLabel: string | null; // "2:30 PM" | "Thu 2:30 PM"
};

export type ProviderUsage = {
  provider: "claude" | "codex" | "grok";
  status: "ok" | "unavailable" | "error"; // unavailable=크레덴셜 없음(로그인 안 함), error=네트워크/서버
  session?: UsageWindow | null;
  weekly?: UsageWindow | null;
  monthly?: UsageWindow | null; // Grok 월간 예산 윈도우(43200분) — 크레딧% 없는 통합빌링 계정
  fableWeekly?: UsageWindow | null; // Claude 전용
  needsRefresh?: boolean; // Grok 전용 — 토큰 stale = "터미널서 grok 한번 돌려 갱신"(재로그인 아님)
  signedIn?: boolean;     // Grok 전용 — 로그인은 됐으나 노출할 한도 없음(무료 계정). "로그인 안 됨"과 구분
  stale?: boolean;        // #1444 지금 못 불러와 마지막 성공 값을 보여 줌(429·5xx·네트워크)
  code?: string;          // #1444 실패 이유(http-429·network·shape·cooling 등) — 화면에 작게
  keys?: string[];        // #1444 code=shape일 때 응답 맨 위 칸 이름(값 없음) — 응답 모양이 바뀌었는지 보려고
};

// grok?는 옵셔널 — 앱 재시작 전 옛 main(#874 이전)은 claude/codex만 반환. 소비부는 data.grok 존재 확인 필수.
export type ProviderUsageResult = { claude: ProviderUsage; codex: ProviderUsage; grok?: ProviderUsage };
