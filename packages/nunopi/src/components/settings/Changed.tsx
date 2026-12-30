"use client";
// 바꾼 설정 표시(#1507) — 이름 옆 점 + 기본값으로 되돌리기. 기본값 그대로면 아무것도 안 그림.
import { IconArrowBackUp } from "@tabler/icons-react";
import { applyStoredAppearance, getTerminalThemePref, isChanged, resetSettings, setTerminalThemePref, TKEYS, useAllSettings, useT, useToast } from "@mustard/core";
import { settingOf } from "./settingsKeys";

// 기본값으로 + 토스트의 [되돌리기]. 화면 크기·글꼴은 저장만으로는 안 바뀌어서 다시 적용
export function useReset() {
  const t = useT(), toast = useToast();
  return (keys: string[], message: string) => {
    const pref = getTerminalThemePref(); // 옛 터미널 테마(다크 고정 등) — 남겨 두면 되돌린 뒤 그 테마가 나옴
    const theme = keys.includes(TKEYS.themeDark) && pref !== "auto";
    const undo = resetSettings(keys);
    if (theme) setTerminalThemePref("auto");
    applyStoredAppearance();
    toast(message, "success", { label: t("agents.undo"), onClick: () => { undo(); if (theme) setTerminalThemePref(pref); applyStoredAppearance(); } });
  };
}

// name = 문구 키(또는 그 줄의 첫 저장 키). <label> 안에도 들어가서 button 대신 span — 진짜 버튼이면 글자를 눌렀을 때 이게 눌림
export default function Changed({ name }: { name: string }) {
  const t = useT(), all = useAllSettings(), reset = useReset();
  const s = settingOf(name);
  const keys = s ? [...s.keys, ...(s.also ?? [])] : [];
  if (!s || !keys.some((k) => isChanged(all, k))) return null;
  const label = t(s.label), tip = t("settings.changedReset", { name: label });
  const go = (e: { preventDefault(): void; stopPropagation(): void }) => { e.preventDefault(); e.stopPropagation(); reset(keys, t("settings.changedDone", { name: label })); };
  return (
    <span role="button" tabIndex={0} title={tip} aria-label={tip} onClick={go} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") go(e); }}
      className="group/changed ml-1.5 inline-grid size-5 cursor-pointer place-items-center rounded align-middle text-zinc-500 transition hover:bg-zinc-100 focus-visible:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:focus-visible:bg-zinc-800">
      <span className="size-1.5 rounded-full bg-mustard-500 group-hover/changed:hidden group-focus-visible/changed:hidden" aria-hidden />
      <IconArrowBackUp size={13} stroke={2} className="hidden group-hover/changed:block group-focus-visible/changed:block" aria-hidden />
    </span>
  );
}
