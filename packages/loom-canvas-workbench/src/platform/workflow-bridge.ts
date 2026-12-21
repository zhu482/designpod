"use client";

import React from "react";

export type CanvasWorkflowFieldValue = string | number | boolean;

export type CanvasWorkflowGraphNode = {
  id: string;
  kind: string;
  at: { x: number; y: number };
  fields: Record<string, CanvasWorkflowFieldValue>;
};

export type CanvasWorkflowGraphEdge = {
  id: string;
  from: string;
  to: string;
  type: "text" | "image" | "file";
  branch?: string;
};

export type CanvasWorkflowGraph = {
  nodes: CanvasWorkflowGraphNode[];
  edges: CanvasWorkflowGraphEdge[];
  strokes: Array<{
    id: string;
    brush: string;
    color: string;
    width: number;
    points: Array<{ x: number; y: number }>;
  }>;
};

export type CanvasWorkflowSummary = {
  id: string;
  title: string;
  steps: number;
  updatedAt: string;
  lastRun: { status: string; at: string } | null;
};

export type CanvasWorkflowDetail = {
  summary: CanvasWorkflowSummary;
  graph: CanvasWorkflowGraph;
  revision: number;
};

export type CanvasWorkflowStepStatus =
  | "running"
  | "approval"
  | "done"
  | "failed"
  | "stopped"
  | "skipped";
export type CanvasWorkflowRunStatus =
  | "running"
  | "approval"
  | "stopping"
  | "done"
  | "failed"
  | "stopped";

export type CanvasWorkflowStep = {
  id: string;
  workflowId: string;
  runId: string | null;
  nodeId: string;
  attempt: number;
  status: CanvasWorkflowStepStatus;
  output: string | null;
  outputPath?: string | null;
  branch: string | null;
  error: string | null;
  startedAt: string | null;
  endedAt: string | null;
};

export type CanvasWorkflowRunDetail = {
  run: {
    id: string;
    workflowId: string;
    number: number;
    status: CanvasWorkflowRunStatus;
    error: string | null;
    startedAt: string;
    endedAt: string | null;
  };
  steps: CanvasWorkflowStep[];
};

export type CanvasWorkflowDistillResult = {
  detail: CanvasWorkflowDetail;
  cardIdByNodeId: Record<string, string>;
  parameterized: boolean;
  warnings?: string[];
};

export type CanvasWorkflowUpdateResult =
  | { ok: true; detail: CanvasWorkflowDetail }
  | { ok: false; conflict: true; latest: CanvasWorkflowDetail | null };

export type CanvasWorkflowActiveChatRun = {
  workflowId: string;
  workflowTitle: string;
  runId: string;
  status: CanvasWorkflowRunStatus;
  startedAtMs: number;
  triggerInput?: string;
};

export type CanvasWorkflowBridge = {
  listWorkflows: () => Promise<CanvasWorkflowSummary[]>;
  listActiveChatRuns?: () => Promise<CanvasWorkflowActiveChatRun[]>;
  getWorkflow: (workflowId: string) => Promise<CanvasWorkflowDetail | null>;
  createWorkflow: (input: {
    title: string;
    graph: CanvasWorkflowGraph;
  }) => Promise<{ id: string; title: string }>;
  distillFromCanvas?: (input: {
    canvasState: Record<string, unknown>;
    title?: string;
    parameterize?: boolean;
  }) => Promise<CanvasWorkflowDistillResult>;
  updateWorkflow?: (input: {
    workflowId: string;
    title?: string;
    graph: CanvasWorkflowGraph;
    expectedRevision?: number;
  }) => Promise<CanvasWorkflowUpdateResult>;
  startRun: (input: {
    workflowId: string;
    requestId: string;
    payload?: string;
    imagePaths?: string[];
    fromNodeId?: string;
  }) => Promise<CanvasWorkflowRunDetail>;
  getRun: (runId: string) => Promise<CanvasWorkflowRunDetail | null>;
  stopRun: (runId: string) => Promise<void>;
  retryStep: (input: { stepId: string; requestId: string }) => Promise<void>;
  decideStep: (input: { stepId: string; approved: boolean; response?: string }) => Promise<void>;
  openWorkflowEditor: (workflowId?: string) => void;
  mediaUrl: (attachmentId: string, kind: "image" | "video") => string;
  subscribeChanged?: (listener: (workflowId: string | null) => void) => () => void;
  notifySavedAsWorkflow?: (workflowId: string, title: string) => void;
  notifyWorkflowSynced?: (kind: "pulled" | "pushed" | "conflict", title: string) => void;
};

const CanvasWorkflowBridgeContext = React.createContext<CanvasWorkflowBridge | null>(null);

export function CanvasWorkflowBridgeProvider({
  bridge,
  children,
}: {
  bridge?: CanvasWorkflowBridge | null;
  children: React.ReactNode;
}) {
  return React.createElement(
    CanvasWorkflowBridgeContext.Provider,
    { value: bridge ?? null },
    children,
  );
}

export function useCanvasWorkflowBridge(): CanvasWorkflowBridge | null {
  return React.useContext(CanvasWorkflowBridgeContext);
}
