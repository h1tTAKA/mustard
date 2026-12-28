// botLine 점검(#1488) — 둘째 줄 우선순위, 상태, 정렬(고정이 늘 위)
import assert from "node:assert/strict";
import { lineOf, needsOf, sortRows, tierOf } from "./botLine.ts";

const t = (k: string, v?: Record<string, string | number>) => `${k}${v ? ` ${Object.values(v).join(" ")}` : ""}`;
const act = (p = {}) => ({ busy: false, ask: false, needs: 0, at: 0, asks: [], needItems: [], ...p });
const line = (p: object | undefined) => lineOf(t, p && act(p), "소개", () => "09:00");

assert.equal(line(undefined).text, "소개", "아직 못 읽음 = 소개");
assert.equal(line({}).text, "소개");
assert.equal(line({ next: { name: "PR 보기", at: 1 } }).text, "bots.line.next 09:00 PR 보기");
assert.equal(line({ next: { name: "x", at: 1 }, last: { text: "다 했어요", me: false } }).text, "다 했어요");
assert.equal(line({ last: { text: "해 줘", me: true } }).text, "bots.line.me 해 줘");
assert.equal(line({ paused: 1, last: { text: "x", me: false } }).text, "bots.paused");
assert.deepEqual(line({ paused: 1, busy: true }), { text: "bots.tier.busy", tone: "busy" }, "멈춰도 하던 일은 일하는 중");
assert.equal(line({ busy: true, running: "아침 점검" }).text, "bots.line.running 아침 점검");
assert.deepEqual(line({ busy: true, needs: 1, needItems: [{ n: 2, title: "승인" }] }), { text: "#2 승인", tone: "needs" });
assert.equal(line({ needs: 1, needItems: [{ n: 2, title: "승인" }], asks: [{ chatId: "c", title: "", tool: "Bash" }] }).text, "bots.line.perm", "권한 요청이 할 일보다 먼저");
assert.equal(line({ asks: [{ chatId: "c", title: "", tool: "AskUserQuestion", kind: "question" }] }).text, "bots.line.question");

assert.equal(needsOf(act({ needs: -1 })), 0, "못 읽음(-1)은 0");
assert.equal(needsOf(act({ needs: 2, asks: [{ chatId: "c", title: "", tool: "Bash" }] })), 3);
assert.equal(tierOf(act({ paused: 1 }), false), "paused");
assert.equal(tierOf(act({ paused: 1 }), true), "unread");

const row = (id: string, tier: "needs" | "idle", at: number, createdAt = 0) => ({ id, name: id, tier, at, createdAt });
const rows = [row("b", "idle", 9), row("a", "needs", 1), row("c", "idle", 5, 99)];
const ids = (s: "active" | "recent" | "created" | "name", pin: string[] = []) => sortRows(rows, s, pin).map((r) => r.id).join("");
assert.equal(ids("active"), "abc"); assert.equal(ids("recent"), "bca"); assert.equal(ids("created"), "cba"); assert.equal(ids("name"), "abc");
assert.equal(ids("active", ["c", "b"]), "cba", "고정은 고정한 순서로 맨 위");
assert.equal(ids("name", ["없는봇"]), "abc");
assert.deepEqual(sortRows([row("old", "idle", 0, 1), row("talked", "idle", 50, 2), row("new", "idle", 0, 90)], "active", []).map((r) => r.id), ["new", "talked", "old"], "대화 없는 새 봇은 만든 때로");
console.log("botLine ok");
