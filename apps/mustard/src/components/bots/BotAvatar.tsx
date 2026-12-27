// 봇 아바타(#1397) — 봇 색 바탕 + 이름 첫 글자. 색은 봇 정보(color, 밝은 7색)라 글자는 늘 어두운 색.
// status(#1488) = 오른쪽 아래 상태 점(나를 기다림·일하는 중·멈춤). 점 테두리는 뒤 배경색이라 겹쳐도 또렷함.
import type { BotTier } from "./botLine";

export default function BotAvatar({ name, color, size = 32, status, ring = "ring-zinc-50 dark:ring-[var(--s-pane)]" }: { name: string; color: string; size?: number; status?: BotTier; ring?: string }) {
  const face = (
    <span aria-hidden className={`inline-flex shrink-0 items-center justify-center font-bold text-zinc-900 ${status === "paused" ? "opacity-45 grayscale" : ""}`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.27), background: color, fontSize: Math.round(size * 0.42) }}>
      {[...name.trim()][0]?.toUpperCase() ?? "?"}
    </span>
  );
  const dot = status === "needs" ? "bg-amber-500" : status === "busy" ? "bg-emerald-500 motion-safe:animate-pulse" : status === "paused" ? "bg-zinc-400 dark:bg-zinc-500" : "";
  if (!dot) return face;
  return (
    <span className="relative inline-flex shrink-0" aria-hidden>
      {face}
      <span className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ${ring} ${dot}`} />
    </span>
  );
}

// 그룹 방 그림(#1494) — 멤버 아바타를 겹쳐서 최대 3개
export function BotStack({ bots, size = 32, ring = "ring-white dark:ring-[var(--s-pane)]" }: { bots: { id: string; name: string; color: string }[]; size?: number; ring?: string }) {
  return (
    <span className="flex shrink-0" aria-hidden>
      {bots.slice(0, 3).map((b, i) => (
        <span key={b.id} className={`inline-flex ring-2 ${ring}`} style={{ marginLeft: i ? -size * 0.3 : 0, borderRadius: Math.round(size * 0.27) }}><BotAvatar name={b.name} color={b.color} size={size} /></span>
      ))}
    </span>
  );
}
