// #1465 숨은 문자 빼기 — 밖에서 온 글(붙여넣기·Slack·봇 요청)에 사람 눈엔 안 보이는데 AI는 읽는 문자가 섞이면
// 검토한 사람이 못 본 지시가 들어갈 수 있음. 유니코드 태그(AI가 ASCII로 읽음)·방향 덮어쓰기·폭 없는 문자를 뺌.
// 이음 문자(ZWJ·ZWNJ)와 글꼴 바꿈 선택자(VS)는 진짜 글(이모지·인도계 문자)에 필요 → 보이는 글자 뒤 2개까지만 남김(줄로 이어 숨기기 막음).
// 한계: 보이는 글자마다 선택자를 하나씩 붙여 숨기는 방식은 못 막음(글자 수만큼만 실을 수 있음).
const FLAG = /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}/gu; // 잉글랜드·스코틀랜드·웨일스 깃발(태그로 그림)만 남김
const DROP = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u{E0000}-\u{E007F}‪-‮⁦-⁩­͏᠎​⁠-⁥⁪-⁯﻿ᅟᅠㅤﾠ￰-￸\u{E0100}-\u{E01EF}\u{1D173}-\u{1D17A}]/u;
const MARK = /[‎‏؜]/u; // 방향 표시 — 오른쪽→왼쪽 글자가 있을 때만 의미
const RTL = /[\p{sc=Hebrew}\p{sc=Arabic}\p{sc=Syriac}\p{sc=Thaana}\p{sc=Nko}]/u;
const JOIN = /[‌‍︀-️᠋-᠍᠏]/u;

export function stripHidden(text: string): { text: string; removed: number } {
  if (!/[^\x20-\x7E\n\r\t가-힣]/.test(text)) return { text, removed: 0 }; // 흔한 글은 바로
  const rtl = RTL.test(text);
  let out = "", removed = 0, last = 0;
  const clean = (s: string) => {
    let run = 0, prev = "";
    for (const ch of s) {
      if (DROP.test(ch) || (!rtl && MARK.test(ch))) { removed++; continue; }
      if (JOIN.test(ch)) {
        if (!prev || /\s/u.test(prev) || run >= 2) { removed++; continue; } // 맨 앞·빈칸 뒤·줄로 이어지면 뺌
        run++;
      } else run = 0;
      out += ch; prev = ch;
    }
  };
  for (const m of text.matchAll(FLAG)) { clean(text.slice(last, m.index)); out += m[0]; last = m.index + m[0].length; }
  clean(text.slice(last));
  return { text: out, removed };
}
