// MCP 서버 더하기 칸 → 정의(#1517). 명령은 따옴표를 알아보는 띄어쓰기 나누기만 — 셸이 아니라 변수·파이프는 안 풂.
export function splitCommand(s: string): string[] {
  const out: string[] = [];
  let cur = "", q = "", has = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && q !== "'" && i + 1 < s.length) { cur += s[++i]; has = true; }
    else if (q) { if (c === q) q = ""; else cur += c; }
    else if (c === '"' || c === "'") { q = c; has = true; }
    else if (/\s/.test(c)) { if (has) out.push(cur); cur = ""; has = false; }
    else { cur += c; has = true; }
  }
  if (q) throw new Error("bad command"); // 안 닫힌 따옴표
  if (has) out.push(cur);
  return out;
}
// 한 줄에 하나 — sep 앞이 이름. 모양이 아니면 오류(말없이 빠뜨리지 않게)
export function pairs(text: string, sep: "=" | ":"): Record<string, string> {
  return Object.fromEntries(text.split("\n").filter((l) => l.trim()).map((l) => {
    const i = l.indexOf(sep);
    if (i < 1) throw new Error("bad value");
    return [l.slice(0, i).trim(), sep === ":" ? l.slice(i + 1).trim() : l.slice(i + 1)];
  }));
}
