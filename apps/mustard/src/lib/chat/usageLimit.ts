// #1467 사용 한도 줄 읽기 — Claude CLI가 한도로 멈출 때 남기는 글에서 리셋 시각(epoch ms)을 꺼냄. 서버·화면 공용(순수 함수).
// 옛 CLI: "Claude AI usage limit reached|1734567890"
// 새 CLI: "You've hit your session limit · resets 3pm (Asia/Seoul)" — 시각만이면 다음 그 시각, "Nov 20, 3pm"·"Nov 20 at 3pm"이면 그 날.
// 시간대가 없으면 이 컴퓨터 기준(CLI도 같은 컴퓨터).
// 한계: Codex 한도 글("try again in …")은 아직 안 읽음.
const LEGACY = /^Claude AI usage limit reached\|(\d{9,11})\s*$/i;
const HIT = /^You(?:'|’)ve hit your (?:[\w-]+ )*limit\b/i;
const RESET = /\bresets (?:([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?(?:,| at) )?(\d{1,2})(?::(\d{2}))? ?(am|pm)\b(?: \(([^)]+)\))?/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY = 86_400_000;

// 그 시간대의 벽시계 → 오프셋(ms). 시간대가 틀리면 null
function offset(at: number, zone?: string): number | null {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000;
  } catch { return null; }
}
type Wall = { y: number; m: number; d: number; h: number; mi: number };
function epoch(w: Wall, zone?: string): number | null {
  const guess = Date.UTC(w.y, w.m, w.d, w.h, w.mi);
  const o1 = offset(guess, zone); if (o1 === null) return null;
  const o2 = offset(guess - o1, zone); if (o2 === null) return null; // 서머타임 경계 한 번 더
  return guess - o2;
}
function today(now: number, zone?: string): Wall | null {
  const o = offset(now, zone); if (o === null) return null;
  const d = new Date(now + o);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: 0, mi: 0 };
}

// 한도 줄이면 리셋 시각(모르면 null), 한도 줄이 아니면 undefined. 이미 지났거나 8일 넘게 남은 값은 버림(잘못 읽은 것)
export function limitResetAt(text: string, now: number): number | null | undefined {
  const s = text.trim();
  // 한도 줄은 짧고, 다음 줄이 있으면 요금제 안내(/upgrade 등)뿐 — 짧은 답 첫 줄에 인용된 줄로 오인하지 않게(리뷰)
  const lines = s.split("\n").map((l) => l.trim()).filter(Boolean);
  if (s.length > 300 || lines.slice(1).some((l) => !/\/(upgrade|extra-usage|login)\b|\b(usage|limit|plan)\b/i.test(l))) return undefined;
  const ok = (at: number | null | undefined) => (at && at > now - DAY && at < now + 8 * DAY ? at : null);
  const legacy = LEGACY.exec(s)?.[1];
  if (legacy) return ok(Number(legacy) * 1000);
  if (!HIT.test(s)) return undefined;
  const r = RESET.exec(s);
  if (!r) return null;
  const [, mon, day, year, hh, mm, ap, zone] = r;
  const h = (Number(hh) % 12) + (ap.toLowerCase() === "pm" ? 12 : 0), mi = mm ? Number(mm) : 0;
  if (h > 23 || mi > 59) return null;
  const t = today(now, zone) ?? today(now); // 모르는 시간대면 이 컴퓨터 기준
  const z = offset(now, zone) === null ? undefined : zone;
  if (!t) return null;
  if (!mon) {
    const at = epoch({ ...t, h, mi }, z);
    return ok(at !== null && at <= now ? epoch({ ...today(now + DAY, z)!, h, mi }, z) : at);
  }
  const m = MONTHS.indexOf(mon.toLowerCase());
  if (m < 0) return null;
  const at = epoch({ y: year ? Number(year) : t.y, m, d: Number(day), h, mi }, z);
  return ok(!year && at !== null && at < now - DAY ? epoch({ y: t.y + 1, m, d: Number(day), h, mi }, z) : at); // 12월에 본 "Jan 3"은 내년(리뷰)
}

// 이어갈 때 보내는 말 — 같은 모델로(옛 한도 줄을 한 모델 한도로 읽고 모델을 바꾸거나 멈추지 않게)
export const CONTINUE_MESSAGE = "Continue where you left off. Retry with the same models you were using, including for subagents.";
