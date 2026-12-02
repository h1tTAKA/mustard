// 새 봇 제안(#1426 H10b) — 제안한 봇 폴더의 offers.json. 서버 전용.
// 봇은 제안만(bot_offer) — 주인이 카드의 [만들기]를 눌러야 봇이 생김. 서버가 동기로 한 번만 처리(여러 창에서 눌러도 하나).
// 만든 봇: 임무 = 목적, ABOUT.md = 지켜볼 것·할 일·보고할 것 + "허락 전엔 아무것도 안 바꿈". 실행 AI는 제안한 봇과 같게.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyBotOp, botHome, listBots } from "./crewBots.ts";
import { isSecret } from "./crewBotTidy.ts";
import { listRoles } from "./crewRoleStore.ts";

export type OfferState = "open" | "created" | "dismissed" | "nameTaken";
export type Offer = { id: string; name: string; purpose: string; watches?: string; does?: string; reports?: string; at: number; state: OfferState; botId?: string; decidedAt?: number };
type Store = { items: Offer[] };
const LIMITS = { name: 60, purpose: 200, watches: 300, does: 500, reports: 200 } as const;
export const OPEN_MAX = 5, KEEP = 50;

const file = (bot: string) => join(botHome(bot), "offers.json");
function ensureBot(bot: string) { if (!listBots().some((b) => b.id === bot)) throw new Error("not a bot"); }
function read(bot: string): Store {
  if (!existsSync(file(bot))) return { items: [] };
  try {
    const j = JSON.parse(readFileSync(file(bot), "utf8")) as Partial<Store>;
    return { items: (Array.isArray(j.items) ? j.items : []).filter((o) => o && typeof o.id === "string" && typeof o.name === "string") };
  } catch { throw new Error("offers.json unreadable"); } // 깨진 파일 위에 빈 목록을 덮어쓰지 않음
}
function write(bot: string, s: Store) { const f = file(bot); writeFileSync(`${f}.tmp`, JSON.stringify(s, null, 1)); renameSync(`${f}.tmp`, f); }

export function listOffers(bot: string): Offer[] { ensureBot(bot); return read(bot).items; }

// 제안 — 검사 뒤 기록. 모든 칸 한 줄로(줄바꿈·앞의 #를 지움 — 봇이 쓴 글이 새 봇 ABOUT.md에 제목·규칙을 끼우지 못하게, 리뷰). 비밀처럼 보이면 거절.
// 주인이 30일 안에 넘긴 이름은 다시 못 냄(같은 카드가 되풀이되지 않게, 리뷰).
export function addOffer(bot: string, o: Record<string, unknown>, now = Date.now()): Offer {
  ensureBot(bot);
  const field = (k: keyof typeof LIMITS, need: boolean) => {
    const v = typeof o[k] === "string" ? (o[k] as string).replace(/\s+/g, " ").replace(/^[#\s]+/, "").trim() : "";
    if (!v) { if (need) throw new Error(`${k} is required`); return undefined; }
    if (v.length > LIMITS[k]) throw new Error(`${k} can be at most ${LIMITS[k]} characters`);
    if (isSecret(v)) throw new Error(`${k} looks like it contains a secret`);
    return v;
  };
  const name = field("name", true)!;
  const purpose = field("purpose", true)!, watches = field("watches", false), does = field("does", false), reports = field("reports", false);
  const s = read(bot);
  if (s.items.filter((x) => x.state === "open").length >= OPEN_MAX) throw new Error(`you already have ${OPEN_MAX} open offers — wait for your owner to answer them`);
  const same = (x: Offer) => x.name.toLowerCase() === name.toLowerCase();
  if (s.items.some((x) => x.state === "open" && same(x))) throw new Error("you already offered a bot with that name");
  if ([...listBots(), ...listRoles()].some((b) => (b.name || b.id).toLowerCase() === name.toLowerCase())) throw new Error("a bot with that name already exists — call bot_list"); // 미리 거절(nameTaken 카드가 되풀이되지 않게, 리뷰)
  if (s.items.some((x) => (x.state === "dismissed" || x.state === "nameTaken") && same(x) && (x.decidedAt ?? 0) > now - 30 * 86_400_000)) throw new Error("your owner passed on that bot recently — don't offer it again unless they ask");
  const offer: Offer = { id: randomUUID().slice(0, 8), name, purpose, ...(watches ? { watches } : {}), ...(does ? { does } : {}), ...(reports ? { reports } : {}), at: now, state: "open" };
  s.items = [...s.items, offer];
  const open = s.items.filter((x) => x.state === "open"), done = s.items.filter((x) => x.state !== "open");
  s.items = [...done.slice(-(KEEP - open.length)), ...open].sort((x, y) => x.at - y.at); // 열린 것은 안 밀림
  write(bot, s);
  return offer;
}

export const aboutOf = (o: Offer) => [
  `# ${o.name}`, "", o.purpose, "", "## How I work",
  ...(o.watches ? [`- Watch: ${o.watches}`] : []), ...(o.does ? [`- Do: ${o.does}`] : []), ...(o.reports ? [`- Report: ${o.reports}`] : []),
  "", "## Never", "- Change anything (files, repos, issues, messages) before my owner allows it. I start read-only: I look and report.", "",
].join("\n");

// 결정 — open일 때만. create: 이름이 겹치면 nameTaken(봇 안 만듦), 아니면 봇 + ABOUT.md. 결과: 바뀐 제안
export function decideOffer(bot: string, id: string, op: "create" | "dismiss", now = Date.now()): Offer {
  ensureBot(bot);
  const s = read(bot);
  const o = s.items.find((x) => x.id === id);
  if (!o) throw new Error("no offer");
  if (o.state !== "open" && !(op === "dismiss" && o.state === "nameTaken")) throw new Error(`already ${o.state}`);
  if (op === "dismiss") { o.state = "dismissed"; o.decidedAt = now; write(bot, s); return o; }
  const me = listBots().find((b) => b.id === bot)!;
  // 봇 아닌 역할 이름도(리뷰)
  if ([...listBots(), ...listRoles()].some((b) => (b.name || b.id).toLowerCase() === o.name.toLowerCase())) { o.state = "nameTaken"; o.decidedAt = now; write(bot, s); return o; }
  const before = new Set(listBots().map((b) => b.id));
  const made = applyBotOp({ op: "create", name: o.name, mission: o.purpose, provider: me.provider, ...(me.model ? { model: me.model } : {}) }, now).find((b) => !before.has(b.id));
  if (!made) throw new Error("create failed");
  try {
    writeFileSync(join(botHome(made.id), "ABOUT.md"), aboutOf(o));
    o.state = "created"; o.botId = made.id; o.decidedAt = now;
    write(bot, s); // 기록을 못 남기면 봇도 되돌림 — 남기면 다시 눌렀을 때 nameTaken이 되고 [열기]도 없음(리뷰)
  } catch (e) { try { applyBotOp({ op: "delete", id: made.id }); } catch { /* 아래 오류만 */ } throw e; } // 반쯤 만든 봇을 남기지 않음(H9와 같은 규칙). 한계: 기록·되돌리기가 둘 다 실패하면 봇이 남고 카드는 다음에 nameTaken
  return o;
}
