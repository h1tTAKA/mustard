// 에이전트에게 맡기기엔 너무 넓거나 민감한 폴더(/ · 홈과 그 위 · 시스템 · ~/Library · 홈의 숨김 폴더) — 레포 대화·넘기기·봇 기본 레포가 같이 씀. r = 실제 경로(링크를 푼 것).
import { realpathSync } from "node:fs";
import { homedir } from "node:os";

const SYSTEM = ["/bin", "/sbin", "/usr", "/etc", "/var", "/tmp", "/private", "/opt", "/System", "/Library", "/Applications", "/cores", "/dev"];
export function tooBroad(r: string): boolean { // #1442 넘기기 라우트도 씀
  const home = realpathSync.native(homedir());
  if (r === "/" || r === home || home.startsWith(`${r}/`)) return true;
  if (SYSTEM.some((d) => r === d || r.startsWith(`${d}/`))) return true;
  if (r === `${home}/Library` || r.startsWith(`${home}/Library/`)) return true; // 키체인·메일·앱 데이터(리뷰)
  return r.startsWith(`${home}/`) && r.slice(home.length + 1).split("/")[0].startsWith(".");
}
