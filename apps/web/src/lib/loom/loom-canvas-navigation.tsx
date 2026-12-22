import type { CanvasCardRef } from "@designpod/chat-ui/web";
import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useMemo, useRef } from "react";
import type { ArtifactTarget } from "../pages/artifact-open";
import type { ChatCanvasSyncKind, ChatCanvasSyncZone } from "./chat-canvas-sync-layout";
import type { SendToCanvasPayload } from "./use-chat-canvas-sync";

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

export type CanvasCardRetryTarget = CanvasCardRef & {
  readonly title?: string | undefined;
  readonly kind?: string | undefined;
};

type OpenCanvasCardHandler = (ref: CanvasCardRef) => void;
type OpenWorkflowHandler = (workflowId?: string) => void;
type LocateChatArtifactHandler = (target: ChatCanvasLocateTarget) => Promise<void> | void;
type LocatePendingAttachmentHandler = (
  attachment: PendingAttachmentLocateTarget,
) => Promise<void> | void;
type SendToCanvasHandler = (payload: SendToCanvasPayload) => Promise<void> | void;
type RetryCanvasCardHandler = (target: CanvasCardRetryTarget) => Promise<void> | void;
type RestoreCanvasCardHandler = (ref: CanvasCardRef) => Promise<boolean> | boolean;

export type LoomCanvasContextValue = {
  agentId: string | undefined;
  activeProjectId: string | null | undefined;
  onOpenCanvasCard: OpenCanvasCardHandler | undefined;
};

const LoomCanvasNavigationContext = createContext<OpenCanvasCardHandler | undefined>(undefined);
const LoomOpenWorkflowContext = createContext<OpenWorkflowHandler | undefined>(undefined);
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
const LoomSendToCanvasContext = createContext<SendToCanvasHandler | undefined>(undefined);
const LoomRetryCanvasCardContext = createContext<RetryCanvasCardHandler | undefined>(undefined);
const LoomRestoreCanvasCardContext = createContext<RestoreCanvasCardHandler | undefined>(undefined);

export function LoomCanvasNavigationProvider({
  agentId,
  activeProjectId,
  onOpenCanvasCard,
  onOpenWorkflow,
  onLocateChatArtifact,
  onLocatePendingAttachment,
  onSendToCanvas,
  onRetryCanvasCard,
  onRestoreCanvasCard,
  children,
}: {
  agentId?: string | undefined;
  activeProjectId?: string | null | undefined;
  onOpenCanvasCard: OpenCanvasCardHandler | undefined;
  onOpenWorkflow?: OpenWorkflowHandler | undefined;
  onLocateChatArtifact?: LocateChatArtifactHandler | undefined;
  onLocatePendingAttachment?: LocatePendingAttachmentHandler | undefined;
  onSendToCanvas?: SendToCanvasHandler | undefined;
  onRetryCanvasCard?: RetryCanvasCardHandler | undefined;
  onRestoreCanvasCard?: RestoreCanvasCardHandler | undefined;
  children: ReactNode;
}) {
  // Keep callback refs fresh while preserving stable Context identities across
  // high-frequency chat streaming tokens so memo(MessageView) is never defeated.
  const openRef = useRef(onOpenCanvasCard);
  openRef.current = onOpenCanvasCard;
  const openWorkflowRef = useRef(onOpenWorkflow);
  openWorkflowRef.current = onOpenWorkflow;
  const locateArtifactRef = useRef(onLocateChatArtifact);
  locateArtifactRef.current = onLocateChatArtifact;
  const locateAttachmentRef = useRef(onLocatePendingAttachment);
  locateAttachmentRef.current = onLocatePendingAttachment;
  const sendRef = useRef(onSendToCanvas);
  sendRef.current = onSendToCanvas;
  const retryRef = useRef(onRetryCanvasCard);
  retryRef.current = onRetryCanvasCard;
  const restoreRef = useRef(onRestoreCanvasCard);
  restoreRef.current = onRestoreCanvasCard;

  const hasOpen = Boolean(onOpenCanvasCard);
  const hasOpenWorkflow = Boolean(onOpenWorkflow);
  const hasLocateArtifact = Boolean(onLocateChatArtifact);
  const hasLocateAttachment = Boolean(onLocatePendingAttachment);
  const hasSend = Boolean(onSendToCanvas);
  const hasRetry = Boolean(onRetryCanvasCard);
  const hasRestore = Boolean(onRestoreCanvasCard);

  const stableOpen = useCallback<OpenCanvasCardHandler>((ref) => {
    openRef.current?.(ref);
  }, []);
  const stableOpenWorkflow = useCallback<OpenWorkflowHandler>((workflowId) => {
    openWorkflowRef.current?.(workflowId);
  }, []);
  const stableLocateArtifact = useCallback<LocateChatArtifactHandler>((target) => {
    return locateArtifactRef.current?.(target);
  }, []);
  const stableLocateAttachment = useCallback<LocatePendingAttachmentHandler>((attachment) => {
    return locateAttachmentRef.current?.(attachment);
  }, []);
  const stableSend = useCallback<SendToCanvasHandler>((payload) => {
    return sendRef.current?.(payload);
  }, []);
  const stableRetry = useCallback<RetryCanvasCardHandler>((target) => {
    return retryRef.current?.(target);
  }, []);
  const stableRestore = useCallback<RestoreCanvasCardHandler>((ref) => {
    return restoreRef.current ? restoreRef.current(ref) : false;
  }, []);

  const exposedOpen = hasOpen ? stableOpen : undefined;
  const exposedOpenWorkflow = hasOpenWorkflow ? stableOpenWorkflow : undefined;
  const exposedLocateArtifact = hasLocateArtifact ? stableLocateArtifact : undefined;
  const exposedLocateAttachment = hasLocateAttachment ? stableLocateAttachment : undefined;
  const exposedSend = hasSend ? stableSend : undefined;
  const exposedRetry = hasRetry ? stableRetry : undefined;
  const exposedRestore = hasRestore ? stableRestore : undefined;

  const infoValue = useMemo<LoomCanvasContextValue>(
    () => ({ agentId, activeProjectId, onOpenCanvasCard: exposedOpen }),
    [agentId, activeProjectId, exposedOpen],
  );
  return (
    <LoomCanvasInfoContext.Provider value={infoValue}>
      <LoomCanvasNavigationContext.Provider value={exposedOpen}>
        <LoomOpenWorkflowContext.Provider value={exposedOpenWorkflow}>
          <LoomChatArtifactLocateContext.Provider value={exposedLocateArtifact}>
            <LoomPendingAttachmentLocateContext.Provider value={exposedLocateAttachment}>
              <LoomSendToCanvasContext.Provider value={exposedSend}>
                <LoomRetryCanvasCardContext.Provider value={exposedRetry}>
                  <LoomRestoreCanvasCardContext.Provider value={exposedRestore}>
                    {children}
                  </LoomRestoreCanvasCardContext.Provider>
                </LoomRetryCanvasCardContext.Provider>
              </LoomSendToCanvasContext.Provider>
            </LoomPendingAttachmentLocateContext.Provider>
          </LoomChatArtifactLocateContext.Provider>
        </LoomOpenWorkflowContext.Provider>
      </LoomCanvasNavigationContext.Provider>
    </LoomCanvasInfoContext.Provider>
  );
}

export function useOpenCanvasCard(): OpenCanvasCardHandler | undefined {
  return useContext(LoomCanvasNavigationContext);
}

export function useOpenWorkflow(): OpenWorkflowHandler | undefined {
  return useContext(LoomOpenWorkflowContext);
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

export function useSendToCanvas(): SendToCanvasHandler | undefined {
  return useContext(LoomSendToCanvasContext);
}

export function useRetryCanvasCard(): RetryCanvasCardHandler | undefined {
  return useContext(LoomRetryCanvasCardContext);
}

export function useRestoreCanvasCard(): RestoreCanvasCardHandler | undefined {
  return useContext(LoomRestoreCanvasCardContext);
}
