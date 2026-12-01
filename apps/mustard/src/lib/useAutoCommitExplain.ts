"use client";
// 커밋 자동 설명(#1054) — 새 커밋이 생기면 그 커밋 파일들의 변경 구간을 "이 변경 설명"과 같은 방식으로 미리 설명·저장.
// diff를 열면 이미 설명이 붙어 있음. 커밋에만(워킹트리 diff X). 설정 > git "커밋 변경 자동 설명".
// 레포별 상태(localStorage) = { since: 마지막 확인 커밋 시각(초), done: 처리한 hash }. 처음 켜면 지금부터(옛 이력 X), 끄면 상태 삭제.
import { useEffect, useMemo, useRef } from "react";
import { useLocale, useSetting, withModel, GKEYS, GIT_DEFAULTS, CUKEYS, CATCHUP_DEFAULTS } from "@mustard/core";
import type { AgentProviderKind, ProviderSettings } from "@mustard/core";
import { parseDiff, groupHunks, diffMark, DIFF_SEP, noteStoreKey, loadNotes, saveNote, explainDiffText } from "@/lib/hunkNotes";
import { buildSessionItem } from "@/lib/sessionCard";
import { useCatchupRepoPrefs } from "@/lib/useCatchupRepoPrefs";
import { beginBusy } from "@/lib/catchupBusy";
import { isFailedNote, RUNTIME_FAIL_PREFIXES } from "@/lib/failText";
import { translate } from "@mustard/core/messages";

// #1056 캐치업 연동 — 파일 하나 설명이 끝나면 캐치업 카드(kind diff)로. key에 hash·파일을 담아 카드에서 diff를 열 수 있게.
export const CATCHUP_ITEM_EVENT = "nunopi:catchup-item"; // detail = { root, item } — 같은 창 캐치업이 즉시 추가
export const diffItemKey = (hash: string, file: string) => `diff|${hash}|${file}`;
export const parseDiffItemKey = (key: string) => { const m = /^diff\|([0-9a-fA-F]{4,64})\|(.+)$/.exec(key); return m ? { hash: m[1], file: m[2] } : null; };

const POLL_MS = 30_000;
// #1264 지금 요약 중인 세션(레포\0해시) — 효과가 다시 돌아 새 줄이 생겨도 같은 커밋을 동시에 두 번 요약하지 않게(리뷰). 모듈 전역.
const flying = new Set<string>();
const NONE_GRACE_MS = 15 * 60_000, NONE_RETRY_MS = 60_000; // #1274 커밋 뒤 이 시간 안의 "세션 없음"은 1분마다 다시 확인(커밋 뒤 테스트처럼 긴 명령도, 리뷰). 한계: 커밋 뒤 15분 넘게 도는 명령은 놓침
const RETRY_MS = [5_000, 20_000, -1]; // #1093 덩어리 재시도 간격(-1 = 마지막 시도)
const EXPLAIN_CONCURRENCY = 4; // #1090 덩어리 설명 동시 호출 수(AI CLI 동시 실행 — 너무 많으면 레이트 리밋)
// 설명 가치 없는 파일 — 문서·lockfile·이미지 등(삭제 파일은 상태 D로 따로 거름).
const SKIP_FILE = /\.(md|mdx|markdown|txt|rst|adoc|lock|png|jpe?g|gif|webp|avif|bmp|ico|svg|pdf|zip|gz|tgz|7z|rar|mp3|wav|ogg|flac|m4a|aac|mp4|mov|webm|avi|mkv|woff2?|ttf|otf|eot|wasm|exe|dll|so|dylib|bin)$|(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i;

// #1409 60초 제한 — 서버가 멈춘 요청 하나가 그 줄(diff·세션)을 창이 닫힐 때까지 막지 않게(리뷰)
// git-show는 큰 커밋에서 느릴 수 있어 3분(60초면 같은 커밋에서 계속 실패해 뒤 커밋까지 막힘, 리뷰)
const post = (url: string, body: unknown, ms = url.endsWith("/git-show") ? 180_000 : 60_000) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) }).then((r) => r.json());

export function useAutoCommitExplain(root: string, providerId: AgentProviderKind, providerSettings: ProviderSettings) {
  const repoPrefs = useCatchupRepoPrefs(root); // #1239 이 레포만 끈 분석
  const autoOn = useSetting<boolean>(GKEYS.autoExplainCommits, GIT_DEFAULTS.autoExplainCommits) && !repoPrefs.isOff("diffAnalyze");
  const catchupOn = useSetting<boolean>(CUKEYS.enabled, CATCHUP_DEFAULTS.enabled);
  const diffProvider = useSetting<string>(CUKEYS.diffProvider, ""); // #1062 Diff AI("" = 워크스페이스 기본)
  const diffModel = useSetting<string>(CUKEYS.diffModel, "");
  // #1064 세션 분석 — Diff 분석과 따로 켜고 끔(같은 새 커밋 감시를 공유). AI·모델도 따로.
  const sessionsOn = useSetting<boolean>(CUKEYS.sessionsAnalyze, CATCHUP_DEFAULTS.sessionsAnalyze) && !repoPrefs.isOff("sessionsAnalyze");
  const sessProvider = useSetting<string>(CUKEYS.sessionsProvider, "");
  const sessModel = useSetting<string>(CUKEYS.sessionsModel, "");
  const on = catchupOn && (autoOn || sessionsOn); // #1062 캐치업 전체 끄면 전부 중지
  // #1239 레포 설정 받기 전엔 tick만 쉼(on에 섞으면 앱 켤 때마다 꺼짐 → 상태 지움 → 꺼진 동안 커밋·미룬 카드·되살리기가 날아감, 리뷰)
  const prefsLoaded = repoPrefs.loaded;
  const { locale } = useLocale();
  const pid = (diffProvider || providerId) as AgentProviderKind;
  const ps = useMemo(() => withModel(providerSettings, pid, diffModel), [providerSettings, pid, diffModel]);
  const spid = (sessProvider || providerId) as AgentProviderKind;
  const sps = useMemo(() => withModel(providerSettings, spid, sessModel), [providerSettings, spid, sessModel]);
  const cfg = useRef({ providerId: pid, providerSettings: ps, locale, diffOn: autoOn, sessOn: sessionsOn, spid, sps, loaded: prefsLoaded });
  useEffect(() => { cfg.current = { providerId: pid, providerSettings: ps, locale, diffOn: autoOn, sessOn: sessionsOn, spid, sps, loaded: prefsLoaded }; }, [pid, ps, locale, autoOn, sessionsOn, spid, sps, prefsLoaded]);

  useEffect(() => {
    if (!root) return;
    const stateKey = `nunopi:auto-explain:${root}`;
    if (!on) { try { localStorage.removeItem(stateKey); } catch { /* ignore */ } return; } // 다시 켜면 그때부터
    // pending = 세션 턴이 아직 안 끝나 카드를 미룬 커밋(#1064) — 다음 주기마다 다시, 20분 지나면 그대로 만듦
    type Pend = { hash: string; ts: number; ms?: number; subject: string; branch: string; at: number; early?: 1; retryAt?: number; merge?: boolean; errAt?: number; rv?: 1 }; // rv = 되살리기로 넣은 것(새 커밋 뒤에 처리)
    type State = { since: number; done: string[]; sessSince?: number; queued?: string[]; noSession?: string[]; hasCard?: string[]; from?: number; pending?: Pend[]; revived?: number; reviveTries?: number; reviveAt?: number; nsv?: number };
    const read = (): State | null => { try { return JSON.parse(localStorage.getItem(stateKey) || "null") as State | null; } catch { return null; } };
    const write = (st: State) => { try { localStorage.setItem(stateKey, JSON.stringify(st)); } catch { /* ignore */ } };
    let alive = true, busy = false, sbusy = false, fbusy = false; // #1264 diff 줄(busy)·세션 줄 세우기(sbusy)·세션 카드 만들기(fbusy)는 따로 돎
    let budget = 0; // #1235 주기마다 세션 카드 조회 5번까지(되살리기로 쌓여도 새 커밋 설명·서버를 오래 붙잡지 않게, 리뷰) — tick 시작에 채움

    // info = 카드 메타("브랜치 · 커밋 제목", #1062) — tool 필드에 담아 저장(스키마 변경 없이).
    // #1090 커밋의 모든 파일 덩어리를 한 작업 목록으로 → 동시 EXPLAIN_CONCURRENCY개씩 설명(차례로 하면 큰 커밋 하나에 수십 분).
    //  파일의 덩어리가 다 끝나면 그 파일 카드를 바로 — 카드 시각 = 커밋 시각(#1244 유저 결정, 예전 #1090은 끝난 시각).
    // #1093 opts — 복구용: only = 그 파일만, ts = 원래 카드 시각 유지, replace = 같은 key 카드 교체.
    const explainCommit = async (hash: string, info: string, opts: { only?: string; ts?: number; replace?: boolean; commitMs?: number } = {}) => {
      const list = await post("/api/repo/git-show", { path: root, hash });
      if (list?.ok !== true) throw new Error(list?.error || "git-show failed"); // 실패를 "파일 없음"으로 보고 완료 처리하지 않게(리뷰)
      const files = ((list?.files ?? []) as { status: string; path: string }[]).filter((f) => f.status !== "D" && !SKIP_FILE.test(f.path) && (!opts.only || f.path === opts.only));
      type FileJob = { path: string; store: string; texts: (string | null)[]; left: number };
      const jobs: { file: FileJob; i: number; h: ReturnType<typeof groupHunks>[number] }[] = [];
      const emit = (f: FileJob) => {
        const texts = f.texts.filter((x): x is string => !!x);
        if (!texts.length || !alive) return;
        const item = { key: diffItemKey(hash, f.path), kind: "diff", target: `${f.path} @${hash.slice(0, 7)}`, tool: info || "diff", ts: opts.ts ?? (opts.commitMs ? Math.min(opts.commitMs, Date.now()) : Date.now()), expl: texts.join(DIFF_SEP) }; // #1074 자르지 않음 · #1244 카드 시각 = 커밋 시각(늦게 끝나도 그 커밋 자리에, 유저 결정 — #1090 '끝난 순서대로 맨 위'에서 바뀜)
        // 늘 교체 — 같은 커밋을 다시 돌아도(끄고 켬·재시도) 카드가 두 번 안 생김(#1409 리뷰). key = diff|hash|file
        void post("/api/repo/stream", { root, items: [item], replace: true }).catch(() => { /* 기록 실패 — 화면엔 이벤트로 뜸 */ });
        window.dispatchEvent(new CustomEvent(CATCHUP_ITEM_EVENT, { detail: { root, item } }));
      };
      const ready: FileJob[] = []; // 이미 다 설명된 파일
      for (const f of files) { // #1074 커밋당 파일·구간 상한 없음 — 큰 커밋도 바뀐 코드 전부 캐치업에(유저 요청)
        if (!alive || !cfg.current.diffOn) return false; // #1239 도중에 (레포에서) diff 분석 끄면 멈춤 — 끝나지 않았다고 알림(done에 안 넣게, 리뷰)
        const d = await post("/api/repo/git-show", { path: root, hash, file: f.path });
        if (d?.ok !== true) throw new Error(d?.error || "git-show failed"); // 파일 하나 실패도 조용히 빠지지 않게(리뷰)
        const raw = String(d?.diff ?? "");
        if (!raw.trim() || /^Binary files /m.test(raw)) continue;
        const store = noteStoreKey(root, f.path, hash, undefined, cfg.current.locale); const have = loadNotes(store);
        const hunks = groupHunks(parseDiff(raw));
        const file: FileJob = { path: f.path, store, texts: hunks.map((h) => (have[h.diffText] ? diffMark(h) + have[h.diffText] : null)), left: 0 };
        hunks.forEach((h, i) => { if (!file.texts[i]) { file.left++; jobs.push({ file, i, h }); } }); // 이미 설명된 구간(버튼·재시도)은 건너뜀
        if (!file.left) ready.push(file);
      }
      ready.forEach(emit); // 파일을 다 읽은 뒤에 냄 — 도중 git-show가 실패해 다시 돌 때 같은 카드가 두 번 생기지 않게(리뷰)
      let next = 0;
      const worker = async () => {
        while (alive && cfg.current.diffOn && next < jobs.length) { // 도중에 끄면 남은 구간 안 함
          const { file, i, h } = jobs[next++];
          const { providerId: pid, providerSettings: ps, locale: loc } = cfg.current;
          for (const wait of RETRY_MS) { // #1093 실패면 잠시 뒤 다시(런타임 상한·일시 오류) — 최대 3번
            if (!alive || !cfg.current.diffOn) return; // 재시도 대기 뒤에도 다시 확인
            const endBusy = beginBusy(root, "diff"); // #1240 머리 줄 "만드는 중"(AI 호출 동안만)
            try { const text = await explainDiffText(h.diffText, pid, ps, loc).finally(endBusy); saveNote(file.store, h.diffText, text); file.texts[i] = diffMark(h) + text; break; }
            catch (e) {
              // #1409 끝내 실패(또는 10분 시간 초과 — 다시 해도 또 10분일 가능성이 큼) → 실패 문구로 카드에 남김.
              // 예전엔 카드에서 조용히 빠져 다시 안 봄(리뷰) — 실패 문구면 복구 주기(repairFailed)가 5·10분 뒤 다시(카드당 3번).
              const why = String((e as Error)?.message ?? e);
              if (wait < 0 || why === "timed out") { file.texts[i] = diffMark(h) + translate(loc, "provider.runtimeFailed", { msg: why.slice(0, 200) }); break; }
              await new Promise((r) => setTimeout(r, wait));
            }
          }
          if (--file.left === 0) emit(file); // 이 파일 끝 → 바로 카드
        }
      };
      await Promise.all(Array.from({ length: Math.min(EXPLAIN_CONCURRENCY, jobs.length) }, worker));
      return alive && cfg.current.diffOn; // 끝까지 했나(도중에 끄면 false — 그 커밋은 처리 완료로 안 적음, 다시 켜면 이어서)
    };

    // 미룬 세션 카드 — 턴 끝났으면(또는 20분 지남) 요약해서 카드로(카드 시각 = 커밋 시각, #1244), 세션 없으면 버림
    const flushPending = async () => {
      const st0 = read(); if (!st0?.pending?.length) return;
      const keep: Pend[] = [], skipped: Pend[] = [], noSession: string[] = []; // skipped = 이번 주기에 못 본 것 — 다음엔 먼저(오래 열린 세션들이 몫을 계속 차지하지 않게)
      for (const pd of [...st0.pending.filter((p) => !p.rv), ...st0.pending.filter((p) => p.rv)]) { // 새 커밋 먼저, 되살리기는 몫이 남을 때(리뷰)
        if (!alive) return;
        if (budget <= 0) { skipped.push(pd); continue; } // 이번 주기 몫 다 씀 — 다음 주기에
        if (!cfg.current.sessOn) continue; // 세션 분석 꺼짐 — 미룬 것도 버림
        const fk = `${root}\0${pd.hash}`;
        if (flying.has(fk)) { keep.push(pd); continue; } // 다른 줄이 지금 만드는 중
        if (pd.retryAt && Date.now() < pd.retryAt) { keep.push(pd); continue; } // #1262 오류 뒤 2분 쉼(30초 주기마다 두드리지 않게, 리뷰)
        if (Date.now() - pd.at > 60 * 60_000) { noSession.push(pd.hash); continue; } // 1시간 넘게 계속 실패 — 포기(되살리기도 다시 안 봄, 리뷰)
        const { spid: sp, sps: sset, locale: sl } = cfg.current;
        budget--;
        flying.add(fk);
        try {
        const endBusy = beginBusy(root, "session"); // #1240
        const r = await buildSessionItem(root, pd.hash, pd.ts, pd.subject, pd.branch, sp, sset, sl, Date.now() - pd.at > 20 * 60_000, !!pd.merge, pd.ms, !!pd.early).catch(() => "error" as const).finally(endBusy); // #1260 이미 요약 카드가 떠 있으면 원문 대체 문구로 덮지 않음(리뷰)
        if (r === "wait") {
          // #1260 턴이 아직 안 끝남 — 지금까지의 대화로 카드를 먼저 만들고(바로 보이게), 턴이 끝나면 전체 구간으로 다시 만들어 같은 카드를 교체
          if (!pd.early && budget > 0 && alive) {
            budget--;
            const endEarly = beginBusy(root, "session");
            const e = await buildSessionItem(root, pd.hash, pd.ts, pd.subject, pd.branch, sp, sset, sl, true, !!pd.merge, pd.ms, true).catch(() => "error" as const).finally(endEarly);
            if (typeof e === "object" && alive) {
              void post("/api/repo/stream", { root, items: [e] }).catch(() => {});
              window.dispatchEvent(new CustomEvent(CATCHUP_ITEM_EVENT, { detail: { root, item: e } }));
              keep.push({ ...pd, early: 1, errAt: undefined });
              continue;
            }
          }
          keep.push({ ...pd, errAt: undefined }); continue; // 오류 창은 연속 오류만(옛 오류 시각이 남아 나중 한 번에 버려지지 않게, 리뷰)
        }
        if (r === "error") { const at = pd.errAt ?? Date.now(); if (Date.now() - at < 30 * 60_000) keep.push({ ...pd, errAt: at, retryAt: Date.now() + 2 * 60_000 }); else noSession.push(pd.hash); continue; } // #1262 30분(2분 간격) — 패키징(서버가 몇 분 없음)도 견디게, 그래도 안 되면 되살리기도 다시 안 봄 // 서버 오류 — 처음 실패부터 5분까지만 다시(리뷰)
        // #1274 방금 생긴 커밋의 "없음"은 아직 확정 안 함 — 커밋 명령이 도는 중(커밋 뒤 push·훅)엔 기록 파일이 명령 시작 줄에서 멈춰
        //  수정 시각이 커밋보다 앞서 서버가 그 세션을 안 봄. 명령이 끝나면 잡힘. 15분 지나도 없으면 사람 커밋으로 확정.
        if (r === "none" && !pd.rv && Date.now() - (pd.ms ?? pd.ts * 1000) < NONE_GRACE_MS) { keep.push({ ...pd, retryAt: Date.now() + NONE_RETRY_MS }); continue; }
        if (r === "none") noSession.push(pd.hash); // #1262 세션 없는 커밋(사람 커밋) — 되살리기가 다시 안 봄
        if (r !== "none" && alive) {
          window.dispatchEvent(new CustomEvent(CATCHUP_ITEM_EVENT, { detail: { root, item: r } }));
          if (pd.early) { // #1260 먼저 만든 카드 교체 — 기록이 실패하면 부분본이 남지 않게 다음 주기에 다시
            const saved = await post("/api/repo/stream", { root, items: [r], replace: true }).then((j) => j?.ok !== false, () => false);
            if (!saved) keep.push(pd);
          } else void post("/api/repo/stream", { root, items: [r] }).catch(() => { /* 기록 실패 — 화면엔 이벤트로 뜸 */ });
        }
        } finally { flying.delete(fk); }
      }
      if (alive) { const cur = read() ?? st0; write({ ...cur, noSession: [...(cur.noSession ?? []), ...noSession].slice(-300), pending: [...skipped, ...keep, ...(cur.pending ?? []).filter((p) => !st0.pending!.some((q) => q.hash === p.hash))] }); }
    };

    // #1093 복구 — 실패 문구가 설명으로 저장된 diff 카드를 찾아 그 파일만 다시(캐시된 정상 구간은 재사용, 실패 구간만 AI).
    //  카드 시각은 원래대로(목록 제자리), 같은 key로 교체. 한 주기에 최대 5개(새 커밋 설명이 밀리지 않게).
    const commitFails = new Map<string, { n: number; first: number }>(); // #1409 커밋별 실패 수·첫 실패 시각(이 창 동안)
    const repairTries = new Map<string, { n: number; next: number }>(); // key → 시도 수·다음 시도 시각(계속 실패하는 파일이 30초마다 도는 것 방지)
    const repairFailed = async () => {
      if (!cfg.current.diffOn) return;
      const found = await Promise.all(RUNTIME_FAIL_PREFIXES.map((q) => fetch(`/api/repo/stream?root=${encodeURIComponent(root)}&q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(60_000) }).then((r) => r.json()).catch(() => null))); // #1095 언어별 실패 문구
      const bad = found.flatMap((j) => (j?.items ?? []) as { key: string; kind: string; tool: string; ts: number; expl: string }[]).filter((x, i, a) => a.findIndex((y) => y.key === x.key) === i).filter((x) => {
        if (x.kind !== "diff" || !x.expl.split(DIFF_SEP).some((p) => isFailedNote(p.replace(/^\[\[L \d+-\d+\]\]\n/, "")))) return false; // 구간 표지 떼고 봄(#1409 리뷰 — 표지 붙은 실패 문구도 다시) // 설명 구간이 실패 문구로 시작할 때만(본문에 그 말이 나올 뿐인 카드 제외)
        const t = repairTries.get(x.key);
        return !t || (t.n < 3 && Date.now() >= t.next); // 카드당 최대 3번, 5분·10분 간격
      }).slice(0, 5);
      for (const it of bad) {
        if (!alive) return;
        const k = parseDiffItemKey(it.key); if (!k) continue;
        const n = (repairTries.get(it.key)?.n ?? 0) + 1; repairTries.set(it.key, { n, next: Date.now() + n * 5 * 60_000 });
        await explainCommit(k.hash, it.tool === "diff" ? "" : it.tool, { only: k.file, ts: it.ts, replace: true });
      }
    };

    type Recent = { hash: string; ts: number; ms?: number; subject?: string; merge?: boolean; branch?: string };
    // diff 줄 — 새 커밋 diff 설명(파일 많으면 몇 분). 세션은 안 건드림(#1264: 예전엔 같은 줄이라 diff가 끝나야 다음 커밋 세션 차례였음).
    const tick = async () => {
      if (busy || !alive || !cfg.current.providerId || !cfg.current.loaded) return; // 레포 설정 받기 전엔 쉼(상태는 안 건드림)
      busy = true;
      try {
        const st = read();
        if (!st) { const now = Math.floor(Date.now() / 1000); write({ since: now, sessSince: now, done: [], from: now, reviveAt: Date.now() + 30 * 60_000 }); return; } // 처음 켬 → 지금부터(켜기 전 커밋은 되살리지 않음)
        const j = await post("/api/repo/git-recent", { path: root, since: st.since, limit: 100 }); // 기본 20이면 몰린 커밋 중 오래된 쪽 diff가 영영 빠짐(리뷰). 한계: 30초에 100개 넘게 오면 잘림
        const all = ((j?.commits ?? []) as Recent[]).reverse(); // 오래된 것부터
        if (all.length >= 100) console.warn("[catchup] 새 커밋이 100개 넘게 몰림 — 오래된 쪽 diff 설명은 빠질 수 있음");
        const fresh = all.filter((c) => !st.done.includes(c.hash));
        const head = typeof j?.branch === "string" ? j.branch : "";
        for (const c of fresh) {
          if (!alive) return;
          const branch = c.branch || head; // #1068 그 커밋을 만들 때 브랜치(reflog)
          // #1409 한 커밋이 계속 실패하면(git-show 시간 초과 등) 건너뜀 — 뒤 커밋까지 영원히 막지 않게(리뷰)
          let ok = true;
          try { ok = !(cfg.current.diffOn && !c.merge) || await explainCommit(c.hash, [branch, c.subject].filter(Boolean).join(" · ").slice(0, 200), { commitMs: c.ms ?? c.ts * 1000 }); }
          catch (e) { // 3번 넘게, 첫 실패에서 10분 넘게 계속 실패할 때만 건너뜀 — 서버 재시작 같은 잠깐 끊김은 그냥 다시(리뷰)
            const f = commitFails.get(c.hash) ?? { n: 0, first: Date.now() }; f.n++; commitFails.set(c.hash, f);
            if (f.n < 3 || Date.now() - f.first < 10 * 60_000) throw e;
            console.warn("[catchup] 커밋 설명이 10분 넘게 계속 실패 — 건너뜀", c.hash, e);
          }
          if (!ok) return; // 도중에 끔 — 이 커밋부터 다음 주기에(리뷰)
          if (!alive) return; // 중간에 꺼졌으면 처리 완료로 안 적음(다음에 이어서)
          const cur = read() ?? st; // 세션 줄이 그새 쓴 것 위에 — 내 칸(since·done)만 바꿈
          write({ ...cur, since: Math.max(cur.since, c.ts), done: [...cur.done, c.hash].slice(-50) }); // 같은 초 커밋은 done으로 중복 차단
        }
        await repairFailed();
      } catch { /* 서버 미준비 등 — 다음 주기 */ } finally { busy = false; }
    };

    // 세션 줄(#1064·#1260·#1262·#1264) — 새 커밋을 바로 세션 줄에 넣고 카드 만들기, 되살리기. diff 설명과 서로 기다리지 않음.
    //  자기 since(sessSince, 없으면 diff since — 옛 상태)와 queued(최근 50)로 커밋마다 한 번만. 상태는 내 칸만 바꿈.
    const sessTick = async () => {
      if (sbusy || !alive || !cfg.current.providerId || !cfg.current.loaded) return;
      sbusy = true;
      try {
        let st = read();
        if (!st) return; // 처음 상태는 diff 줄이 만듦
        // #1269 옛 판정(파일 수정 시각 -1초)으로 잘못 '세션 없음'에 든 머지를 되살리기가 다시 보게 한 번 비움 — 사람 커밋은 다시 none이 됨(한 번뿐)
        // #1274 커밋 명령이 도는 중에 잘못 든 일반 커밋도 같은 방식으로 한 번 더 비움(nsv 2)
        if ((st.nsv ?? 0) < 2) { st = { ...st, noSession: [], nsv: 2, reviveAt: 0 }; write(st); } // reviveAt 0 = 이번 주기에 바로 되살리기
        // 세션 분석이 꺼져 있는 동안엔 from·sessSince를 지금으로 — 다시 켰을 때 꺼져 있던 동안의 커밋을 한꺼번에 요약하지 않게(리뷰)
        if (!cfg.current.sessOn) { const now = Math.floor(Date.now() / 1000); write({ ...st, from: now, sessSince: now, pending: [] }); return; } // 미룬 것도 버림(예전 동작, 리뷰)
        const sessSince = st.sessSince ?? st.since;
        // #1235 → #1262 되살리기 — 30분마다 최근 24시간(켠 뒤) 줄에 넣었던 커밋 중 카드가 없는 것을 다시 줄 세움.
        //  카드 존재는 캐치업 기록(key "session|hash")에서 확인, 세션 없는 커밋은 noSession, 카드 확인한 커밋은 hasCard로 다시 안 봄.
        //  한계: 최대 100개·한 번에 20개, 조회는 주기 몫 밖(로컬 파일).
        if (Date.now() >= (st.reviveAt ?? 0)) {
          const since = Math.max(Math.floor(Date.now() / 1000) - 86_400, st.from ?? 0);
          const back = await post("/api/repo/git-recent", { path: root, since, limit: 100 }).catch(() => null);
          const add: Pend[] = [], has: string[] = [];
          const failed = !Array.isArray(back?.commits) || !!back?.note; // git 실패도 빈 목록으로 옴(note) — 실패로 봄
          for (const c of (failed ? [] : back.commits) as Recent[]) {
            if (!alive) return;
            const handled = c.ts < sessSince || (st.queued ?? []).includes(c.hash); // 이미 줄에 넣었던 커밋(아직 안 본 건 아래 평소 흐름이)
            if (!handled || (st.noSession ?? []).includes(c.hash) || (st.hasCard ?? []).includes(c.hash) || (st.pending ?? []).some((p) => p.hash === c.hash)) continue;
            const got = await fetch(`/api/repo/stream?root=${encodeURIComponent(root)}&key=${encodeURIComponent(`session|${c.hash}`)}`, { signal: AbortSignal.timeout(60_000) }).then((r) => r.json()).catch(() => null);
            if (got?.ok !== true) continue; // 확인 못 함 — 이번엔 건너뛰고 30분 뒤에
            if (got.item) { has.push(c.hash); continue; } // 이미 카드 있음 — 다음엔 조회 안 함
            if (add.length >= 20) break;
            add.push({ hash: c.hash, ts: c.ts, ms: c.ms, subject: c.subject ?? "", branch: c.branch || back.branch || "", at: Date.now(), merge: !!c.merge, rv: 1 });
          }
          if (!alive) return; // 꺼진 뒤 옛 상태로 덮어쓰지 않게(리뷰)
          const cur = read() ?? st;
          st = { ...cur, reviveAt: Date.now() + 30 * 60_000, hasCard: [...(cur.hasCard ?? []), ...has].slice(-300), pending: [...(cur.pending ?? []), ...add.filter((a) => !cur.pending?.some((p) => p.hash === a.hash))] };
          write(st);
        }
        // 새 커밋 → 세션 줄(턴이 안 끝났으면 flushPending이 지금까지 대화로 먼저 만들고 끝나면 교체, #1260)
        const j = await post("/api/repo/git-recent", { path: root, since: sessSince, limit: 100 });
        const head = typeof j?.branch === "string" ? j.branch : "";
        if ((j?.commits ?? []).length >= 100) console.warn("[catchup] 새 커밋이 100개 넘게 몰림 — 빠진 세션은 30분 되살리기가 채움");
        const fresh = ((j?.commits ?? []) as Recent[]).reverse().filter((c) => !(st!.queued ?? []).includes(c.hash));
        if (fresh.length && alive) {
          const cur = read() ?? st;
          const add = fresh.filter((c) => !(cur.queued ?? []).includes(c.hash)).map((c): Pend => ({ hash: c.hash, ts: c.ts, ms: c.ms, subject: c.subject ?? "", branch: c.branch || head, at: Date.now(), merge: !!c.merge }));
          write({ ...cur, sessSince: Math.max(cur.sessSince ?? cur.since, ...fresh.map((c) => c.ts)), queued: [...(cur.queued ?? []), ...add.map((a) => a.hash)].slice(-50), pending: [...(cur.pending ?? []), ...add] });
        }
        // 카드 만들기(AI 요약, 몇 분)는 기다리지 않음 — 그동안 들어온 새 커밋도 다음 주기에 바로 줄에 서게(리뷰)
        if (!fbusy) { fbusy = true; budget = 5; void flushPending().catch(() => {}).finally(() => { fbusy = false; }); }
      } catch { /* 서버 미준비 등 — 다음 주기 */ } finally { sbusy = false; }
    };
    void tick(); void sessTick();
    const id = setInterval(() => { void tick(); void sessTick(); }, POLL_MS);
    return () => { alive = false; clearInterval(id); };
  }, [on, root]);
}
