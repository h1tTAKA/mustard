// 봇 스킬(#1428 H11) — 봇 폴더 skills/<이름>/SKILL.md. 서버 전용.
// 스킬 = 되풀이하는 일의 절차서. 지시문엔 목록(이름·설명)만 넣고 본문은 봇이 쓸 때 읽음.
// 앞머리(--- name: / description: ---)가 있으면 그 설명, 없으면 본문 첫 줄. 이름 규칙 밖·64KB 넘는 파일·20개 넘는 것은 빠짐(skipped로 셈).
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const SKILL_MAX = 20, SKILL_BYTES = 64 * 1024, NAME_RE = /^[\w-]{1,64}$/;
const DESC_MAX = 300;
export type Skill = { name: string; description: string; path: string };

// 앞머리의 description(한 줄). 없으면 첫 내용 줄(제목 # 뗌).
export function describe(text: string): string {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const d = fm && /^description:\s*(.+)$/m.exec(fm[1])?.[1];
  const body = fm ? text.slice(fm[0].length) : text;
  const first = body.split("\n").map((l) => l.replace(/^#+\s*/, "").trim()).find(Boolean) ?? "";
  return (d ? d.trim().replace(/^(["'])(.*)\1$/, "$2") : first).replace(/\s+/g, " ").trim().slice(0, DESC_MAX);
}

export function listSkills(home: string): { skills: Skill[]; skipped: number } {
  const dir = join(home, "skills");
  if (!existsSync(dir)) return { skills: [], skipped: 0 };
  try { if (!lstatSync(dir).isDirectory()) return { skills: [], skipped: 1 }; } catch { return { skills: [], skipped: 0 }; } // skills 자체가 링크면 안 읽음(봇 폴더 밖, 리뷰)
  let names: string[];
  try { names = readdirSync(dir).sort(); } catch { return { skills: [], skipped: 0 }; }
  const skills: Skill[] = [];
  let skipped = 0;
  for (const name of names) {
    if (name.startsWith(".")) continue; // 숨김(.DS_Store 등)은 스킬 아님 — 셈에서도 뺌
    const path = join(dir, name, "SKILL.md");
    try {
      // 링크는 안 따라감 — 봇 폴더 밖 파일이 지시문에 들어오지 않게
      if (!NAME_RE.test(name) || !lstatSync(join(dir, name)).isDirectory() || !lstatSync(path).isFile() || lstatSync(path).size > SKILL_BYTES || skills.length >= SKILL_MAX) { skipped++; continue; }
      skills.push({ name, description: describe(readFileSync(path, "utf8")), path });
    } catch { skipped++; } // SKILL.md 없음 등
  }
  return { skills, skipped };
}
