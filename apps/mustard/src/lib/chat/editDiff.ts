// #1461 채팅 수정 diff — 파일 수정 도구 입력(JSON)을 줄 단위 diff로. 화면 전용(서버 안 씀).
// Claude: Edit {file_path, old_string, new_string} · MultiEdit {file_path, edits[]} · Write {file_path, content}
// Codex: apply_patch {input|patch: "*** Begin Patch ..."} — 패치 글 그대로 +/- 줄.
export type DiffLine = { t: "+" | "-" | " " | "@"; s: string };
export type EditDiff = { file: string; lines: DiffLine[]; add: number; del: number; all?: boolean }; // all = Edit replace_all(같은 바꿈이 여러 곳)
// 빈 글은 0줄, 끝 줄바꿈은 빈 줄로 안 셈(리뷰: 지우기만 해도 +1, 끝에 빈 + 줄)
const toLines = (s: string) => (s === "" ? [] : (s.endsWith("\n") ? s.slice(0, -1) : s).split("\n"));

const LCS_MAX = 400; // 줄 수 곱이 이보다 크면(아주 긴 수정) 비교 없이 빼고 더함 — 화면이 멈추지 않게
// 줄 단위 최장 공통 부분(LCS)으로 같은 줄은 그대로, 다른 줄만 −/+
export function lineDiff(a: string, b: string): DiffLine[] {
  const xa = toLines(a), ya = toLines(b);
  // 앞뒤 같은 줄은 떼고 가운데만 비교(리뷰: 긴 파일의 한 줄 수정이 상한에 걸려 전부 −/+로 보이던 것)
  let p = 0; while (p < xa.length && p < ya.length && xa[p] === ya[p]) p++;
  let q = 0; while (q < xa.length - p && q < ya.length - p && xa[xa.length - 1 - q] === ya[ya.length - 1 - q]) q++;
  const head = xa.slice(0, p).map((s) => ({ t: " " as const, s })), tail = xa.slice(xa.length - q).map((s) => ({ t: " " as const, s }));
  const x = xa.slice(p, xa.length - q), y = ya.slice(p, ya.length - q);
  if (x.length * y.length > LCS_MAX * LCS_MAX) return [...head, ...x.map((s) => ({ t: "-" as const, s })), ...y.map((s) => ({ t: "+" as const, s })), ...tail];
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
  return [...head, ...out, ...tail];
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

// 같은 입력은 한 번만 계산(접힌 줄의 +N −M 때문에 그릴 때마다 부름, 리뷰)
const memo = new Map<string, EditDiff | null>();
export function editDiffOf(name: string, input?: string): EditDiff | null {
  if (!input) return null;
  const k = `${name}\0${input}`;
  if (memo.has(k)) { const d = memo.get(k)!; memo.delete(k); memo.set(k, d); return d; } // 최근 쓴 것을 뒤로(오래 안 쓴 것부터 버림)
  const d = compute(name, input);
  if (memo.size >= 60) memo.delete(memo.keys().next().value!); // 한 화면 몫만(입력이 2만 자까지라 많이 들고 있지 않게, 리뷰)
  memo.delete(k); memo.set(k, d);
  return d;
}
function compute(name: string, input?: string): EditDiff | null {
  if (!input) return null;
  let o: Record<string, unknown>;
  try { const v: unknown = JSON.parse(input); o = v && typeof v === "object" ? (v as Record<string, unknown>) : { input: String(v) }; } catch { return null; } // 잘린 입력 — 원래처럼 글로. 패치 글 그대로 온 Codex도 받음(리뷰)
  const file = str(o.file_path) || str(o.path);
  let lines: DiffLine[] | null = null;
  if (/^Edit$/i.test(name) && typeof o.old_string === "string" && typeof o.new_string === "string") lines = trimContext(lineDiff(o.old_string, o.new_string));
  else if (/^MultiEdit$/i.test(name) && Array.isArray(o.edits)) lines = (o.edits as Record<string, unknown>[]).flatMap((e, k) => [...(k ? [{ t: "@" as const, s: "…" }] : []), ...trimContext(lineDiff(str(e.old_string), str(e.new_string)))]);
  else if (/^Write$/i.test(name) && typeof o.content === "string") lines = toLines(o.content).map((s) => ({ t: "+" as const, s }));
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
  const all = o.replace_all === true || (Array.isArray(o.edits) && (o.edits as Record<string, unknown>[]).some((e) => e?.replace_all === true)); // MultiEdit은 수정마다(리뷰)
  return { file, lines, ...count(lines), ...(all ? { all: true } : {}) };
}
