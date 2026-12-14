// #1465 숨은 문자 빼기 — 밖에서 온 글(붙여넣기·Slack·봇 요청)에 사람 눈엔 안 보이는데 AI는 읽는 문자가 섞이면
// 검토한 사람이 못 본 지시가 들어갈 수 있음. 유니코드 태그(AI가 ASCII로 읽음)·방향 덮어쓰기·폭 없는 문자를 뺌.
// 이음 문자(ZWJ·ZWNJ)는 보이는 두 글자 사이에서만, 글꼴 바꿈 선택자(VS)는 이모지 바로 뒤에서만 남김(진짜 글에 필요한 자리).
// 한글 채움 문자((U+3164))는 빈 줄 채우기로 쓰여 남김(리뷰).
// 한계: 글자 사이 ZWNJ 하나씩으로 싣는 방식은 글자 수만큼만 실을 수 있어 남김(인도계·페르시아 글에 필요).
const FLAG = /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}/gu; // 잉글랜드·스코틀랜드·웨일스 깃발(태그로 그림)만 남김
const DROP = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u{E0000}-\u{E007F}\u202A-\u202E\u2066-\u2069\u00AD\u034F\u180E\u200B\u2060-\u2065\u206A-\u206F\uFEFF\uFFF0-\uFFF8\u{E0100}-\u{E01EF}\u{1D173}-\u{1D17A}]/u;
const MARK = /[\u200E\u200F\u061C]/u; // 방향 표시 — 오른쪽→왼쪽 글자가 있을 때만 의미
const RTL = /[\p{sc=Hebrew}\p{sc=Arabic}\p{sc=Syriac}\p{sc=Thaana}\p{sc=Nko}]/u;
const JOINER = /[\u200C\u200D]/u; // 보이는 두 글자 사이에서만(이모지 가족·인도계·아랍 글자 결합)
const VS = /[\uFE00-\uFE0F\u180B-\u180D\u180F]/u; // 이모지(또는 키캡 #·*·숫자) 바로 뒤에서만 — 아무 글자 뒤에 붙여 값을 싣지 못하게(리뷰)
const PICTO = /\p{Extended_Pictographic}/u, KEYCAP = /[#*0-9]/u, KEYCAP_MARK = String.fromCharCode(0x20E3);

export function stripHidden(text: string): { text: string; removed: number } {
  if (!/[^\x20-\x7E\n\r\t가-힣]/.test(text)) return { text, removed: 0 }; // 흔한 글은 바로
  const rtl = RTL.test(text);
  let out = "", removed = 0, last = 0;
  const gone = (ch: string) => DROP.test(ch) || (!rtl && MARK.test(ch));
  const clean = (s: string) => {
    const cs = [...s];
    let prev = ""; // 마지막으로 남긴 글자
    for (let k = 0; k < cs.length; k++) {
      const ch = cs[k];
      if (gone(ch)) { removed++; continue; }
      if (VS.test(ch) && !(prev && (PICTO.test(prev) || (KEYCAP.test(prev) && cs[k + 1] === KEYCAP_MARK)))) { removed++; continue; } // 이모지 바로 뒤, 또는 키캡(# + VS16 + U+20E3) 자리가 아니면 뺌(리뷰: 숫자 뒤에 값을 싣지 못하게)
      if (JOINER.test(ch)) {
        let n = k + 1; while (n < cs.length && gone(cs[n])) n++; // 뒤에 올 글자(뺄 것 건너뜀)
        const next = cs[n];
        if (!prev || /\s/u.test(prev) || JOINER.test(prev) || !next || /\s/u.test(next) || JOINER.test(next) || VS.test(next)) { removed++; continue; } // 보이는 두 글자 사이가 아니면 뺌
      }
      out += ch; prev = ch;
    }
  };
  for (const m of text.matchAll(FLAG)) { clean(text.slice(last, m.index)); out += m[0]; last = m.index + m[0].length; }
  clean(text.slice(last));
  return { text: out, removed };
}
