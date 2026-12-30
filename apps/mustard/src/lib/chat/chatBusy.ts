// 이 폴더에서 일하는 채팅인가(#1343) — 봇의 레포 대화는 root가 봇 폴더라 root가 아니라 실제로 도는 폴더(cwd)로. 답·권한을 기다리는 것도 일하는 중
export const worksIn = (c: { cwd: string; tl: { busy: boolean }; starting?: unknown; pending: { size: number } }, dir: string): boolean =>
  (c.cwd === dir || c.cwd.startsWith(`${dir}/`)) && (c.tl.busy || !!c.starting || c.pending.size > 0);
