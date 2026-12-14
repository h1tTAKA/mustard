// #1459 파일 이름·내용 검색 — 화면·서버 공용(파일 시스템 안 씀)

// 이름 — 띄어쓰기로 나눈 말이 전부 경로에 있으면(대소문자 무시). 파일 이름에 든 것을 앞에, 그다음 짧은 경로.
// lower = 미리 소문자로 바꾼 같은 목록(있으면 다시 안 바꿈)
export function nameMatches(files: string[], q: string, max = 50, lower?: string[]): string[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hit: { f: string; base: boolean }[] = [];
  for (let k = 0; k < files.length; k++) {
    const f = files[k], lf = lower?.[k] ?? f.toLowerCase();
    if (!terms.every((t) => lf.includes(t))) continue;
    const base = lf.slice(lf.lastIndexOf("/") + 1);
    hit.push({ f, base: terms.some((t) => base.includes(t)) });
  }
  hit.sort((a, b) => Number(b.base) - Number(a.base) || a.f.length - b.f.length || (a.f < b.f ? -1 : a.f > b.f ? 1 : 0)); // 가벼운 비교(localeCompare는 5만 개에 느림, 리뷰)
  return hit.slice(0, max).map((x) => x.f);
}

export type ContentHit = { file: string; line: number; text: string };
// `git grep -z -n` 한 줄 = "파일\0줄번호\0내용" (파일 이름에 :가 있어도 안전). 긴 줄은 찾은 곳 둘레만.
export function parseGrepLine(rec: string, q: string, width = 160): ContentHit | null {
  const a = rec.indexOf("\0"), b = a < 0 ? -1 : rec.indexOf("\0", a + 1);
  if (a < 0 || b < 0) return null;
  const line = Number(rec.slice(a + 1, b));
  if (!Number.isInteger(line) || line < 1) return null;
  let text = rec.slice(b + 1).replace(/\t/g, "  ");
  if (text.length > width) {
    const at = Math.max(0, text.toLowerCase().indexOf(q.toLowerCase()));
    const from = Math.max(0, Math.min(at - Math.floor(width / 3), text.length - width));
    text = (from > 0 ? "…" : "") + text.slice(from, from + width) + (from + width < text.length ? "…" : "");
  }
  return { file: rec.slice(0, a), line, text };
}
// 소문자만 쓰면 대소문자 무시, 대문자가 섞이면 그대로(편집기들의 관례)
export const ignoreCase = (q: string) => q === q.toLowerCase();
