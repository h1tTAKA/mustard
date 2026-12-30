// 설정 화면에 끼워 넣는 앱 쪽 페이지(#1507) — 봇·레포는 apps 것이라 packages의 설정 틀이 직접 못 가져옴.
import { IconFolders, IconRobotFace, IconTool } from "@tabler/icons-react";
import BotSettings from "./BotSettings";
import RepoSettings from "./RepoSettings";
import ToolSettings from "./ToolSettings";

export const APP_PAGES = [
  { id: "set-bots", label: "settings.botsSection", Icon: IconRobotFace, Page: BotSettings },
  { id: "set-repos", label: "settings.reposSection", Icon: IconFolders, Page: RepoSettings },
  { id: "set-tools", label: "tools.section", Icon: IconTool, Page: ToolSettings, group: "settings.groupAgents", needs: "agentTools" },
];
