// 봇 자동화 이벤트 조회(#1408) — gh(사용자 로그인 그대로)·트래커 배정 목록에서 "최근 것"을 읽어 이벤트 목록으로. 서버 전용.
// 새 것 고르기(본 것 빼기)는 실행기가. 머지·라벨은 "최근 바뀐 순"(오래된 PR·이슈가 오늘 머지·라벨돼도 잡히게, 리뷰). 여기는 조회·모양 맞추기·거르기만 — 명령 실행은 주입(점검은 가짜로).
// 거름: crew/ 브랜치 PR·실행(봇·Crew가 만든 것), "(Mustard)"로 끝나는 코멘트(봇이 단 것 — 자기 코멘트로 다시 깨는 고리 방지).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readTrackerAssigned } from "../trackerSync.ts";
import type { When } from "./crewBotAutomations.ts";

export type EventWhen = Extract<When, { kind: "event" }>;
export type BotEvent = { id: string; title: string; url: string; by?: string; text: string };
export type Runner = (cmd: string, args: string[]) => Promise<string>;

const TEXT_MAX = 4000, TITLE_MAX = 200, MINE = /\(Mustard\)\s*$/, CREW = /^crew\//;
const pexec = promisify(execFile);
export const ghRunner: Runner = async (cmd, args) => (await pexec(cmd, args, { timeout: 30_000, maxBuffer: 5_000_000 })).stdout;

// gh 실패 → 사람이 할 일 한 줄
export function whyFailed(e: unknown): string {
  const err = e as { code?: string; stderr?: string; message?: string };
  if (err?.code === "ENOENT") return "gh not found — install GitHub CLI (cli.github.com)";
  const msg = String(err?.stderr || err?.message || e);
  if (/auth login|not logged in|authentication/i.test(msg)) return "gh not logged in — run: gh auth login";
  if (/Could not resolve to a Repository|Not Found|HTTP 404/i.test(msg)) return "repository not found or no access";
  return msg.split("\n").find((l) => l.trim())?.trim().slice(0, 200) || "check failed";
}

type Row = Record<string, unknown>;
const json = (s: string): Row[] => { const j = JSON.parse(s || "[]"); return Array.isArray(j) ? j : []; };
const str = (v: unknown) => (typeof v === "string" ? v : "");
const login = (v: unknown) => str((v as Row | undefined)?.login);
const clip = (s: string) => (s.length > TEXT_MAX ? `${s.slice(0, TEXT_MAX)}…` : s);

export async function fetchEvents(w: EventWhen, run: Runner = ghRunner, tracker = readTrackerAssigned): Promise<BotEvent[]> {
  let out: BotEvent[];
  if (w.source !== "github") {
    const list = tracker(w.source);
    if (!list) throw new Error(`${w.source} list not available — connect ${w.source === "linear" ? "Linear" : "Jira"} in Settings`);
    out = list.map((i) => ({ id: `a${i.key}`, title: `${i.key} ${i.title}`, url: i.url, text: clip(i.body ?? "") }));
  } else {
    const R = ["-R", w.repo];
    switch (w.event) {
      case "issue_opened":
        out = json(await run("gh", ["issue", "list", ...R, "--state", "all", "--limit", "20", "--json", "number,title,body,url,author"])).map((i) => ({ id: `i${i.number}`, title: `#${i.number} ${str(i.title)}`, url: str(i.url), by: login(i.author), text: clip(str(i.body)) }));
        break;
      case "pr_opened":
        out = json(await run("gh", ["pr", "list", ...R, "--state", "all", "--limit", "20", "--json", "number,title,body,url,author,headRefName"])).filter((p) => !CREW.test(str(p.headRefName)))
          .map((p) => ({ id: `p${p.number}`, title: `PR #${p.number} ${str(p.title)}`, url: str(p.url), by: login(p.author), text: clip(str(p.body)) }));
        break;
      case "pr_merged":
        out = json(await run("gh", ["pr", "list", ...R, "--state", "merged", "--search", "sort:updated-desc", "--limit", "20", "--json", "number,title,url,author,headRefName"])).filter((p) => !CREW.test(str(p.headRefName)))
          .map((p) => ({ id: `m${p.number}`, title: `PR #${p.number} merged: ${str(p.title)}`, url: str(p.url), by: login(p.author), text: "" }));
        break;
      case "labeled":
        out = json(await run("gh", ["issue", "list", ...R, "--label", w.label ?? "", "--state", "open", "--search", "sort:updated-desc", "--limit", "30", "--json", "number,title,body,url,author"])).map((i) => ({ id: `l${i.number}`, title: `#${i.number} ${str(i.title)}`, url: str(i.url), by: login(i.author), text: clip(str(i.body)) }));
        break;
      case "ci_failed":
        out = json(await run("gh", ["run", "list", ...R, ...(w.branch ? ["--branch", w.branch] : []), "--limit", "20", "--json", "databaseId,conclusion,name,displayTitle,url,headBranch"]))
          .filter((r) => r.conclusion === "failure" && !CREW.test(str(r.headBranch)))
          .map((r) => ({ id: `r${r.databaseId}`, title: `CI failed: ${str(r.name)} (${str(r.headBranch)})`, url: str(r.url), text: str(r.displayTitle) }));
        break;
      case "comment":
        out = json(await run("gh", ["api", `repos/${w.repo}/issues/comments?sort=created&direction=desc&per_page=30`])).filter((c) => !MINE.test(str(c.body)))
          .map((c) => ({ id: `c${c.id}`, title: `Comment on ${str(c.html_url).replace(/^https:\/\/github\.com\/[^/]+\/[^/]+\/(issues|pull)\/(\d+).*$/, "#$2")}`, url: str(c.html_url), by: login(c.user), text: clip(str(c.body)) }));
        break;
      default: out = [];
    }
  }
  out = out.map((e) => ({ ...e, title: e.title.replace(/\s+/g, " ").slice(0, TITLE_MAX) })); // 남이 쓴 제목도 짧게(리뷰)
  const needle = w.contains?.toLowerCase();
  return needle ? out.filter((e) => `${e.title}\n${e.text}`.toLowerCase().includes(needle)) : out;
}
