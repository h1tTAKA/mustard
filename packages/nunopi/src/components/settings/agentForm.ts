"use client";
// 설정 > 에이전트의 입력 칸 상태(#1171) — 화면 틀이 들고 있음: 칸을 떠나거나 설정을 닫아도 "앱 켤 때 경로"를 기억해야 재시작 안내가 맞음.
import { useState, useEffect, useCallback } from "react";
import type { ProviderSettings } from "@mustard/core";

// isOpen = 설정이 열림, active = 에이전트 칸이 보임
export function useAgentForm({ settings, onSave, isOpen, active }: { settings: ProviderSettings; onSave: (next: ProviderSettings) => void; isOpen: boolean; active: boolean }) {
  const [agentsDet, setAgentsDet] = useState<AgentDetect[] | null>(null);
  const [agentsChecking, setAgentsChecking] = useState(false);
  const refreshAgents = useCallback(async (force: boolean) => {
    const fn = typeof window !== "undefined" ? window.nunopiDesktop?.detectAgents : undefined;
    if (!fn) return;
    setAgentsChecking(true);
    try { const r = await fn(force); setAgentsDet(r.ok ? r.list : []); } catch { setAgentsDet([]); } finally { setAgentsChecking(false); } // 실패 = 빈 목록 → 아래 옛 경로 칸으로
  }, []);
  useEffect(() => { if (active && !agentsDet) void refreshAgents(false); }, [active, agentsDet, refreshAgents]); // eslint-disable-line react-hooks/set-state-in-effect -- 칸 열 때 한 번 불러옴
  const [baseUrl, setBaseUrl] = useState(
    settings["openai-compatible"]?.baseUrl ?? "http://localhost:11434/v1",
  );
  const [model, setModel] = useState(
    settings["openai-compatible"]?.model ?? "hermes-3",
  );
  const [apiKey, setApiKey] = useState(
    settings["openai-compatible"]?.apiKey ?? "",
  );
  const [claudeCliPath, setClaudeCliPath] = useState(
    settings["claude-agent"]?.cliPath ?? "",
  );
  const [codexCliPath, setCodexCliPath] = useState(
    settings["codex-agent"]?.cliPath ?? "",
  );
  const [openCodeCliPath, setOpenCodeCliPath] = useState(
    settings["opencode-agent"]?.cliPath ?? "",
  );
  const desktop = typeof window !== "undefined" ? window.nunopiDesktop : undefined;
  // #1171 경로 직접 지정 — CLI 상태 목록 줄 안에서(백그라운드 SNA가 쓰는 3개만). 감지 목록이 없으면(스탠드얼론 웹) 아래 옛 칸.
  const customPath: Record<string, [string, (v: string) => void]> = { claude: [claudeCliPath, setClaudeCliPath], codex: [codexCliPath, setCodexCliPath], opencode: [openCodeCliPath, setOpenCodeCliPath] };
  const [openedPaths, setOpenedPaths] = useState<Record<string, string>>({}); // 처음 연 때 값(= 앱 켤 때 경로) — 실제로 달라졌을 때만 재시작 안내(리뷰)
  // 열 때마다 저장된 설정으로 칸을 다시 채움(리뷰) — 이 창은 늘 마운트돼 있고 설정은 첫 화면 뒤에 불러와져서, 첫 값("")으로 남아 있다가
  // 아무 칸이나 blur하면 handleSave가 빈 경로·기본값으로 덮어썼음. 렌더 중 상태 조정(React 권장, effect 안 씀).
  const [wasOpen, setWasOpen] = useState(false);
  const [baselined, setBaselined] = useState(false);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      const oc = settings["openai-compatible"], c = settings["claude-agent"]?.cliPath ?? "", x = settings["codex-agent"]?.cliPath ?? "", o = settings["opencode-agent"]?.cliPath ?? "";
      setBaseUrl(oc?.baseUrl ?? "http://localhost:11434/v1"); setModel(oc?.model ?? "hermes-3"); setApiKey(oc?.apiKey ?? "");
      setClaudeCliPath(c); setCodexCliPath(x); setOpenCodeCliPath(o);
      if (!baselined) { setBaselined(true); setOpenedPaths({ claude: c.trim(), codex: x.trim(), opencode: o.trim() }); } // 기준 = 앱이 켜질 때 값(실행 중인 경로) — 저장 후 다시 열어도 재시작 전엔 안내 유지(리뷰)
    }
  }
  const pathDirty = Object.entries(customPath).some(([id, [v]]) => v.trim() !== (openedPaths[id] ?? ""));
  // 데스크톱이면 첫 화면부터 목록(확인 중 표시) — 옛 칸이 잠깐 보였다 바뀌지 않게(리뷰). 감지 실패(빈 목록)면 옛 칸.
  const statusList = !!desktop?.detectAgents && !(agentsDet?.length === 0 && !agentsChecking);

  // 즉시 적용(#924) — 저장 버튼 없이 입력 blur 시 자동 반영. onClose 호출 안 함.
  function handleSave() {
    onSave({
      "openai-compatible": {
        baseUrl: baseUrl.trim() || undefined,
        model: model.trim() || undefined,
        apiKey: apiKey.trim() || undefined,
      },
      "claude-agent": {
        cliPath: claudeCliPath.trim() || undefined,
      },
      "codex-agent": {
        cliPath: codexCliPath.trim() || undefined,
      },
      "opencode-agent": {
        cliPath: openCodeCliPath.trim() || undefined,
      },
    });
    // 데스크톱: 런타임 서버(main 소유)가 재시작 시 읽는 userData에도 영속(재시작 후 적용).
    desktop?.setRuntimePaths({
      claudeCode: claudeCliPath.trim() || undefined,
      codex: codexCliPath.trim() || undefined,
      opencode: openCodeCliPath.trim() || undefined,
    }).catch((e) => console.warn("[settings] desktop runtime-paths save failed:", e));
  }
  return { baseUrl, setBaseUrl, model, setModel, apiKey, setApiKey, claudeCliPath, setClaudeCliPath, codexCliPath, setCodexCliPath, openCodeCliPath, setOpenCodeCliPath, desktop, customPath, pathDirty, statusList, agentsDet, agentsChecking, refreshAgents, handleSave };
}
export type AgentForm = ReturnType<typeof useAgentForm>;
