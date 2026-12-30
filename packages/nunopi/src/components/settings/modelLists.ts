"use client";
// AI마다의 모델 목록(#987) — 쓰이는 것만 /api/agent/models로 한 번 읽고 앱을 끌 때까지 기억(학습 모듈·캐치업·아키텍처·PR 리뷰가 같이 씀).
import { useEffect, useSyncExternalStore } from "react";
import type { AgentProviderKind } from "@mustard/core";

export type ModelList = { models: { id: string; label: string; latest?: boolean }[]; defaultModel: string } | "loading" | "error";
type Lists = Partial<Record<AgentProviderKind, ModelList>>;
let lists: Lists = {};
const subs = new Set<() => void>();
const put = (p: AgentProviderKind, v: ModelList) => { lists = { ...lists, [p]: v }; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const EMPTY: Lists = {};

// providers = 쉼표로 이은 id("" = 아직 안 읽음)
export function useModelLists(providers: string): Lists {
  useEffect(() => {
    for (const p of providers.split(",").filter(Boolean) as AgentProviderKind[]) {
      if (lists[p]) continue;
      put(p, "loading");
      fetch(`/api/agent/models?providerId=${encodeURIComponent(p)}`)
        .then((r) => r.json())
        .then((j) => put(p, j?.ok ? { models: j.models, defaultModel: j.defaultModel } : "error"))
        .catch(() => put(p, "error"));
    }
  }, [providers]);
  return useSyncExternalStore(subscribe, () => lists, () => EMPTY);
}
