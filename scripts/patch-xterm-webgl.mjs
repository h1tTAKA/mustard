// #1449 @xterm/addon-webgl 글꼴 문자열 앞 공백 떼기 — npm install 뒤(postinstall) 자동 실행.
// Electron 43.8.8부터 canvas 글꼴 문자열이 공백으로 시작하면 거부함. WebGL 글자 그림판은 `${기울임} ${굵기} ${크기}px ${글꼴}`로 만들어
// 기울임이 아니면 앞이 공백 → 글자가 전부 10px 기본 글꼴로 그려짐. xterm 본체처럼 .trim()을 붙임.
// 한계: addon-webgl이 고친 버전을 내면(0.20+) 이 파일과 postinstall 줄을 지울 것.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// `…${…fontSize…}px ${…fontFamily}` 템플릿 — 뒤에 이미 .trim()이 있으면 건너뜀
const RE = /(`[^`]*\$\{[^}`]*fontSize[^}`]*\}px \$\{[^}`]*fontFamily\}`)(?!\.trim\(\))/g;

// 고친 결과 — 이미 고쳤으면 그대로. 고칠 자리도 고친 자리도 없으면 null(버전이 바뀌어 모양이 달라짐 — 확인할 것)
export function patch(src) {
  const n = [...src.matchAll(RE)].length;
  if (!n) return src.includes("fontFamily}`.trim()") ? src : null;
  return src.replace(RE, "$1.trim()");
}

// 못 찾은 파일 수를 돌려줌 — postinstall은 경고만, 패키징(--strict)은 실패(버전이 바뀌어 글자 깨짐이 몰래 돌아오지 않게, 리뷰)
export function run(lib) {
  let missed = 0;
  for (const f of ["addon-webgl.js", "addon-webgl.mjs"]) {
    const p = join(lib, f);
    if (!existsSync(p)) continue;
    const src = readFileSync(p, "utf8");
    const out = patch(src);
    if (out === null) { missed++; console.warn(`[patch-xterm-webgl] 고칠 자리를 못 찾음: ${p} — addon-webgl 버전이 바뀌었으면 이 패치를 확인`); continue; }
    if (out !== src) writeFileSync(p, out);
  }
  return missed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  let missed = 0;
  for (const d of [join(root, "apps", "mustard"), root]) { // 워크스페이스 설치는 보통 루트로 올라감
    const lib = join(d, "node_modules", "@xterm", "addon-webgl", "lib");
    if (existsSync(lib)) missed += run(lib);
  }
  if (missed && process.argv.includes("--strict")) process.exit(1);
}
