// 채팅에서 지시를 보냄 {root, text} — 브랜치 자동 이름(#1307)이 들음
export const PROMPT_EVENT = "mustard:prompt-sent";
export const promptSent = (root: string, text: string) => window.dispatchEvent(new CustomEvent(PROMPT_EVENT, { detail: { root, text } }));
