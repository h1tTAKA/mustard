// 봇(#1394, 에픽 #1391 재정의 2) — 봇 = "설치된" 역할 + 봇 정보(색·만든 시각·출처·임무) + 봇 폴더. 서버 전용.
// 역할(실행 설정)은 crewRoleStore 그대로 두고, roles.json의 bots 칸이 "화면에 보이는 봇 목록"을 정한다.
// 실행 엔진(listRoles)은 설치 여부와 무관하게 전 역할을 계속 본다 — 파이프라인이 안 깨지게.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { BOT_COLORS, builtinRoles, CREW_PROVIDERS, type CrewProvider, type CrewRole } from "./crewRoleDefaults.ts";
import { applyRoleOp, listRoles, readStored, writeStored, type BotMeta, type Stored } from "./crewRoleStore.ts";
import { tooBroad } from "../tooBroad.ts";
import { catalogItem, type L10n } from "./crewCatalog.ts";
import { CATALOG_AGENTS } from "./crewCatalogAgents.ts";

export type Bot = CrewRole & BotMeta & { home: string; repoGone?: boolean }; // repoGone = 기본 레포 폴더가 없어짐

// 봇 아바타 바탕색 — 지정 안 하면 id로 고정 배정(색 목록은 crewRoleDefaults, 화면과 공용).
const pickColor = (id: string) => BOT_COLORS[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % BOT_COLORS.length];
const cleanColor = (c: unknown) => (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : undefined);

// bots는 일반 객체라 "__proto__"·"constructor" 같은 이름이 상속값으로 잡힘(리뷰) → 자기 칸만 봄.
const has = (bots: Record<string, BotMeta>, id: unknown) => typeof id === "string" && Object.hasOwn(bots, id);
const LOCALES = ["ko", "ja", "en"] as const;

const crewDir = () => process.env.MUSTARD_CREW_DIR || join(homedir(), ".nunopi", "crew");
export const botsDir = () => process.env.MUSTARD_BOTS_DIR || join(homedir(), ".nunopi", "bots");
export const botHome = (id: string) => join(botsDir(), id);

// 봇 폴더 — 정체성(ABOUT.md)·기억(MEMORY.md). 있으면 안 건드림(사용자·봇이 고친 내용 보존). 지울 때도 폴더는 남긴다.
function ensureHome(id: string, title: string, about: string) {
  const dir = botHome(id);
  mkdirSync(dir, { recursive: true });
  const a = join(dir, "ABOUT.md"), m = join(dir, "MEMORY.md");
  if (!existsSync(a)) writeFileSync(a, `# ${title}\n\n${about.trim()}\n`);
  if (!existsSync(m)) writeFileSync(m, `# Memory\n\n`);
}

// 옛 사용자 이전 — bots 칸이 없을 때 한 번. 커스텀 역할 전부 + 어느 레포든 보드·대화에 등장한 기본 역할.
// 한계: 역할 id가 따옴표째 들어 있는지만 본다(글 본문에 "app-builder"를 그대로 쓴 경우도 등장으로 침) — 넉넉히 옮기는 쪽이 안전.
export function migrateBots(s: Stored, now = Date.now()): Record<string, BotMeta> {
  // 커스텀 역할 전부 + 고쳐 둔 기본 역할(덮어쓰기) — 사용자가 손댄 건 다 옮김(리뷰)
  const used = new Set<string>([...s.custom.map((c) => c.id), ...Object.keys(s.overrides)].filter((id) => typeof id === "string"));
  const builtins = builtinRoles().map((b) => b.id);
  for (const id of [...used]) if (!builtins.includes(id) && !s.custom.some((c) => c.id === id)) used.delete(id); // 없는 역할 덮어쓰기는 버림
  try {
    const base = crewDir();
    const dirs = existsSync(base) ? readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()) : [];
    for (const d of dirs) {
      for (const f of ["board.json", "chat.jsonl"]) {
        const p = join(base, d.name, f);
        if (!existsSync(p)) continue;
        const text = readFileSync(p, "utf8");
        for (const id of builtins) if (text.includes(`"${id}"`)) used.add(id);
      }
    }
  } catch {
    builtins.forEach((id) => used.add(id)); // 읽기 실패 → 기본 8 전부(아무것도 안 보이는 것보다 안전)
  }
  return Object.fromEntries([...used].map((id) => [id, { color: pickColor(id), createdAt: now }]));
}

function stored(): Stored {
  const s = readStored();
  if (!s.bots) { s.bots = migrateBots(s); writeStored(s); }
  return s;
}

export function listBots(): Bot[] {
  const bots = stored().bots!;
  return listRoles()
    .filter((r) => has(bots, r.id))
    .map((r) => ({ ...r, ...bots[r.id], name: bots[r.id].name || r.name, home: botHome(r.id), ...(bots[r.id].repo && !repoOf(bots[r.id]) ? { repoGone: true } : {}) }))
    .sort((a, b) => b.createdAt - a.createdAt); // 새 봇이 위
}

// 기본 레포(#1505) — 위치만 알려 줌(권한은 그대로). 빈 글 = 없음. 홈·시스템·숨김 폴더는 거절 — 저장할 때와 쓸 때마다 링크를 푼 실제 경로로 봄(나중에 링크를 바꿔 비켜 가지 않게, 리뷰).
const usableRepo = (p: string) => { try { return isAbsolute(p) && statSync(p).isDirectory() && !tooBroad(realpathSync.native(p)); } catch { return false; } };
function cleanRepo(v: unknown): string | undefined {
  const p = typeof v === "string" ? v.trim() : "";
  if (!p) return undefined;
  if (p.length > 1000 || !usableRepo(p)) throw new Error("bad repo folder");
  return p.replace(/(.)\/+$/, "$1");
}
// 지금 쓸 수 있는 기본 레포 — 없어졌으면 없는 것으로(봇이 없는 폴더를 찾아 헤매지 않게)
export const repoOf = (b: BotMeta | undefined): string => (typeof b?.repo === "string" && usableRepo(b.repo) ? b.repo : "");

export type BotOp =
  | { op: "install"; catalog: string; color?: string; locale?: keyof L10n }  // 카탈로그 id. 외부 항목은 그 언어 이름으로 커스텀 역할 복사
  | { op: "create"; name: string; mission: string; provider?: CrewProvider; model?: string; color?: string; repo?: string } // model 비우면 그 AI 기본
  | { op: "update"; id: string; name?: string; color?: string; mission?: string; provider?: CrewProvider; model?: string; repo?: string } // 바뀐 칸만(repo "" = 없음)(#1399 설정 창). model "" = 그 AI 기본
  | { op: "pause"; id: string; on: boolean }                                 // 멈춤·다시 시작(#1488) — 봇이 스스로 하는 일만 쉼(주인과의 대화·지금 실행은 됨)
  | { op: "uninstall"; id: string }                                           // 목록에서만 뺌(역할·폴더 유지) — 화면은 안 씀(#1399 삭제로 바뀜)
  | { op: "delete"; id: string };                                            // 삭제(#1399) — deleteBot

export function applyBotOp(op: BotOp, now = Date.now()): Bot[] {
  const s = stored();
  const bots = s.bots!;
  if (op.op === "install") {
    const item = catalogItem(op.catalog);
    if (!item) throw new Error("unknown catalog item");
    const color = cleanColor(op.color);
    if (item.builtin) {
      const role = builtinRoles().find((b) => b.id === item.id)!;
      ensureHome(role.id, role.id, role.instructions.split("\n")[0]); // 폴더 먼저 — 실패하면 목록에도 안 들어감(리뷰)
      if (!has(bots, role.id)) bots[role.id] = { color: color ?? pickColor(role.id), createdAt: now, catalog: role.id };
      writeStored(s);
    } else {
      // 외부 항목 = 커스텀 역할로 복사(사용자가 고쳐도 원본 그대로, 앱 업데이트로 원본이 바뀌어도 사용자 봇은 안 흔들림).
      // 같은 id 커스텀 역할이 이미 있으면(지웠다 다시 설치) 새로 복사하지 않고 그 역할을 봇으로 되살림(고친 지시문 보존).
      // 한계: 카탈로그 id 예약(crewRoleStore) 전에 같은 이름으로 직접 만든 역할도 이렇게 되살아남.
      const agent = CATALOG_AGENTS[item.id];
      if (!agent) throw new Error("unknown catalog item");
      const loc = LOCALES.find((l) => l === op.locale) ?? "en";
      const name = item.name![loc], about = item.desc![loc];
      if (!s.custom.some((c) => c.id === item.id))
        s.custom.push({ id: item.id, name, description: about, instructions: agent.instructions, provider: "claude-code", access: agent.access });
      ensureHome(item.id, name, about);
      if (!has(bots, item.id)) bots[item.id] = { color: color ?? pickColor(item.id), createdAt: now, catalog: item.id };
      writeStored(s);
    }
  } else if (op.op === "create") {
    const name = typeof op.name === "string" ? op.name.trim().slice(0, 60) : "";
    const mission = typeof op.mission === "string" ? op.mission.trim().slice(0, 4000) : "";
    if (!name) throw new Error("name required");
    if (!mission) throw new Error("mission required");
    const repo = cleanRepo(op.repo); // 역할을 만들기 전에 검사
    const provider = op.provider && CREW_PROVIDERS.includes(op.provider) ? op.provider : "claude-code";
    const before = new Set(listRoles().map((r) => r.id));
    const role = applyRoleOp({ op: "save", role: { name, description: mission.split("\n")[0].slice(0, 200), instructions: mission, provider, model: typeof op.model === "string" ? op.model : undefined, access: "write" } }) // model은 역할 저장이 다듬음(80자)
      .find((r) => !before.has(r.id));
    if (!role) throw new Error("create failed");
    // 폴더·봇 기록 중 하나라도 실패하면 방금 만든 역할도 되돌림(다시 하면 -2가 안 붙게, 리뷰)
    const hadHome = existsSync(botHome(role.id));
    try {
      ensureHome(role.id, name, mission);
      const s2 = readStored(); // applyRoleOp가 방금 쓴 파일(bots 칸 보존)
      s2.bots = { ...s2.bots, [role.id]: { color: cleanColor(op.color) ?? pickColor(role.id), createdAt: now, mission, ...(repo ? { repo } : {}) } };
      writeStored(s2);
    } catch (e) {
      try { applyRoleOp({ op: "delete", id: role.id }); } catch (e2) { console.warn(`[bots] 되돌리기 실패 — 남은 역할 ${role.id}`, e2); }
      if (!hadHome) rmSync(botHome(role.id), { recursive: true, force: true }); // 이번에 만든 폴더만(다시 만들 때 옛 임무가 남지 않게)
      throw e;
    }
  } else if (op.op === "pause") {
    if (!has(bots, op.id)) throw new Error("not a bot");
    if (op.on) bots[op.id].paused ??= now; else delete bots[op.id].paused;
    writeStored(s);
  } else if (op.op === "update") {
    if (!has(bots, op.id)) throw new Error("not a bot");
    const b = bots[op.id];
    if (op.repo !== undefined) { const r = cleanRepo(op.repo); if (r) b.repo = r; else delete b.repo; }
    if (op.name !== undefined) {
      const n = String(op.name).trim().slice(0, 60);
      if (!n) throw new Error("name required");
      b.name = n;
    }
    if (op.color !== undefined) b.color = cleanColor(op.color) ?? b.color;
    let mission: string | undefined;
    if (op.mission !== undefined) {
      mission = String(op.mission).trim().slice(0, 4000);
      if (!mission) throw new Error("mission required");
      b.mission = mission;
    }
    writeStored(s); // 봇 정보 먼저 — 역할 저장은 파일을 새로 읽어 bots 칸을 보존(순서를 바꾸면 여기 s가 역할 변경을 덮음)
    // 역할(실행 설정) — 정체성 = 지시문(직접 만든 봇은 설명도 첫 줄). 기본 역할은 덮어쓰기로 저장(설명은 i18n 그대로).
    if (mission !== undefined || op.provider !== undefined || op.model !== undefined) {
      const role: Partial<CrewRole> & { id: string } = { id: op.id };
      if (mission !== undefined) { role.instructions = mission; role.description = mission.split("\n")[0].slice(0, 200); }
      if (op.provider !== undefined) role.provider = op.provider; // 목록 밖 값은 역할 저장이 버림
      // 빈 값·규칙 밖 = 기본 모델. 실행 AI만 바꾸고 모델을 안 보내면 기본으로(다른 AI 모델 id가 남지 않게)
      if (op.model !== undefined || op.provider !== undefined) role.model = typeof op.model === "string" ? op.model : "";
      applyRoleOp({ op: "save", role });
    }
    // 봇 폴더 ABOUT.md — 정체성이 바뀌면 다시 씀, 이름만 바뀌면 제목 줄만.
    // 한계: H4 이후 봇이 ABOUT에 덧붙인 내용도 정체성을 바꾸면 덮임 → H4에서 다시 봄.
    if (mission !== undefined || op.name !== undefined) {
      const title = b.name || listRoles().find((r) => r.id === op.id)?.name || op.id;
      const a = join(botHome(op.id), "ABOUT.md");
      mkdirSync(botHome(op.id), { recursive: true });
      if (mission !== undefined || !existsSync(a)) writeFileSync(a, `# ${title}\n\n${mission ?? b.mission ?? ""}\n`);
      else writeFileSync(a, readFileSync(a, "utf8").replace(/^# .*$/m, `# ${title}`));
    }
  } else if (op.op === "delete") {
    return deleteBot(op.id, now).bots;
  } else if (op.op === "uninstall") {
    if (!has(bots, op.id)) throw new Error("not a bot");
    delete bots[op.id];
    writeStored(s);
  } else throw new Error("unknown op");
  return listBots();
}

// 휴지통에 못 보낸 채 남은 삭제 폴더(창이 닫혔거나 휴지통 실패) — 봇 홈이 열릴 때 다시 부탁하게 목록으로(#1399 리뷰)
export function deletedFolders(): string[] {
  try { return readdirSync(botsDir(), { withFileTypes: true }).filter((d) => d.isDirectory() && /^\.deleted-[a-z0-9-]+-\d+$/.test(d.name)).map((d) => join(botsDir(), d.name)); }
  catch { return []; }
}

// 봇 삭제(#1399) — 커스텀 봇은 역할까지, 기본 역할 봇은 목록에서만(파이프라인이 id로 부름).
// 봇 폴더는 같은 bots 폴더 안 ".deleted-<id>-<시각>"으로 비켜 둠 → 같은 이름으로 다시 만든 봇이 옛 정체성·기억을 물려받지 않게.
// 휴지통으로 보내기는 화면이 데스크톱 메인에 부탁(서버는 OS 휴지통을 못 씀). trashed = 비켜 둔 경로.
export function deleteBot(id: string, now = Date.now()): { bots: Bot[]; trashed?: string } {
  const s = stored();
  if (!has(s.bots!, id) || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) throw new Error("not a bot"); // 손댄 파일의 "../x" 같은 키로 폴더 밖을 건드리지 않게
  const dir = botHome(id);
  const trashed = existsSync(dir) ? join(botsDir(), `.deleted-${id}-${now}`) : undefined;
  if (trashed) renameSync(dir, trashed); // 폴더 먼저 — 못 옮기면 역할도 안 지움
  try {
    if (builtinRoles().some((b) => b.id === id)) { delete s.bots![id]; writeStored(s); }
    else applyRoleOp({ op: "delete", id }); // 커스텀 역할 + bots 칸
  } catch (e) {
    if (trashed) try { renameSync(trashed, dir); } catch { /* 되돌리기 실패 — .deleted-* 로 남음(목록엔 봇 그대로) */ }
    throw e;
  }
  return { bots: listBots(), trashed };
}
