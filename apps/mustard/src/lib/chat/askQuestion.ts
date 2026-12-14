// #1469 AI가 묻는 질문(AskUserQuestion) — 입력 읽기·답 고르기. 화면과 서버가 같이 씀(순수 함수).
// 답 모양 = { [질문 글]: 고른 것 } — 하나 고르기는 글 하나, 여러 개 고르기는 글 배열, 건너뛴 질문은 뺌.
export type AskQ = { question: string; header?: string; options: { label: string; description?: string }[]; multiSelect: boolean };
export type Answers = Record<string, string | string[]>;

export const ASK_MAX = { questions: 6, options: 8, text: 1000, label: 500 };
// 상한을 넘는 질문 — 잘라 보여 주지 않고 줄여 다시 묻게(잘린 걸 모른 채 답하지 않게, 리뷰)
export function askTooBig(input: unknown): boolean {
  const qs = (input as { questions?: unknown })?.questions;
  const long = (v: unknown, max: number) => typeof v === "string" && v.length > max; // 질문 글·선택지 이름은 답의 열쇠·값 — 자르면 CLI가 못 찾음(리뷰)
  return Array.isArray(qs) && (qs.length > ASK_MAX.questions || qs.some((q) => long(q?.question, ASK_MAX.text) || (Array.isArray(q?.options) && (q.options.length > ASK_MAX.options || q.options.some((o: { label?: unknown }) => long(o?.label, ASK_MAX.label))))));
}
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export function parseQuestions(input: unknown): AskQ[] {
  let o = input;
  if (typeof o === "string") { try { o = JSON.parse(o); } catch { return []; } }
  const qs = (o as { questions?: unknown })?.questions;
  if (!Array.isArray(qs)) return [];
  return qs.slice(0, ASK_MAX.questions).flatMap((q) => { // 상한: 질문 6·선택지 8·글 1000/설명 500 — 저장 크기 묶음(최악 약 60KB, 리뷰). 넘으면 askTooBig으로 먼저 돌려보냄
    const question = str(q?.question, ASK_MAX.text).trim();
    if (!question) return [];
    const options = (Array.isArray(q?.options) ? q.options : []).slice(0, ASK_MAX.options).flatMap((x: unknown) => {
      const label = str((x as { label?: unknown })?.label, ASK_MAX.label).trim();
      return label ? [{ label, ...(str((x as { description?: unknown })?.description, 500) ? { description: str((x as { description?: unknown }).description, 500) } : {}) }] : [];
    });
    return [{ question, ...(str(q?.header, 100) ? { header: str(q.header, 100) } : {}), options, multiSelect: q?.multiSelect === true }];
  });
}

// 사람이 보낸 답을 질문에 맞춰 거름 — 없는 질문·잘못된 모양은 버림, 다 비면 null(건너뛰기와 같음)
export function pickAnswers(qs: AskQ[], raw: unknown): Answers | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Answers = {};
  for (const q of qs) {
    const v = (raw as Record<string, unknown>)[q.question];
    const list = (Array.isArray(v) ? v : [v]).map((x) => str(x, 4000).trim()).filter(Boolean).slice(0, 20);
    if (!list.length) continue;
    out[q.question] = q.multiSelect ? list : list[0];
  }
  return Object.keys(out).length ? out : null;
}
