import type { CanvasCardRef } from "@rakazo/chat-ui/web";
import type { ReactNode } from "react";
import { createContext, useContext, useMemo } from "react";
import type { ArtifactTarget } from "../pages/artifact-open";
import type { ChatCanvasSyncKind, ChatCanvasSyncZone } from "./chat-canvas-sync-layout";

export type ChatCanvasLocateTarget = {
  readonly cardId: string;
  readonly artifactId: string;
  readonly kind: ChatCanvasSyncKind;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly zone: ChatCanvasSyncZone;
  readonly artifactTarget?: ArtifactTarget | undefined;
};

export type PendingAttachmentLocateTarget = {
  readonly id: string;
  readonly file: File;
};

type OpenCanvasCardHandler = (ref: CanvasCardRef) => void;
type LocateChatArtifactHandler = (target: ChatCanvasLocateTarget) => Promise<void> | void;
type LocatePendingAttachmentHandler = (
  attachment: PendingAttachmentLocateTarget,
) => Promise<void> | void;

export type LoomCanvasContextValue = {
  agentId: string | undefined;
  activeProjectId: string | null | undefined;
  onOpenCanvasCard: OpenCanvasCardHandler | undefined;
};

const LoomCanvasNavigationContext = createContext<OpenCanvasCardHandler | undefined>(undefined);
const LoomCanvasInfoContext = createContext<LoomCanvasContextValue>({
  agentId: undefined,
  activeProjectId: undefined,
  onOpenCanvasCard: undefined,
});
const LoomChatArtifactLocateContext = createContext<LocateChatArtifactHandler | undefined>(
  undefined,
);
const LoomPendingAttachmentLocateContext = createContext<
  LocatePendingAttachmentHandler | undefined
>(undefined);

export function LoomCanvasNavigationProvider({
  agentId,
  activeProjectId,
  onOpenCanvasCard,
  onLocateChatArtifact,
  onLocatePendingAttachment,
  children,
}: {
  agentId?: string | undefined;
  activeProjectId?: string | null | undefined;
  onOpenCanvasCard: OpenCanvasCardHandler | undefined;
  onLocateChatArtifact?: LocateChatArtifactHandler | undefined;
  onLocatePendingAttachment?: LocatePendingAttachmentHandler | undefined;
  children: ReactNode;
}) {
  const infoValue = useMemo<LoomCanvasContextValue>(
    () => ({ agentId, activeProjectId, onOpenCanvasCard }),
    [agentId, activeProjectId, onOpenCanvasCard],
  );
  return (
    <LoomCanvasInfoContext.Provider value={infoValue}>
      <LoomCanvasNavigationContext.Provider value={onOpenCanvasCard}>
        <LoomChatArtifactLocateContext.Provider value={onLocateChatArtifact}>
          <LoomPendingAttachmentLocateContext.Provider value={onLocatePendingAttachment}>
            {children}
          </LoomPendingAttachmentLocateContext.Provider>
        </LoomChatArtifactLocateContext.Provider>
      </LoomCanvasNavigationContext.Provider>
    </LoomCanvasInfoContext.Provider>
  );
}

export function useOpenCanvasCard(): OpenCanvasCardHandler | undefined {
  return useContext(LoomCanvasNavigationContext);
}

export function useLoomCanvasContext(): LoomCanvasContextValue {
  return useContext(LoomCanvasInfoContext);
}

export function useLocateChatArtifact(): LocateChatArtifactHandler | undefined {
  return useContext(LoomChatArtifactLocateContext);
}

export function useLocatePendingAttachment(): LocatePendingAttachmentHandler | undefined {
  return useContext(LoomPendingAttachmentLocateContext);
}
