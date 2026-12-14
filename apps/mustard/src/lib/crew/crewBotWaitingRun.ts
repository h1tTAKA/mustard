// 오래 기다리는 할 일 다시 보기(#1477 H22) — 3일 넘게 waiting인 할 일을 그 봇 Home Chat에 메모 한 번(기다림마다).
// 봇을 깨우진 않음(사용량). 알린 기다림은 봇 폴더 .waiting-seen.json(번호 → 기다림 시작). 스케줄러 tick이 부르고 봇마다 15분에 한 번만 봄.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addNote, listChats } from "@/lib/chat/chatSessions";
import { listItems, waitingDue, waitingSince } from "./crewBotItems";
import { botHome, type Bot } from "./crewBots";

const EVERY_MS = 15 * 60 * 1000;
const g = globalThis as unknown as { __mustardWaitingAt?: Map<string, number> };
const lastAt = (g.__mustardWaitingAt ??= new Map());
const homeChatOf = (bot: string) => listChats(botHome(bot)).filter((c) => !c.origin).sort((x, y) => y.updatedAt - x.updatedAt)[0]; // 요청 실행과 같은 고르기(그쪽을 import하면 스케줄러와 순환)
const seenFile = (bot: string) => join(botHome(bot), ".waiting-seen.json");

export function tickWaiting(bot: Bot, now = Date.now()) {
  if (now - (lastAt.get(bot.id) ?? 0) < EVERY_MS) return;
  lastAt.set(bot.id, now);
  const items = listItems(bot.id);
  let seen: Record<string, number> = {};
  try { if (existsSync(seenFile(bot.id))) { const v = JSON.parse(readFileSync(seenFile(bot.id), "utf8")); if (v && typeof v === "object" && !Array.isArray(v)) seen = v; } } catch { /* 깨졌으면 처음부터(한 번 더 알릴 뿐) */ }
  const due = waitingDue(items, seen, now);
  if (!due.length) return;
  const home = homeChatOf(bot.id);
  if (!home) return; // Home Chat이 생기면 그때 알림
  addNote(botHome(bot.id), home.id, { title: "", text: due.map((it) => `#${it.n} ${it.title}`).join("\n"), at: now, code: "waitingLong" });
  const keep: Record<string, number> = {};
  for (const it of items) if (it.status === "waiting") keep[it.n] = seen[it.n] ?? 0; // 기다림이 끝난 번호는 지움(파일이 안 커지게)
  for (const it of due) keep[it.n] = waitingSince(it);
  const f = seenFile(bot.id), t = `${f}.${process.pid}.tmp`;
  writeFileSync(t, JSON.stringify(keep)); renameSync(t, f);
}
