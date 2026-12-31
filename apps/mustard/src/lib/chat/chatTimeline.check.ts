// chatTimeline 점검 — node --experimental-strip-types src/lib/chat/chatTimeline.check.ts
import assert from "node:assert";
import { applyEvent, extractImages, itemsFromClaudeTranscript, takeCursor, turnCut, type ChatItem, type Timeline } from "./chatTimeline.ts";

const saved: string[] = [];
const save = (b64: string, mime: string) => { saved.push(`${mime}:${b64.length}`); return `img${saved.length}`; };
const t: Timeline = { items: [], streaming: "", busy: true };
const ev = (e: Record<string, unknown>) => applyEvent(t, e, save);

// 글 조각 → 도구가 끼어들면 굳힘 → assistant 전체 글이 그 자리를 덮음(중복 없음)
ev({ type: "assistant_delta", delta: "파일을 " }); ev({ type: "assistant_delta", delta: "읽을게요" });
assert.strictEqual(t.streaming, "파일을 읽을게요");
ev({ type: "tool_use", message: "Read", data: { toolName: "Read", id: "t1", input: null, streaming: true } });
assert.deepStrictEqual(t.items.map((i) => i.k), ["text", "tool"]);
assert.strictEqual(t.streaming, "");
ev({ type: "tool_use", data: { toolName: "Read", id: "t1", input: { file_path: "/a.txt" }, update: true } });
ev({ type: "assistant", message: "파일을 읽을게요." });
assert.deepStrictEqual(t.items.map((i) => i.k), ["text", "tool"], "assistant가 굳힌 글을 덮음");
assert.deepStrictEqual(t.items[0], { k: "text", text: "파일을 읽을게요." });
const tool = t.items[1];
assert.ok(tool.k === "tool" && tool.input === '{"file_path":"/a.txt"}');
// 결과 — 스크린샷(MCP 꼴) 떼어 냄
const png = "A".repeat(200);
ev({ type: "tool_result", message: JSON.stringify([{ type: "text", text: "찍음" }, { type: "image", data: png, mimeType: "image/jpeg" }]), data: { toolUseId: "t1" } });
const r = t.items[1];
assert.ok(r.k === "tool" && r.result === "찍음" && r.images?.[0] === "img1" && !r.error);
assert.deepStrictEqual(saved, ["image/jpeg:200"]);
// 다음 답 → 완료
ev({ type: "assistant_delta", delta: "끝" }); ev({ type: "assistant", message: "끝났어요" });
ev({ type: "complete", message: "끝났어요", data: { inputTokens: 3, outputTokens: 5, costUsd: 0.01, durationMs: 900 } });
assert.deepStrictEqual(t.items.map((i) => i.k), ["text", "tool", "text", "done"]);
assert.strictEqual(t.busy, false);
// 오류 결과·모르는 도구 결과는 무시
ev({ type: "tool_use", data: { toolName: "Bash", id: "t2" } });
ev({ type: "tool_result", message: "denied", data: { toolUseId: "t2", isError: true } });
ev({ type: "tool_result", message: "x", data: { toolUseId: "nope" } });
const b = t.items.at(-1)!;
assert.ok(b.k === "tool" && b.error === true && b.result === "denied");
// 멈춤 — 흘러오던 글은 남기고 멈춤 표시
ev({ type: "assistant_delta", delta: "하던 말" }); ev({ type: "interrupted" });
assert.deepStrictEqual(t.items.slice(-2).map((i) => i.k), ["text", "stopped"]);
// 오류 메시지가 data 안에만 있어도
ev({ type: "error", message: "", data: { error: { message: "login needed" } } });
assert.deepStrictEqual(t.items.at(-1), { k: "error", text: "login needed" });

// 이미지 추출 — Anthropic 꼴·글 속 data URL·평문
const a = extractImages(JSON.stringify({ content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD" } }] }));
assert.deepStrictEqual(a.images, [{ base64: "QUJD", mime: "image/png" }]);
const d = extractImages(`shot: data:image/png;base64,${"B".repeat(120)} done`);
assert.strictEqual(d.text, "shot: [image] done"); assert.strictEqual(d.images.length, 1);
assert.deepStrictEqual(extractImages("plain {not json"), { text: "plain {not json", images: [] });
// 도구 뒤 다른 글이 오면 도구 앞 글을 덮지 않음(리뷰)
const t3: Timeline = { items: [], streaming: "", busy: true };
applyEvent(t3, { type: "assistant_delta", delta: "먼저 읽어 볼게요" }, save);
applyEvent(t3, { type: "tool_use", data: { toolName: "Read", id: "r1" } }, save);
applyEvent(t3, { type: "tool_result", message: "ok", data: { toolUseId: "r1" } }, save);
applyEvent(t3, { type: "assistant", message: "다 읽었어요. 결과는 이래요" }, save);
assert.deepStrictEqual(t3.items.map((i) => (i.k === "text" ? i.text : i.k)), ["먼저 읽어 볼게요", "tool", "다 읽었어요. 결과는 이래요"]);

// 짧은 앞글이 뒤 글 앞부분과 같아도 도구 결과가 온 뒤면 덮지 않음(재리뷰)
const t4: Timeline = { items: [], streaming: "", busy: true };
applyEvent(t4, { type: "assistant_delta", delta: "네." }, save);
applyEvent(t4, { type: "tool_use", data: { toolName: "Read", id: "r2" } }, save);
applyEvent(t4, { type: "tool_result", message: "ok", data: { toolUseId: "r2" } }, save);
applyEvent(t4, { type: "assistant", message: "네. 결과는 이래요" }, save);
assert.deepStrictEqual(t4.items.map((i) => (i.k === "text" ? i.text : i.k)), ["네.", "tool", "네. 결과는 이래요"]);

// 컨텍스트 사용량 — 입력 + 캐시 읽기·쓰기
const t2: Timeline = { items: [], streaming: "", busy: true };
applyEvent(t2, { type: "complete", data: { inputTokens: 10, cacheReadTokens: 1000, cacheWriteTokens: 90, contextWindow: 200000 } }, save);
assert.deepStrictEqual([(t2.items[0] as { ctx?: number }).ctx, (t2.items[0] as { win?: number }).win], [1100, 200000]);

// CLI 기록 가져오기 — 사람 말·답·도구·결과, 시스템 줄·사이드체인 뺌
const L = (o: unknown) => JSON.stringify(o);
const tr = itemsFromClaudeTranscript([
  L({ type: "user", message: { content: "<command-name>/clear</command-name>" } }),
  L({ type: "user", message: { content: "a.txt 읽어줘" } }),
  L({ type: "assistant", message: { content: [{ type: "text", text: "읽을게요" }, { type: "tool_use", id: "u1", name: "Read", input: { file_path: "a.txt" } }] } }),
  L({ type: "assistant", isSidechain: true, message: { content: "서브" } }),
  L({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "u1", content: [{ type: "text", text: "hello" }] }] } }),
  "{broken",
  L({ type: "assistant", message: { content: [{ type: "text", text: "hello 래요" }] } }),
], save);
assert.deepStrictEqual(tr.map((i) => i.k), ["user", "text", "tool", "text"]);
const rt = tr[2]; assert.ok(rt.k === "tool" && rt.result === "hello" && rt.input === '{"file_path":"a.txt"}');
console.log("chatTimeline.check ok");

// #1358 다시 붙을 때 중복 거르기 — 이미 접은 번호는 건너뛰고, 번호 없는 이벤트(-1)는 늘 접음
{
  const st: { cur?: number } = { cur: 5 };
  assert.deepEqual([4, 5, 6, -1, 6, 7].map((n) => takeCursor(st, n)), [false, false, true, true, false, true]);
  assert.equal(st.cur, 7);
  const fresh: { cur?: number } = {};
  assert.equal(takeCursor(fresh, 1), true); assert.equal(fresh.cur, 1);
}

// #1374 백그라운드 작업 끝 알림 — 띄운 도구의 description을 이름으로, 없으면 CLI 요약, 실패 표시, 다른 milestone은 무시
{
  const t: Timeline = { items: [], streaming: "", busy: false };
  applyEvent(t, { type: "tool_use", data: { id: "toolu_a", toolName: "Agent", input: { description: "Review PR #78 diff", prompt: "…" } } }, save);
  applyEvent(t, { type: "milestone", message: "", data: { kind: "task_notification", status: "completed", toolUseId: "toolu_a" } }, save);
  applyEvent(t, { type: "milestone", message: 'Background command "sleep" completed', data: { kind: "task_notification", status: "failed", toolUseId: "toolu_x" } }, save);
  applyEvent(t, { type: "milestone", message: "other", data: {} }, save);
  assert.deepStrictEqual(t.items.slice(1), [{ k: "bg", text: "Review PR #78 diff" }, { k: "bg", text: 'Background command "sleep" completed', state: "failed" }]);
  // 입력이 2000자로 잘린 긴 프롬프트여도 이름을 꺼냄, 멈춤 상태
  applyEvent(t, { type: "tool_use", data: { id: "toolu_b", toolName: "Agent", input: { description: 'Say "hi"', prompt: "x".repeat(5000) } } }, save);
  applyEvent(t, { type: "milestone", message: "", data: { kind: "task_notification", status: "killed", toolUseId: "toolu_b" } }, save);
  assert.deepStrictEqual(t.items.at(-1), { k: "bg", text: 'Say "hi"', state: "stopped" });
  // 흘러오던 글 중간에 알림 → 뒤에 온 같은 글의 전체본은 굳힌 자리를 덮음(앞부분 중복 없음)
  const u: Timeline = { items: [], streaming: "", busy: true };
  applyEvent(u, { type: "assistant_delta", delta: "앞 글" }, save);
  applyEvent(u, { type: "milestone", message: "m", data: { kind: "task_notification", status: "completed" } }, save);
  applyEvent(u, { type: "assistant", message: "앞 글 이어서" }, save);
  assert.deepStrictEqual(u.items, [{ k: "text", text: "앞 글 이어서" }, { k: "bg", text: "m" }]);
}
// #1535 꺼진 세션의 답이 끊겼나
{
  const u: ChatItem = { k: "user", text: "q" }, note: ChatItem = { k: "note", title: "", text: "1", at: 1, code: "cont" };
  assert.ok(turnCut([u], "text"), "보낸 말만 남음");
  assert.ok(turnCut([u, { k: "tool", id: "t", name: "Bash" }, { k: "bg", text: "b" }], "tool_result"), "도구 쓰던 중");
  assert.ok(turnCut([u, { k: "done" }, u], "text"), "앞 턴은 끝났고 새 턴이 끊김");
  assert.ok(!turnCut([u], "status"), "앱이 닫힌 사이 제대로 끝남");
  assert.ok(turnCut([u], "error"), "앱이 닫힌 사이 오류로 끝남 — 화면엔 아무 줄이 없음");
  assert.ok(!turnCut([u, { k: "error", text: "e" }], "error"), "오류 줄이 이미 보임");
  assert.ok(!turnCut([u], undefined), "SNA 기록 없음 = 모름");
  assert.ok(!turnCut([u, { k: "done" }, note], "text"), "끝난 뒤 노트");
  assert.ok(!turnCut([u, { k: "stopped" }], "text"), "이미 표시됨");
  assert.ok(!turnCut([], "text"), "빈 채팅");
}
