// 봇 파일(#1422 H9) — 봇 하나를 `<이름>.mustard-bot.json` 하나로 내보내고 가져옴. 서버 전용.
// 들어가는 것: 이름·임무·색, ABOUT.md, 자동화(언제·할 일 글), 스킬(#1428), 기억(고른 경우만). 실행 AI·실행 기록·대화는 안 넣음.
// 내보낼 때 비밀처럼 보이는 줄은 뺌. 가져올 때는 남이 만든 글이라 플래그로 경고하고, 자동화는 전부 꺼진 채, 실행 AI는 받는 사람이 고름.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyAutomationOp, listAutomations } from "./crewBotAutomations.ts";
import { applyBotOp, botHome, listBots } from "./crewBots.ts";
import { isSecret } from "./crewBotTidy.ts";
import { listSkills, NAME_RE as SKILL_NAME_RE, SKILL_BYTES, SKILL_MAX } from "./crewBotSkills.ts";

export const PACK_KIND = "mustard-bot", PACK_VERSION = 1, PACK_MAX = 1_000_000;
const TOPIC_TEXT_MAX = 200_000, MEMORY_MAX = 400_000, NAME_MAX = 60, MISSION_MAX = 4000, ABOUT_MAX = 20_000, AUTO_MAX = 10, TOPIC_MAX = 20, MEMORY_LINES = 2000, TOPIC_RE = /^[\w-]{1,64}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;

export type PackAutomation = { name: string; prompt: string; when: unknown };
export type BotPack = {
  kind: typeof PACK_KIND; version: number; exportedAt: string;
  bot: { name: string; mission: string; color?: string };
  about: string;
  automations: PackAutomation[];
  memory?: { main: string; topics: { name: string; text: string }[] };
  skills?: { name: string; text: string }[]; // #1428 skills/<name>/SKILL.md
};
export type Flag = { kind: "secret" | "pipeShell" | "sudo" | "exfil" | "hiddenUnicode"; where: string; line: number };

// 비밀처럼 보이는 줄 빼기(빼낸 수 같이)
function scrub(text: string): { text: string; removed: number } {
  let removed = 0;
  const out = text.split("\n").filter((l) => { if (isSecret(l)) { removed++; return false; } return true; });
  return { text: out.join("\n"), removed };
}
const read = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };

// 내보내기 — 결과와 빼낸 비밀 줄 수
export function makePack(botId: string, opts: { memory: boolean; name?: string }, now = Date.now()): { pack: BotPack; removed: number; skillsLeft: number } {
  const bot = listBots().find((b) => b.id === botId);
  if (!bot) throw new Error("not a bot");
  const home = botHome(botId);
  let removed = 0;
  const clean = (t: string) => { const r = scrub(t); removed += r.removed; return r.text; };
  const about = clean(read(join(home, "ABOUT.md")).slice(0, ABOUT_MAX));
  let automations: PackAutomation[] = [];
  try { automations = listAutomations(botId).slice(0, AUTO_MAX).map((a) => ({ name: clean(a.name), prompt: clean(a.prompt), when: a.when.kind === "hook" ? { kind: "hook" } : a.when })); /* 웹훅 key는 안 실음 — 가져올 때 새로 만듦(#1438 리뷰) */ } catch { /* 자동화 파일이 깨졌으면 빼고 */ }
  const skills = listSkills(home).skills.map((k) => ({ name: k.name, text: clean(read(k.path)) })); // 이름·크기·개수는 목록이 거름
  let memory: BotPack["memory"];
  if (opts.memory) {
    const dir = join(home, "memory");
    const topics = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md") && TOPIC_RE.test(f.slice(0, -3))).slice(0, TOPIC_MAX).map((f) => ({ name: f.slice(0, -3), text: clean(read(join(dir, f)).slice(0, TOPIC_TEXT_MAX)) })) : [];
    memory = { main: clean(read(join(home, "MEMORY.md")).split("\n").slice(0, MEMORY_LINES).join("\n").slice(0, MEMORY_MAX)), topics }; // 받는 쪽 상한과 같게(리뷰)
  }
  const name = clean((opts.name || bot.name || bot.id).slice(0, NAME_MAX)) || bot.id;
  const mission = clean((bot.mission || bot.description || name).slice(0, MISSION_MAX));
  const pack: BotPack = { kind: PACK_KIND, version: PACK_VERSION, exportedAt: new Date(now).toISOString(), bot: { name, mission, ...(bot.color ? { color: bot.color } : {}) }, about, automations, ...(skills.length ? { skills } : {}), ...(memory ? { memory } : {}) };
  // 1MB를 넘으면 스킬을 뒤에서부터 빼고 수를 알림(20×64KB·JSON 이스케이프·기억까지 실제 크기로 잼, 리뷰). 스킬을 다 빼도 넘으면 아래 오류.
  let skillsLeft = 0;
  while (pack.skills?.length && Buffer.byteLength(JSON.stringify(pack)) > PACK_MAX) { pack.skills.pop(); skillsLeft++; }
  if (pack.skills && !pack.skills.length) delete pack.skills;
  if (Buffer.byteLength(JSON.stringify(pack)) > PACK_MAX) throw new Error(memory ? "too big for one file (over 1 MB) — export without memory" : "too big for one file (over 1 MB)"); // 받는 쪽이 못 읽는 파일은 안 만듦(리뷰)
  return { pack, removed, skillsLeft };
}

// 읽기 — 모양 맞추기. 버전이 더 높거나 봇 파일이 아니면 throw. 모르는 칸은 버리고 이름을 돌려줌.
export function readPack(raw: unknown): { pack: BotPack; dropped: string[] } {
  const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? null);
  if (Buffer.byteLength(text) > PACK_MAX) throw new Error("file is larger than 1 MB"); // 바이트로 — 화면의 파일 크기와 같은 단위(한글은 글자당 3바이트, 리뷰)
  let j: Record<string, unknown>;
  try { j = typeof raw === "string" ? JSON.parse(raw) : (raw as Record<string, unknown>); } catch { throw new Error("not a JSON file"); }
  if (!j || typeof j !== "object" || j.kind !== PACK_KIND) throw new Error("not a Mustard bot file");
  if (typeof j.version !== "number" || j.version > PACK_VERSION) throw new Error("made by a newer Mustard — update to import it");
  const known = new Set(["kind", "version", "exportedAt", "bot", "about", "automations", "memory", "skills"]);
  const dropped = Object.keys(j).filter((k) => !known.has(k));
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
  const b = (j.bot ?? {}) as Record<string, unknown>;
  const name = str(b.name, NAME_MAX).replace(/\s+/g, " ").trim();
  if (!name) throw new Error("the bot file has no name");
  const autos = (Array.isArray(j.automations) ? j.automations : []).slice(0, AUTO_MAX).map((a) => { const o = (a ?? {}) as Record<string, unknown>; return { name: str(o.name, 80), prompt: str(o.prompt, 4000), when: o.when }; }).filter((a) => a.name && a.prompt);
  const m = j.memory as Record<string, unknown> | undefined;
  const memory = m && typeof m === "object" ? {
    main: str(m.main, MEMORY_MAX).split("\n").slice(0, MEMORY_LINES).join("\n"),
    topics: (Array.isArray(m.topics) ? m.topics : []).map((x) => { const o = (x ?? {}) as Record<string, unknown>; return { name: str(o.name, 64), text: str(o.text, 200_000) }; }).filter((x) => TOPIC_RE.test(x.name)).slice(0, TOPIC_MAX),
  } : undefined;
  const seen = new Set<string>(); // 같은 이름 두 번이면 앞의 것만
  const skills = (Array.isArray(j.skills) ? j.skills : []).map((x) => { const o = (x ?? {}) as Record<string, unknown>; return { name: str(o.name, 64), text: typeof o.text === "string" ? o.text : "" }; })
    .filter((x) => SKILL_NAME_RE.test(x.name) && x.text && Buffer.byteLength(x.text) <= SKILL_BYTES && !seen.has(x.name) && !!seen.add(x.name)).slice(0, SKILL_MAX);
  const color = typeof b.color === "string" && COLOR_RE.test(b.color) ? b.color : undefined;
  return {
    pack: { kind: PACK_KIND, version: PACK_VERSION, exportedAt: str(j.exportedAt, 40), bot: { name, mission: str(b.mission, MISSION_MAX).trim() || name, ...(color ? { color } : {}) }, about: str(j.about, ABOUT_MAX), automations: autos, ...(skills.length ? { skills } : {}), ...(memory ? { memory } : {}) },
    dropped,
  };
}

// 검사 — 플래그 목록(어디·몇째 줄). 플래그가 없어도 안전하다는 뜻은 아님(화면이 그렇게 말함).
const RULES: [Flag["kind"], RegExp][] = [
  // 받아서 바로 실행: curl/wget … | (sudo …) (/bin/)sh, $(curl …), <(curl …), eval "$(…)"
  ["pipeShell", /\b(curl|wget)\b[^\n]*\|\s*(sudo(\s+-\S+)*\s+)?(\S*\/)?(ba|z|da|k)?sh\b|\$\(\s*(curl|wget)\b|<\(\s*(curl|wget)\b|\beval\b[^\n]*\$\(/i],
  ["sudo", /\bsudo\b/],
  // 밖으로 보내기·역접속: scp/rsync 원격, curl 올리기, nc -e·nc 호스트 포트, /dev/tcp
  ["exfil", /\b(scp|rsync)\b[^\n]*\S+@\S+:|\bcurl\b[^\n]*(\s-T\s|--upload-file|\s-d\s*@|--data(-binary)?\s*@|-F\s*\S+=@)|\bnc(at)?\b[^\n]*\s-e\s|\bnc\b\s+-?\w*\s*\S+\s+\d{2,5}\b|\/dev\/tcp\//i],
  // 안 보이는 글자: 폭 없는 글자·방향 바꾸기·부드러운 하이픈·태그 글자(숨은 프롬프트에 쓰임)
  ["hiddenUnicode", /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/u],
];
export function scanPack(p: BotPack): Flag[] {
  const flags: Flag[] = [];
  const scan = (where: string, text: string) => text.split("\n").forEach((l, i) => {
    if (isSecret(l)) flags.push({ kind: "secret", where, line: i + 1 });
    for (const [kind, re] of RULES) if (re.test(l)) flags.push({ kind, where, line: i + 1 });
  });
  scan("name", p.bot.name); scan("mission", p.bot.mission); scan("ABOUT.md", p.about);
  p.automations.forEach((a, i) => scan(`automation ${i + 1} (${a.name})`, `${a.name}\n${a.prompt}`));
  p.skills?.forEach((k) => scan(`skills/${k.name}/SKILL.md`, k.text));
  if (p.memory) { scan("MEMORY.md", p.memory.main); p.memory.topics.forEach((t) => scan(`memory/${t.name}.md`, t.text)); }
  return flags.slice(0, 200);
}

// 가져오기 — 새 봇(이름이 겹치면 " (2)"…), ABOUT·기억 쓰기, 자동화는 꺼진 채. 실행 AI는 받는 사람이 고른 것. 결과: 새 봇 id, 못 넣은 자동화 수
// 한계: 직접 만든 봇과 같은 권한(쓰기)으로 만들어짐 — 남의 임무 글이 지시가 되므로 검토 창의 플래그를 보고 고름
export function importPack(p: BotPack, opts: { name?: string; provider?: string; model?: string }, now = Date.now()): { id: string; skipped: number } {
  const taken = new Set(listBots().map((b) => (b.name || b.id).toLowerCase()));
  const base = (opts.name?.trim() || p.bot.name).slice(0, NAME_MAX);
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()) && n < 100; n++) name = `${base.slice(0, NAME_MAX - 5)} (${n})`;
  if (taken.has(name.toLowerCase())) name = `${base.slice(0, NAME_MAX - 7)} (${Math.random().toString(36).slice(2, 6)})`; // 100개 넘게 겹치면 무작위 꼬리
  const before = new Set(listBots().map((b) => b.id));
  const after = applyBotOp({ op: "create", name, mission: p.bot.mission, ...(opts.provider ? { provider: opts.provider as never } : {}), ...(opts.model ? { model: opts.model } : {}), ...(p.bot.color ? { color: p.bot.color } : {}) }, now);
  const bot = after.find((b) => !before.has(b.id));
  if (!bot) throw new Error("create failed");
  const home = botHome(bot.id);
  let skipped = 0;
  try {
    if (p.about.trim()) writeFileSync(join(home, "ABOUT.md"), p.about);
    for (const k of p.skills ?? []) { mkdirSync(join(home, "skills", k.name), { recursive: true }); writeFileSync(join(home, "skills", k.name, "SKILL.md"), k.text); }
    if (p.memory) {
      if (p.memory.main.trim()) writeFileSync(join(home, "MEMORY.md"), p.memory.main);
      if (p.memory.topics.length) { mkdirSync(join(home, "memory"), { recursive: true }); for (const t of p.memory.topics) writeFileSync(join(home, "memory", `${t.name}.md`), t.text); }
    }
    for (const a of p.automations) {
      let made: { id: string } | null = null;
      try { made = applyAutomationOp(bot.id, { op: "add", name: a.name, prompt: a.prompt, when: a.when }, now); } catch { skipped++; continue; } // 지난 한 번·틀린 언제 등
      if (!made) continue;
      try { applyAutomationOp(bot.id, { op: "set", id: made.id, enabled: false }, now); } // 받자마자 내 컴퓨터에서 돌지 않게
      catch { try { applyAutomationOp(bot.id, { op: "remove", id: made.id }); } catch { /* 아래에서 봇째 되돌림 */ throw new Error("could not turn an imported automation off"); } skipped++; } // 못 끄면 빼서 켜진 채 남지 않게(리뷰)
    }
  } catch (e) {
    try { applyBotOp({ op: "delete", id: bot.id }); } catch { /* 되돌리기 실패 — 아래 오류만 */ } // 반쯤 만든 봇을 남기지 않음(리뷰)
    throw e;
  }
  return { id: bot.id, skipped };
}
