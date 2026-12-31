"use client";
// 내보내기 공용(#1533) — 앱이면 저장 창 결과까지 기다림. true = 저장됨, false = 취소, 실패하면 throw.
// 한계: 브라우저로 열었거나 저장 다리가 없는 앱은 다운로드가 끝났는지 알 수 없어, 시작하면 true.
type Bridge = { nunopiDesktop?: { saveTextFile?: (o: { name: string; text: string }) => Promise<{ ok: boolean; canceled?: boolean; error?: string }> } };

export async function saveTextFile(name: string, text: string, type = "application/json"): Promise<boolean> {
  const save = (window as unknown as Bridge).nunopiDesktop?.saveTextFile;
  if (save) {
    const r = await save({ name, text });
    if (!r.ok && !r.canceled) throw new Error(r.error ?? "unknown");
    return r.ok;
  }
  const url = URL.createObjectURL(new Blob([text], { type })), a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}
