// 봇 폴더 파일(#1418 H7) — GET ?bot= 목록(깊이 3·최대 300) / ?bot=&path= 읽기(글자 파일 200KB까지, 비밀처럼 보이는 줄은 가림).
// 봇 폴더 밖은 못 읽음(실경로가 봇 폴더 안인지 — `..`·심볼릭 링크로 밖에 닿지 않게). 숨김(.으로 시작)·임시(.tmp)는 안 보임. 읽기만 — 고치기는 편집기로.
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { botHome, listBots } from "@/lib/crew/crewBots";
import { isSecret } from "@/lib/crew/crewBotTidy";

export const runtime = "nodejs";
const MAX_DEPTH = 3, MAX_ENTRIES = 300, MAX_BYTES = 200_000;
const err = (e: unknown, status = 400) => Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status });
const hidden = (name: string) => name.startsWith(".") || name.endsWith(".tmp");
// 앱이 쓰는 내부 기록 — 목록에서만 뺌(사람이 볼 것은 ABOUT·기억·스킬·봇이 만든 파일, #1490)
const INTERNAL = new Set(["items.json", "automations.json", "requests.json", "offers.json", "suggestions.json", "look.json", "tidy.json", "tools.json"]);
type Entry = { path: string; dir: boolean; size: number; mtime: number };

function list(root: string): { entries: Entry[]; more: boolean } {
  const entries: Entry[] = [];
  let more = false;
  const walk = (dir: string, depth: number) => {
    let names: string[] = [];
    try { names = readdirSync(dir).filter((n) => !hidden(n) && !(depth === 1 && INTERNAL.has(n))).sort(); } catch { return; }
    for (const n of names) {
      if (entries.length >= MAX_ENTRIES) { more = true; return; }
      const p = join(dir, n);
      let st; try { st = lstatSync(p); } catch { continue; }
      if (st.isSymbolicLink()) continue; // 링크는 따라가지 않음(봇 폴더 밖일 수 있음)
      entries.push({ path: relative(root, p).split(sep).join("/"), dir: st.isDirectory(), size: st.size, mtime: st.mtimeMs });
      if (st.isDirectory() && depth < MAX_DEPTH) walk(p, depth + 1);
    }
  };
  walk(root, 1);
  return { entries, more };
}

export async function GET(request: Request): Promise<Response> {
  const sp = new URL(request.url).searchParams;
  const bot = sp.get("bot") ?? "", path = sp.get("path");
  if (!listBots().some((b) => b.id === bot)) return err("not a bot");
  let root: string;
  try { root = realpathSync(botHome(bot)); } catch { return err("no bot folder"); }
  if (path === null) return Response.json({ ok: true, root, ...list(root) });
  if (!path || path.split("/").some((part) => !part || hidden(part))) return err("bad path");
  let real: string;
  try { real = realpathSync(join(root, path)); } catch { return err("no such file", 404); }
  if (!real.startsWith(root + sep)) return err("outside the bot folder", 403);
  if (relative(root, real).split(sep).some(hidden)) return err("bad path"); // 링크가 숨김 파일(.env 등)을 가리켜도 안 됨(리뷰)
  const st = lstatSync(real);
  if (!st.isFile()) return err("not a file");
  if (st.size > MAX_BYTES) return Response.json({ ok: true, path, size: st.size, tooBig: true });
  const buf = readFileSync(real);
  if (buf.includes(0)) return Response.json({ ok: true, path, size: st.size, binary: true });
  const text = buf.toString("utf8").split("\n").map((l) => (isSecret(l) ? "[secret hidden]" : l)).join("\n");
  return Response.json({ ok: true, path, size: st.size, mtime: st.mtimeMs, text });
}
