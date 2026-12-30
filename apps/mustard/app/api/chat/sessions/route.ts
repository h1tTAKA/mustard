// 채팅 탭·기록(#1341) — GET ?root= 열린 탭 / ?root=&history=1 기록(최근 순) / ?root=&cli=1 터미널에서 했던 Claude 대화 / ?root=&q= 본문 검색(#1436)
// POST {root, op, ...}: create{provider,model?,effort?,mode?} · options{id,provider?,model?,effort?,mode?} · close{id}(보관) · reopen{id} · delete{id}
//   · import{cc}(CLI 대화 가져오기) · handoff{id}(터미널로 넘기기 — 채팅 에이전트를 끄고 CLI 대화 id를 돌려줌)
import { basename, isAbsolute } from "node:path";
import { isBotHome } from "@/lib/crew/crewBotPrompt";
import { listRequests } from "@/lib/crew/crewBotRequests";
import { crossSite } from "@/lib/crew/crewPolicy";
import { asProvider, openRepoChat, resumeHere, searchChats, closeChat, createChat, deleteChat, handoffChat, historyChats, importCliSession, listChats, listCliSessions, reopenChat, setOptions, cancelCont, type ChatMeta } from "@/lib/chat/chatSessions";

export const runtime = "nodejs";

// #1505 봇 대화가 다루는 레포 — 레포 대화는 일하는 폴더, 넘겨받은 요청은 보낸 레포(화면이 "레포 열기"를 띄움)
function withRepo(root: string, chats: ChatMeta[]): (ChatMeta & { repo?: string })[] {
  const by = new Map<string, string>();
  try { for (const r of listRequests(basename(root))) if (r.chatId && "term" in r.from && isAbsolute(r.from.term)) by.set(r.chatId, r.from.term); } catch { /* 지운 봇·못 읽음 — 없이 */ }
  return chats.map((c) => { const repo = c.origin === "repo" ? c.cwd : by.get(c.id); return repo ? { ...c, repo } : c; });
}

export async function GET(request: Request): Promise<Response> {
  const sp = new URL(request.url).searchParams;
  const root = sp.get("root") ?? "";
  if (!isAbsolute(root)) return Response.json({ ok: false, error: "absolute root required" }, { status: 400 });
  if (sp.get("cli")) return Response.json({ ok: true, sessions: listCliSessions(root) });
  if (sp.get("q") !== null) { // #1436 본문 검색 — 글 내용을 돌려주므로 앱 창에서만(리뷰)
    if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
    return Response.json({ ok: true, ...searchChats(root, sp.get("q") ?? "") });
  }
  const chats = sp.get("history") ? historyChats(root) : listChats(root);
  return Response.json({ ok: true, chats: isBotHome(root) ? withRepo(root, chats) : chats });
}

export async function POST(request: Request): Promise<Response> {
  let b: Record<string, unknown>;
  try { b = await request.json(); } catch { return Response.json({ ok: false, error: "bad json" }, { status: 400 }); }
  const root = typeof b.root === "string" ? b.root : "";
  if (!isAbsolute(root)) return Response.json({ ok: false, error: "absolute root required" }, { status: 400 });
  const id = typeof b.id === "string" ? b.id : "";
  switch (b.op) {
    case "create": {
      if (b.origin === "repo" && crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
      try { return Response.json({ ok: true, chat: createChat(root, asProvider(b.provider), { model: typeof b.model === "string" ? b.model : undefined, effort: typeof b.effort === "number" ? b.effort : undefined, mode: b.mode === "plan" || b.mode === "full" ? b.mode : undefined, ...(b.origin === "repo" && typeof b.cwd === "string" ? { origin: "repo" as const, cwd: b.cwd } : {}) }) }); }
      catch (e) { return Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 }); } // 레포 대화의 틀린 폴더 등
    }
    // #1420 레포 대화 — 이 봇·이 레포의 열린 대화 또는 새로(봇 폴더 root·절대 경로의 있는 폴더만, 아니면 400)
    case "repo-open": {
      if (crossSite(request)) return Response.json({ ok: false, error: "cross-site" }, { status: 403 });
      try { return Response.json({ ok: true, chat: openRepoChat(root, typeof b.cwd === "string" ? b.cwd : "", asProvider(b.provider), { model: typeof b.model === "string" ? b.model : undefined, mode: b.mode === "plan" || b.mode === "full" ? b.mode : undefined }) }); }
      catch (e) { return Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 400 }); }
    }
    case "options": { const chat = await setOptions(root, id, b); return Response.json({ ok: !!chat, chat }); }
    case "close": return Response.json({ ok: await closeChat(root, id) });
    case "reopen": { const chat = reopenChat(root, id); return Response.json({ ok: !!chat, chat }); }
    case "delete": return Response.json({ ok: await deleteChat(root, id) });
    case "import": { const chat = typeof b.cc === "string" ? importCliSession(root, b.cc) : null; return Response.json({ ok: !!chat, chat }); }
    case "cont-off": return Response.json({ ok: cancelCont(root, id) }); // #1467 한도 뒤 이어가기 안 함
    case "resume-here": { const chat = resumeHere(root, id); return Response.json({ ok: !!chat, chat }); }
    case "handoff": { const r = await handoffChat(root, id); return Response.json({ ok: !!r, ...r }); }
  }
  return Response.json({ ok: false, error: "bad op" }, { status: 400 });
}
