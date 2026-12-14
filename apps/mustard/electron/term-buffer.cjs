// 터미널 데몬 재생 버퍼 자르기(#1449) — 데몬이 require(electron-builder.yml extraResources에도 있어야 함).
// 앞을 잘라 낸 재생 버퍼는 다음 줄바꿈 뒤부터(없으면 다음 ESC부터) — 색·커서 명령(ESC [ …m)이나 이모지 반쪽이
// 다시 붙을 때 첫 줄에 "2;41;31m" 같은 글자로 찍히지 않게(#1449). 4KB 안에 경계가 없으면 서로게이트 반쪽만 뗌.
function trimBuffer(b, max = 200_000) {
  if (b.length <= max) return b;
  let t = b.slice(-max);
  const nl = t.indexOf("\n");
  if (nl >= 0 && nl < 4096) return t.slice(nl + 1);
  const esc = t.indexOf("\x1b");
  if (esc >= 0 && esc < 4096) return t.slice(esc);
  const c = t.charCodeAt(0);
  return c >= 0xdc00 && c <= 0xdfff ? t.slice(1) : t;
}

module.exports = { trimBuffer };
