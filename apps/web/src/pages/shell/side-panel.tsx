import type { LoomProjectSummary } from "@designpod/canvas-contracts/ipc";
import type { Bot, Group, ThreadSnapshot } from "@designpod/contracts";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { useEffect, useState } from "react";
import { PagesList } from "../../components/pages/PagesList";
import type { createSpaceRpc } from "../../lib/query/rpc";
import { CreateGroupForm, GroupSettings } from "../space/GroupPanel";
import { BotSettings } from "./bots/bot-panel";
import {
  BOT_SETTINGS_SUBVIEW_LABELS,
  type BotSettingsSubView,
  LoomBotSettingsPanel,
} from "./loom/LoomBotSettingsPanel";
import { ResizableSidePanel } from "./resizable-side-panel";
import type { Panel } from "./right-panel-state";
import { firstThreadRoute } from "./use-shell-navigation";
import { panelTitleFor, RightPanelSubHeader, WorkspaceHubPanel } from "./workspace-hub-panel";

/** The panel beside the chat: Stitch floating Workspace Hub (real Loom projects), bot settings, routines, or group panel. */
export function ShellSidePanel({
  rpc,
  panel,
  setPanel,
  active,
  activeGroup,
  waitingForReply = false,
  bots,
  groups,
  loomProjects = [],
  activeLoomProjectId = "default",
  loadingLoomProjects = false,
  routinesCount = 0,
  onOpenLoomProject,
  onCreateLoomProject,
  onRenameLoomProject,
  onDeleteLoomProject,
  onOpenLibrary,
  onOpenSchedule,
  onOpenUsage,
  onOpenMarketplace,
  setBots,
  setGroups,
  navigate,
  refreshBots,
  refreshGroupThread,
  computerOpen,
  computerPanel,
  openBot,
  modelFocusRequest,
  onClearBot,
  discardChatAttachments,
  onCoversChat,
  onOverlays,
}: {
  rpc: ReturnType<typeof createSpaceRpc>;
  panel: Panel;
  setPanel: (panel: Panel) => void;
  active: Bot | undefined;
  activeGroup: Group | undefined;
  waitingForReply?: boolean;
  bots: Bot[];
  groups: Group[];
  loomProjects?: readonly LoomProjectSummary[];
  activeLoomProjectId?: string;
  loadingLoomProjects?: boolean;
  routinesCount?: number;
  onOpenLoomProject?: (projectId: string) => void;
  onCreateLoomProject?: () => void;
  onRenameLoomProject?: (projectId: string, title: string) => void;
  onDeleteLoomProject?: (projectId: string) => void;
  onOpenLibrary?: () => void;
  onOpenSchedule?: () => void;
  onOpenUsage?: () => void;
  onOpenMarketplace?: (tab?: "apps" | "assistants" | "skills") => void;
  setBots: Dispatch<SetStateAction<Bot[]>>;
  setGroups: Dispatch<SetStateAction<Group[]>>;
  navigate: (path: string, options?: { replace?: boolean }) => void;
  refreshBots: (includeArchived?: boolean) => Promise<void>;
  refreshGroupThread: (groupId: string) => Promise<ThreadSnapshot>;
  computerOpen: boolean;
  computerPanel: ReactNode;
  openBot: (botId: string) => void;
  modelFocusRequest: number;
  onClearBot: (bot: Bot) => void;
  /** Drops a deleted chat's pending attachments with their previews. */
  discardChatAttachments: (threadKey: string) => void;
  onCoversChat: (covers: boolean) => void;
  onOverlays: (overlays: boolean) => void;
}) {
  const open = Boolean(panel && (active || activeGroup));
  const botView = panel === "pages" || panel === "settings" ? panel : null;
  const [botSubView, setBotSubView] = useState<BotSettingsSubView>("main");

  useEffect(() => {
    if (panel !== "settings") {
      setBotSubView("main");
    }
  }, [panel, active?.id]);

  async function createGroup(input: { name: string; botIds: string[] }) {
    const group = await rpc.groups.create(input);
    setGroups((current) =>
      current.some((item) => item.id === group.id) ? current : [group, ...current],
    );
    navigate(`/app/g/${group.id}`);
    setPanel(null);
    await refreshBots().catch(() => undefined);
  }

  return (
    <ResizableSidePanel
      open={open}
      panel={panel ?? "closed"}
      onCoversChat={onCoversChat}
      onOverlays={onOverlays}
      onEscape={
        (panel === "settings" || panel === "workspace") && !computerOpen
          ? () => setPanel(null)
          : undefined
      }
    >
      {open ? (
        panel === "workspace" ? (
          <WorkspaceHubPanel
            active={active}
            activeGroup={activeGroup}
            waitingForReply={waitingForReply}
            spaces={[]}
            loomProjects={loomProjects}
            activeLoomProjectId={activeLoomProjectId}
            loadingLoomProjects={loadingLoomProjects}
            routinesCount={routinesCount}
            onOpenSettings={() => setPanel(activeGroup ? "group-settings" : "settings")}
            onOpenHabits={
              active && !activeGroup
                ? () => {
                    setPanel("settings");
                    setBotSubView("habits");
                  }
                : undefined
            }
            onOpenRoutines={() => onOpenSchedule?.()}
            onOpenLibrary={() => (onOpenLibrary ? onOpenLibrary() : navigate("/app/artifacts"))}
            onOpenProject={(projectId) => onOpenLoomProject?.(projectId)}
            onCreateProject={() => onCreateLoomProject?.()}
            onRenameProject={(projectId, title) => onRenameLoomProject?.(projectId, title)}
            onDeleteProject={(projectId) => onDeleteLoomProject?.(projectId)}
            onClose={() => setPanel(null)}
          />
        ) : (
          <div className="flex h-full flex-col">
            <RightPanelSubHeader
              title={panelTitleFor(panel)}
              subTitle={
                panel === "settings" && botSubView !== "main"
                  ? BOT_SETTINGS_SUBVIEW_LABELS[botSubView]
                  : undefined
              }
              onBack={() => setPanel("workspace")}
              onBackToParent={
                panel === "settings" && botSubView !== "main"
                  ? () => setBotSubView("main")
                  : undefined
              }
              onClose={() => setPanel(null)}
            />
            <div className="rk-scroll min-h-0 flex-1 overflow-y-auto px-5 pt-3.5 pb-[17px]">
              {panel === "create-group" ? (
                <CreateGroupForm
                  bots={bots}
                  onCancel={() => setPanel("workspace")}
                  onCreate={(input) => createGroup(input)}
                  onOpenBot={(botId) => {
                    setPanel("workspace");
                    openBot(botId);
                  }}
                />
              ) : null}
              {panel === "group-settings" && activeGroup ? (
                <GroupSettings
                  key={activeGroup.id}
                  group={activeGroup}
                  bots={bots}
                  pages={<PagesList groupId={activeGroup.id} />}
                  onSave={async (input) => {
                    const updated = await rpc.groups.update({ groupId: activeGroup.id, ...input });
                    setGroups((current) =>
                      current.map((group) => (group.id === updated.id ? updated : group)),
                    );
                    void Promise.all([refreshBots(), refreshGroupThread(activeGroup.id)]).catch(
                      () => undefined,
                    );
                  }}
                  onRemove={async () => {
                    await rpc.groups.remove({ groupId: activeGroup.id });
                    discardChatAttachments(activeGroup.id);
                    const remainingGroups = groups.filter((group) => group.id !== activeGroup.id);
                    setGroups(remainingGroups);
                    setPanel(null);
                    navigate(firstThreadRoute(bots, remainingGroups), { replace: true });
                    await refreshBots().catch(() => undefined);
                  }}
                  onClose={() => setPanel("workspace")}
                  onOpenBot={openBot}
                  covered={computerOpen}
                />
              ) : null}
              {panel === "settings" && active ? (
                <LoomBotSettingsPanel
                  key={active.id}
                  bot={active}
                  routinesCount={routinesCount}
                  computer={computerPanel}
                  subView={botSubView}
                  onSubViewChange={setBotSubView}
                  onSave={async ({ computerMode, ...patch }) => {
                    if (computerMode !== undefined && computerMode !== active.computerMode) {
                      await rpc.bots.setComputer({
                        botId: active.id,
                        mode: computerMode,
                      });
                    }
                    const updated = await rpc.bots.update({ botId: active.id, ...patch });
                    setBots((current) =>
                      current.map((bot) => (bot.id === updated.id ? updated : bot)),
                    );
                    await refreshBots().catch(() => undefined);
                  }}
                  onExport={async () => {
                    const manifest = await rpc.export.bot({ botId: active.id });
                    const blob = new Blob([JSON.stringify(manifest, null, 2)], {
                      type: "application/json",
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `${active.name.toLowerCase().replace(/\s+/g, "-")}-export.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  onClear={() => onClearBot(active)}
                  onOpenSchedule={() => onOpenSchedule?.()}
                  onOpenUsage={() => onOpenUsage?.()}
                  onOpenMarketplace={(tab) => onOpenMarketplace?.(tab)}
                  onOpenLibrary={() => (onOpenLibrary ? onOpenLibrary() : navigate("/app/artifacts"))}
                />
              ) : botView && active ? (
                <BotSettings
                  key={active.id}
                  bot={active}
                  view={botView}
                  onViewChange={setPanel}
                  onClose={() => setPanel("workspace")}
                  computer={computerPanel}
                  focusModel={modelFocusRequest}
                  onSave={async ({ computerMode, ...patch }) => {
                    if (computerMode !== undefined && computerMode !== active.computerMode) {
                      await rpc.bots.setComputer({
                        botId: active.id,
                        mode: computerMode,
                      });
                    }
                    const updated = await rpc.bots.update({ botId: active.id, ...patch });
                    setBots((current) =>
                      current.map((bot) => (bot.id === updated.id ? updated : bot)),
                    );
                    await refreshBots().catch(() => undefined);
                  }}
                  onExport={async () => {
                    const manifest = await rpc.export.bot({ botId: active.id });
                    const blob = new Blob([JSON.stringify(manifest, null, 2)], {
                      type: "application/json",
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `${active.name.toLowerCase().replace(/\s+/g, "-")}-export.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  onClear={() => onClearBot(active)}
                />
              ) : null}
            </div>
          </div>
        )
      ) : null}
    </ResizableSidePanel>
  );
}
