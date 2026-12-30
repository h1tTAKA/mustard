"use client";
// 설정 > 채팅(#1341) — 터미널 칸 채팅 모드의 기본값. 값은 앱 설정(core CHATKEYS)이라 바로 반영.
import { useT, useSetting, setSetting, CHATKEYS, CHAT_DEFAULTS, applyChatText, Markdown, type ChatSpacing, type ChatWidth } from "@mustard/core";
import { SettingRow, Segmented, Stepper, Switch } from "./settingsControls";

export default function ChatSettingsSection() {
  const t = useT();
  const view = useSetting<"ask" | "term" | "chat">(CHATKEYS.defaultView, CHAT_DEFAULTS.defaultView);
  const mode = useSetting<"default" | "full">(CHATKEYS.newChatMode, CHAT_DEFAULTS.newChatMode);
  const queue = useSetting<boolean>(CHATKEYS.queueWhileBusy, CHAT_DEFAULTS.queueWhileBusy);
  const scroll = useSetting<boolean>(CHATKEYS.scrollOnSend, CHAT_DEFAULTS.scrollOnSend);
  const sendKey = useSetting<"enter" | "mod">(CHATKEYS.sendKey, CHAT_DEFAULTS.sendKey);
  const spell = useSetting<boolean>(CHATKEYS.spellcheck, CHAT_DEFAULTS.spellcheck), where = useSetting<boolean>(CHATKEYS.showWhere, CHAT_DEFAULTS.showWhere), cont = useSetting<boolean>(CHATKEYS.autoContinue, CHAT_DEFAULTS.autoContinue); // #1509
  const textScale = useSetting<number>(CHATKEYS.textScale, CHAT_DEFAULTS.textScale);
  const codeScale = useSetting<number>(CHATKEYS.codeScale, CHAT_DEFAULTS.codeScale);
  const lines = useSetting<ChatSpacing>(CHATKEYS.lineSpacing, CHAT_DEFAULTS.lineSpacing);
  const width = useSetting<ChatWidth>(CHATKEYS.width, CHAT_DEFAULTS.width);
  const look = (key: string, v: unknown) => { setSetting(key, v); applyChatText(); };
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <section id="set-chat" className="scroll-mt-4 space-y-4 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{t("chatSet.desc")}</p>
      <SettingRow name="chatSet.defaultView" title={t("chatSet.defaultView")} desc={t("chatSet.defaultViewDesc")}>
        <Segmented options={["ask", "term", "chat"] as const} value={view} label={t("chatSet.defaultView")} render={(o) => t(o === "ask" ? "chatSet.ask" : o === "chat" ? "achat.modeChat" : "achat.modeTerminal")} onChange={(o) => setSetting(CHATKEYS.defaultView, o)} />
      </SettingRow>
      <SettingRow name="chatSet.newChatMode" title={t("chatSet.newChatMode")} desc={t("chatSet.newChatModeDesc")}>
        <Segmented options={["default", "full"] as const} value={mode} label={t("chatSet.newChatMode")} render={(o) => (o === "full" ? "Full access" : "Default")} onChange={(o) => setSetting(CHATKEYS.newChatMode, o)} />
      </SettingRow>
      <SettingRow name="chatSet.sendKey" title={t("chatSet.sendKey")} desc={t("chatSet.sendKeyDesc")}>
        <Segmented options={["enter", "mod"] as const} value={sendKey} label={t("chatSet.sendKey")} render={(o) => (o === "mod" ? "⌘ Enter" : "Enter")} onChange={(o) => setSetting(CHATKEYS.sendKey, o)} />
      </SettingRow>
      <SettingRow name="chatSet.queue" title={t("chatSet.queue")} desc={t("chatSet.queueDesc", { k: sendKey === "mod" ? "⌘⇧Enter" : "⌘Enter" })}>
        <Switch on={queue} label={t("chatSet.queue")} onChange={(v) => setSetting(CHATKEYS.queueWhileBusy, v)} />
      </SettingRow>
      <SettingRow name="chatSet.scroll" title={t("chatSet.scroll")} desc={t("chatSet.scrollDesc")}>
        <Switch on={scroll} label={t("chatSet.scroll")} onChange={(v) => setSetting(CHATKEYS.scrollOnSend, v)} />
      </SettingRow>
      <SettingRow name="chatSet.autoContinue" title={t("chatSet.autoContinue")} desc={t("chatSet.autoContinueDesc")}>
        <Switch on={cont} label={t("chatSet.autoContinue")} onChange={(v) => setSetting(CHATKEYS.autoContinue, v)} />
      </SettingRow>
      <SettingRow name="chatSet.spellcheck" title={t("chatSet.spellcheck")} desc={t("chatSet.spellcheckDesc")}>
        <Switch on={spell} label={t("chatSet.spellcheck")} onChange={(v) => setSetting(CHATKEYS.spellcheck, v)} />
      </SettingRow>
      <SettingRow name="chatSet.showWhere" title={t("chatSet.showWhere")} desc={t("chatSet.showWhereDesc")}>
        <Switch on={where} label={t("chatSet.showWhere")} onChange={(v) => setSetting(CHATKEYS.showWhere, v)} />
      </SettingRow>
      {/* #1509 글 모양 — 채팅·봇 대화·단체 대화가 같이 씀 */}
      <SettingRow name="chatSet.textScale" title={t("chatSet.textScale")} desc={t("chatSet.textScaleDesc")}>
        <Stepper value={textScale} min={0.8} max={1.8} step={0.1} label={t("chatSet.textScale")} format={pct} onChange={(v) => look(CHATKEYS.textScale, v)} />
      </SettingRow>
      <SettingRow name="chatSet.codeScale" title={t("chatSet.codeScale")} desc={t("chatSet.codeScaleDesc")}>
        <Stepper value={codeScale} min={0.8} max={1.6} step={0.1} label={t("chatSet.codeScale")} format={pct} onChange={(v) => look(CHATKEYS.codeScale, v)} />
      </SettingRow>
      <SettingRow name="chatSet.lineSpacing" title={t("chatSet.lineSpacing")}>
        <Segmented options={["tight", "normal", "loose"] as const} value={lines} label={t("chatSet.lineSpacing")} render={(o) => t(`chatSet.lineSpacing.${o}`)} onChange={(o) => look(CHATKEYS.lineSpacing, o)} />
      </SettingRow>
      <SettingRow name="chatSet.width" title={t("chatSet.width")} desc={t("chatSet.widthDesc")}>
        <Segmented options={["narrow", "normal", "wide", "full"] as const} value={width} label={t("chatSet.width")} render={(o) => t(`chatSet.width.${o}`)} onChange={(o) => look(CHATKEYS.width, o)} />
      </SettingRow>
      <div aria-label={t("chatSet.preview")} role="img" className="flex flex-col gap-3 overflow-hidden rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
        <div className="chat-text max-w-[80%] self-end rounded-xl border border-black/[.07] bg-black/[.04] px-3.5 py-2.5 text-sm text-zinc-800 dark:border-white/[.08] dark:bg-white/[.06] dark:text-zinc-100">{t("chatSet.previewAsk")}</div>
        <div className="chat-text text-sm text-zinc-800 dark:text-zinc-100"><Markdown>{`${t("chatSet.previewAnswer")}\n\n\`\`\`ts\nconst total = items.length;\n\`\`\``}</Markdown></div>
      </div>
    </section>
  );
}
