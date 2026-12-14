// #1461 채팅 수정 diff — 파일 수정 도구 입력(JSON)을 줄 단위 diff로. 화면 전용(서버 안 씀).
// Claude: Edit {file_path, old_string, new_string} · MultiEdit {file_path, edits[]} · Write {file_path, content}
// Codex: apply_patch {input|patch: "*** Begin Patch ..."} — 패치 글 그대로 +/- 줄.
export type DiffLine = { t: "+" | "-" | " " | "@"; s: string };
export type EditDiff = { file: string; lines: DiffLine[]; add: number; del: number };

const LCS_MAX = 400; // 줄 수 곱이 이보다 크면(아주 긴 수정) 비교 없이 빼고 더함 — 화면이 멈추지 않게
// 줄 단위 최장 공통 부분(LCS)으로 같은 줄은 그대로, 다른 줄만 −/+
export function lineDiff(a: string, b: string): DiffLine[] {
  const x = a.split("\n"), y = b.split("\n");
  if (x.length * y.length > LCS_MAX * LCS_MAX) return [...x.map((s) => ({ t: "-" as const, s })), ...y.map((s) => ({ t: "+" as const, s }))];
  const n = x.length, m = y.length, L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push({ t: " ", s: x[i] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: "-", s: x[i++] });
    else out.push({ t: "+", s: y[j++] });
  }
  while (i < n) out.push({ t: "-", s: x[i++] });
  while (j < m) out.push({ t: "+", s: y[j++] });
  return out;
}
// 바뀐 줄 둘레 ctx줄만 남기고 나머지 같은 줄은 "…" 한 줄로
export function trimContext(lines: DiffLine[], ctx = 3): DiffLine[] {
  const keep = lines.map((l) => l.t !== " ");
  const near = lines.map((_, k) => { for (let d = -ctx; d <= ctx; d++) if (keep[k + d]) return true; return false; });
  const out: DiffLine[] = [];
  lines.forEach((l, k) => { if (near[k] || l.t === "@") out.push(l); else if (out.at(-1)?.s !== "…" || out.at(-1)?.t !== "@") out.push({ t: "@", s: "…" }); });
  return out;
}
const count = (lines: DiffLine[]) => ({ add: lines.filter((l) => l.t === "+").length, del: lines.filter((l) => l.t === "-").length });
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function editDiffOf(name: string, input?: string): EditDiff | null {
  if (!input) return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(input) as Record<string, unknown>; } catch { return null; } // 잘린 입력 — 원래처럼 글로
  const file = str(o.file_path) || str(o.path);
  let lines: DiffLine[] | null = null;
  if (/^Edit$/i.test(name) && typeof o.old_string === "string" && typeof o.new_string === "string") lines = trimContext(lineDiff(o.old_string, o.new_string));
  else if (/^MultiEdit$/i.test(name) && Array.isArray(o.edits)) lines = (o.edits as Record<string, unknown>[]).flatMap((e, k) => [...(k ? [{ t: "@" as const, s: "…" }] : []), ...trimContext(lineDiff(str(e.old_string), str(e.new_string)))]);
  else if (/^Write$/i.test(name) && typeof o.content === "string") lines = o.content.split("\n").map((s) => ({ t: "+" as const, s }));
  else if (/^apply_patch$/i.test(name)) {
    const patch = str(o.input) || str(o.patch) || str(o.command);
    if (!patch) return null;
    lines = [];
    let f = "";
    for (const s of patch.split("\n")) {
      const h = /^\*\*\* (?:Update|Add|Delete) File: (.+)$/.exec(s);
      if (h) { if (!f) f = h[1]; lines.push({ t: "@", s: h[1] }); continue; }
      if (/^\*\*\* (Begin|End) Patch/.test(s) || /^\*\*\* Move to:/.test(s)) continue;
      if (s.startsWith("@@")) { lines.push({ t: "@", s: s.slice(2).trim() || "…" }); continue; }
      lines.push(s.startsWith("+") ? { t: "+", s: s.slice(1) } : s.startsWith("-") ? { t: "-", s: s.slice(1) } : { t: " ", s: s.startsWith(" ") ? s.slice(1) : s });
    }
    return { file: file || f, lines, ...count(lines) };
  }
  if (!lines) return null;
  return { file, lines, ...count(lines) };
}
