// 채팅 대기열(#1505) — 못 보낸 글을 되돌릴 자리. n = 보낸 순번(되돌아온 글만 있음).
// 되돌아온 글은 아직 안 보낸 글보다 앞, 되돌아온 것끼리는 보낸 순서대로 — 끊긴 채 A, B를 보내면 [A, B, 나머지](늘 맨 앞에 넣으면 B부터 나감).
export type Waiting = { id: number; n?: number };
export function putBack<T extends Waiting>(queue: T[], item: T & { n: number }): T[] {
  const i = queue.findIndex((q) => q.n === undefined || q.n > item.n);
  return i < 0 ? [...queue, item] : [...queue.slice(0, i), item, ...queue.slice(i)];
}
