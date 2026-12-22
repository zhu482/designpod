import type {
  LoomPersonalAsset,
  LoomPersonalAssetGraphLink,
} from "@designpod/canvas-contracts/ipc";
import type {
  KnowledgeGraphEdge,
  LibraryGraphLineageData,
  LoomAgentProfileLike,
  LoomKnowledgeGraphNode,
  LoomLibraryFolderLike,
  LoomStoredFileRow,
  ManualGraphLink,
} from "@designpod/canvas-contracts/library";
import {
  buildLibraryKnowledgeGraph,
  collectNeighborhood,
} from "@designpod/canvas-contracts/library";
import type { Bot } from "@designpod/contracts";
import { bestEffort } from "@designpod/logging/best-effort";
import { BotAvatar, ListSearchInput } from "@designpod/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { t as coreT, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  Bot as BotIcon,
  Check,
  GitFork,
  Hash,
  Link as Link2,
  Maximize2,
  MessageSquare,
  Minus,
  Plus,
  PlusSquare,
  RotateCcw,
  Search,
  Tag,
  Terminal,
  Trash2,
  Workflow,
  X,
} from "lucide-react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";
import type { LibraryItem } from "./LoomLibraryDetailModal";
import { formatLibraryBytes } from "./LoomLibraryDetailModal";
import type { GraphNodePosition, GraphPhysicsState } from "./library-graph-physics";
import {
  extractPinnedGraphPositions,
  readSavedGraphPositions,
  saveGraphPositions,
  snapshotGraphPositions,
  stepGraphPhysics,
  syncGraphPhysicsState,
} from "./library-graph-physics";

const MANUAL_LINKS_STORAGE_KEY = "loom.library.graph.manualLinks.v1";
const RELATION_PRESETS: readonly { value: string; label: MessageDescriptor }[] = [
  { value: "参考自", label: msg`Referenced from` },
  { value: "衍生自", label: msg`Derived from` },
  { value: "属于", label: msg`Belongs to` },
  { value: "相关", label: msg`Related to` },
  { value: "竞品", label: msg`Competitor` },
];

function readManualLinks(): ManualGraphLink[] {
  try {
    const raw = window.localStorage.getItem(MANUAL_LINKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ManualGraphLink =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        typeof item.source === "string" &&
        typeof item.target === "string" &&
        typeof item.label === "string",
    );
  } catch {
    return [];
  }
}

function saveManualLinks(links: readonly ManualGraphLink[]): void {
  try {
    window.localStorage.setItem(MANUAL_LINKS_STORAGE_KEY, JSON.stringify(links));
  } catch {
    // ignore storage quota
  }
}

function toGraphNodeId(rawId: string): string {
  const clean = rawId.trim();
  if (
    clean.startsWith("asset:") ||
    clean.startsWith("concept:") ||
    clean.startsWith("agent:") ||
    clean.startsWith("folder:") ||
    clean.startsWith("workflow:")
  ) {
    return clean;
  }
  return `asset:${clean}`;
}

function toManualGraphLink(link: LoomPersonalAssetGraphLink): ManualGraphLink {
  return {
    id: link.id,
    source: toGraphNodeId(link.sourceAssetId),
    target: toGraphNodeId(link.targetAssetId),
    label: link.label,
    createdAt: link.createdAt,
  };
}

function truncate(text: string, max: number): string {
  const clean = text.trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function formatShortTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function edgeCurvePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): { d: string; mx: number; my: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const bow = Math.min(28, dist * 0.12);
  const nx = -dy / dist;
  const ny = dx / dist;
  const cx = (x1 + x2) * 0.5 + nx * bow;
  const cy = (y1 + y2) * 0.5 + ny * bow;
  return {
    d: `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`,
    mx: (x1 + 2 * cx + x2) * 0.25,
    my: (y1 + 2 * cy + y2) * 0.25,
  };
}

function nodeKindBadge(kind: LoomKnowledgeGraphNode["kind"]): string {
  switch (kind) {
    case "asset":
      return coreT`Reference Asset`;
    case "concept":
      return coreT`AI Entity`;
    case "agent":
      return coreT`Assistant Node`;
    case "workflow":
      return coreT`Workflow Lineage`;
    default:
      return coreT`Node`;
  }
}

export function LoomLibraryGraphView({
  items,
  botsById,
  lineage,
  onSelectItem,
  onUseInChat,
  onAddToCanvas,
}: {
  items: readonly LibraryItem[];
  botsById: ReadonlyMap<string, Bot>;
  lineage?: LibraryGraphLineageData | undefined;
  onSelectItem: (item: LibraryItem) => void;
  onUseInChat: (item: LibraryItem) => void;
  onAddToCanvas: (item: LibraryItem) => Promise<void>;
}) {
  const { t, i18n } = useLingui();
  const containerRef = useRef<HTMLDivElement>(null);

  const [graphSearch, setGraphSearch] = useState("");
  const [showLineage, setShowLineage] = useState(true);
  const [showConcepts, setShowConcepts] = useState(true);
  const [showAgents, setShowAgents] = useState(true);
  const [hopDepth, setHopDepth] = useState<1 | 2>(2);

  const [manualLinks, setManualLinks] = useState<ManualGraphLink[]>(() => readManualLinks());

  useEffect(() => {
    let cancelled = false;
    void bestEffort(
      "load-personal-graph-links",
      loomPersonalAssetsApi.listGraphLinks("manual").then((res) => {
        if (cancelled || !res?.ok) return;
        const remote = res.links.map(toManualGraphLink);
        const remoteIds = new Set(remote.map((l) => l.id));
        const legacyLocal = readManualLinks().filter((l) => !remoteIds.has(l.id));
        if (legacyLocal.length > 0) {
          void bestEffort(
            "migrate-legacy-manual-graph-links",
            loomPersonalAssetsApi.saveGraphLinks(
              legacyLocal.map((l) => ({
                id: l.id,
                sourceAssetId: l.source,
                targetAssetId: l.target,
                kind: "manual" as const,
                label: l.label,
                createdAt: l.createdAt,
              })),
            ),
          );
        }
        const merged = [...remote, ...legacyLocal];
        setManualLinks(merged);
        saveManualLinks(merged);
      }),
    );
    return () => {
      cancelled = true;
    };
  }, []);
  const [linkingMode, setLinkingMode] = useState(false);
  const [linkSourceId, setLinkSourceId] = useState<string | null>(null);
  const [linkDraftTargetId, setLinkDraftTargetId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const [zoom, setZoom] = useState(0.92);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const didMoveRef = useRef(false);
  const hasCenteredRef = useRef(false);

  const [savedPositions, setSavedPositions] = useState<Record<string, GraphNodePosition>>(() =>
    readSavedGraphPositions(),
  );
  const physicsRef = useRef<GraphPhysicsState | null>(null);
  const [nodePositions, setNodePositions] = useState<Record<string, GraphNodePosition>>({});
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const activeNeighborsRef = useRef<Set<string> | null>(null);
  const rafRef = useRef<number | null>(null);
  const nodeDragRef = useRef<{
    nodeId: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickNodeIdRef = useRef<string | null>(null);

  const itemByRowId = useMemo(() => new Map(items.map((item) => [item.key, item])), [items]);

  const graphModel = useMemo(() => {
    const files: LoomStoredFileRow[] = [];
    const personalByRowId = new Map<string, LoomPersonalAsset>();
    for (const item of items) {
      files.push({
        id: item.key,
        name: item.name,
        size: item.sizeBytes,
        kind: item.modality === "image" ? "image" : "file",
        mimeType: item.mimeType,
        previewKind:
          item.modality === "image"
            ? "image"
            : item.mimeType === "application/pdf"
              ? "pdf"
              : item.modality === "doc" || item.modality === "code" || item.modality === "table"
                ? "text"
                : "none",
        previewUrl: item.previewUrl ?? null,
        source: item.sourceType === "personal" ? "workspace" : "generated",
        agentId: item.botId,
        conversation: null,
        messageId: null,
        createdAt: new Date(item.createdAtMs).toISOString(),
        status: "available",
        deletable: true,
      });
      if (item.personalAsset) {
        personalByRowId.set(item.key, item.personalAsset);
      }
    }
    const agents: LoomAgentProfileLike[] = [...botsById.values()].map((b) => ({
      id: b.id,
      name: b.name,
    }));
    const folders: LoomLibraryFolderLike[] = [];
    const normalizedLineage: LibraryGraphLineageData | undefined = lineage
      ? {
          workflows: lineage.workflows.map((wf) => ({
            ...wf,
            fileIds: wf.fileIds.map((id) =>
              itemByRowId.has(id) ? id : itemByRowId.has(`personal:${id}`) ? `personal:${id}` : id,
            ),
            derivations: wf.derivations.map((edge) => ({
              fromFileId: itemByRowId.has(edge.fromFileId)
                ? edge.fromFileId
                : itemByRowId.has(`personal:${edge.fromFileId}`)
                  ? `personal:${edge.fromFileId}`
                  : edge.fromFileId,
              toFileId: itemByRowId.has(edge.toFileId)
                ? edge.toFileId
                : itemByRowId.has(`personal:${edge.toFileId}`)
                  ? `personal:${edge.toFileId}`
                  : edge.toFileId,
              label: edge.label,
            })),
          })),
          canvases: lineage.canvases.map((c) => ({
            ...c,
            fileIds: c.fileIds.map((id) =>
              itemByRowId.has(id) ? id : itemByRowId.has(`personal:${id}`) ? `personal:${id}` : id,
            ),
            edges: c.edges.map((edge) => ({
              fromFileId: itemByRowId.has(edge.fromFileId)
                ? edge.fromFileId
                : itemByRowId.has(`personal:${edge.fromFileId}`)
                  ? `personal:${edge.fromFileId}`
                  : edge.fromFileId,
              toFileId: itemByRowId.has(edge.toFileId)
                ? edge.toFileId
                : itemByRowId.has(`personal:${edge.toFileId}`)
                  ? `personal:${edge.toFileId}`
                  : edge.toFileId,
              label: edge.label,
            })),
          })),
        }
      : undefined;
    return buildLibraryKnowledgeGraph({
      files,
      personalByRowId,
      agents,
      folders,
      folderOfFile: () => undefined,
      lineage: normalizedLineage,
      manualLinks,
      showConcepts,
      showLineage,
      showAgents,
      showFolders: false,
      isZh: i18n.locale.startsWith("zh"),
    });
  }, [
    botsById,
    i18n.locale,
    itemByRowId,
    items,
    lineage,
    manualLinks,
    showAgents,
    showConcepts,
    showLineage,
  ]);

  // Sync physics simulation bodies whenever the underlying graph structure updates.
  useEffect(() => {
    const next = syncGraphPhysicsState(
      physicsRef.current,
      graphModel.nodes,
      graphModel.edges,
      savedPositions,
    );
    physicsRef.current = next;
    setNodePositions(snapshotGraphPositions(next));
  }, [graphModel.edges, graphModel.nodes, savedPositions]);

  const stopPhysicsLoop = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const ensurePhysicsLoop = useCallback(() => {
    if (rafRef.current !== null) return;
    const tick = () => {
      rafRef.current = null;
      const state = physicsRef.current;
      if (!state) return;
      const active = stepGraphPhysics(state, activeNeighborsRef.current);
      setNodePositions(snapshotGraphPositions(state));
      if (active) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        activeNeighborsRef.current = null;
      }
    };
    rafRef.current = window.requestAnimationFrame(tick);
  }, []);

  useEffect(() => stopPhysicsLoop, [stopPhysicsLoop]);

  const getNodePos = useCallback(
    (node: LoomKnowledgeGraphNode): GraphNodePosition =>
      nodePositions[node.id] ?? { x: node.x, y: node.y },
    [nodePositions],
  );

  const hasCustomLayout = useMemo(
    () => Object.keys(savedPositions).some((id) => graphModel.nodeById.has(id)),
    [graphModel.nodeById, savedPositions],
  );

  const fitView = useCallback(() => {
    const el = containerRef.current;
    if (!el || graphModel.nodes.length === 0) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of graphModel.nodes) {
      const pos = physicsRef.current?.bodies.get(n.id) ?? n;
      minX = Math.min(minX, pos.x - n.radius - 48);
      maxX = Math.max(maxX, pos.x + n.radius + 48);
      minY = Math.min(minY, pos.y - n.radius - 48);
      maxY = Math.max(maxY, pos.y + n.radius + 48);
    }
    const rect = el.getBoundingClientRect();
    const graphW = Math.max(240, maxX - minX);
    const graphH = Math.max(240, maxY - minY);
    const nextZoom = Math.min(
      1.2,
      Math.max(0.45, Math.min((rect.width - 120) / graphW, (rect.height - 140) / graphH)),
    );
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    setZoom(nextZoom);
    setPan({
      x: rect.width * 0.5 - cx * nextZoom,
      y: rect.height * 0.5 - cy * nextZoom,
    });
  }, [graphModel.nodes]);

  const resetLayout = useCallback(() => {
    stopPhysicsLoop();
    saveGraphPositions({});
    setSavedPositions({});
    const state = physicsRef.current;
    if (state) {
      state.draggingId = null;
      for (const body of state.bodies.values()) {
        body.x = body.homeX;
        body.y = body.homeY;
        body.vx = 0;
        body.vy = 0;
        body.pinned = false;
      }
      setNodePositions(snapshotGraphPositions(state));
    }
    window.requestAnimationFrame(() => fitView());
  }, [fitView, stopPhysicsLoop]);

  useEffect(() => {
    if (graphModel.nodes.length > 0 && !hasCenteredRef.current) {
      hasCenteredRef.current = true;
      window.requestAnimationFrame(() => fitView());
    }
  }, [fitView, graphModel.nodes.length]);

  const selectedNode = useMemo(
    () => (selectedNodeId ? (graphModel.nodeById.get(selectedNodeId) ?? null) : null),
    [graphModel.nodeById, selectedNodeId],
  );

  const selectedAssetItem = useMemo(() => {
    if (!selectedNode || selectedNode.kind !== "asset" || !selectedNode.file?.id) return null;
    return itemByRowId.get(selectedNode.file.id) ?? null;
  }, [itemByRowId, selectedNode]);

  const highlightedIds = useMemo(() => {
    const q = graphSearch.trim().toLowerCase();
    if (q) {
      const seeds = new Set<string>();
      for (const n of graphModel.nodes) {
        if (
          n.label.toLowerCase().includes(q) ||
          n.subtitle.toLowerCase().includes(q) ||
          n.tags.some((t) => t.toLowerCase().includes(q))
        ) {
          seeds.add(n.id);
        }
      }
      if (seeds.size === 0) return new Set<string>();
      return collectNeighborhood(seeds, graphModel.neighborsById, hopDepth);
    }
    if (selectedNodeId && graphModel.nodeById.has(selectedNodeId)) {
      return collectNeighborhood(new Set([selectedNodeId]), graphModel.neighborsById, hopDepth);
    }
    return null;
  }, [
    graphModel.neighborsById,
    graphModel.nodeById,
    graphModel.nodes,
    graphSearch,
    hopDepth,
    selectedNodeId,
  ]);

  const selectedNodeEdges = useMemo(() => {
    if (!selectedNode) return [];
    return graphModel.edges.filter(
      (e) => e.source === selectedNode.id || e.target === selectedNode.id,
    );
  }, [graphModel.edges, selectedNode]);

  const handleNodeClick = (node: LoomKnowledgeGraphNode) => {
    if (suppressClickNodeIdRef.current === node.id) {
      suppressClickNodeIdRef.current = null;
      return;
    }
    if (linkingMode) {
      if (!linkSourceId) {
        setLinkSourceId(node.id);
        setSelectedNodeId(node.id);
        return;
      }
      if (linkSourceId === node.id) {
        setLinkSourceId(null);
        return;
      }
      setLinkDraftTargetId(node.id);
      return;
    }
    setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
  };

  const handleNodePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, node: LoomKnowledgeGraphNode) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      const body = physicsRef.current?.bodies.get(node.id);
      const origX = body?.x ?? node.x;
      const origY = body?.y ?? node.y;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture errors in synthetic test environments
      }
      nodeDragRef.current = {
        nodeId: node.id,
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        origX,
        origY,
        moved: false,
      };
    },
    [],
  );

  const handleNodePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, node: LoomKnowledgeGraphNode) => {
      const drag = nodeDragRef.current;
      if (!drag || drag.nodeId !== node.id || drag.pointerId !== event.pointerId) return;
      const dxScreen = event.clientX - drag.startClientX;
      const dyScreen = event.clientY - drag.startClientY;
      if (!drag.moved) {
        if (Math.hypot(dxScreen, dyScreen) < 4) return;
        drag.moved = true;
        suppressClickNodeIdRef.current = node.id;
        setDraggingNodeId(node.id);
        const state = physicsRef.current;
        if (state) {
          state.draggingId = node.id;
          const body = state.bodies.get(node.id);
          if (body) body.pinned = true;
        }
        const neighbors = new Set<string>(graphModel.neighborsById.get(node.id) ?? []);
        activeNeighborsRef.current = neighbors;
        ensurePhysicsLoop();
      }
      const state = physicsRef.current;
      const body = state?.bodies.get(node.id);
      if (body && state) {
        const currentZoom = zoomRef.current || 1;
        body.x = drag.origX + dxScreen / currentZoom;
        body.y = drag.origY + dyScreen / currentZoom;
        body.vx = 0;
        body.vy = 0;
        body.pinned = true;
        setNodePositions(snapshotGraphPositions(state));
      }
    },
    [ensurePhysicsLoop, graphModel.neighborsById],
  );

  const finishNodeDrag = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, node: LoomKnowledgeGraphNode) => {
      const drag = nodeDragRef.current;
      if (!drag || drag.nodeId !== node.id || drag.pointerId !== event.pointerId) return;
      nodeDragRef.current = null;
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore release errors
      }
      if (!drag.moved) return;

      const state = physicsRef.current;
      if (state) {
        state.draggingId = null;
        const pinned = extractPinnedGraphPositions(state);
        saveGraphPositions(pinned);
        setSavedPositions(pinned);
        ensurePhysicsLoop();
      }
      setDraggingNodeId(null);
      window.setTimeout(() => {
        if (suppressClickNodeIdRef.current === node.id) {
          suppressClickNodeIdRef.current = null;
        }
      }, 0);
    },
    [ensurePhysicsLoop],
  );

  const commitManualLink = (label: string) => {
    if (!linkSourceId || !linkDraftTargetId) return;
    const created: ManualGraphLink = {
      id: `ml-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      source: linkSourceId,
      target: linkDraftTargetId,
      label,
      createdAt: Date.now(),
    };
    const next: ManualGraphLink[] = [...manualLinks, created];
    setManualLinks(next);
    saveManualLinks(next);
    void bestEffort(
      "save-manual-graph-link",
      loomPersonalAssetsApi.saveGraphLinks([
        {
          id: created.id,
          sourceAssetId: created.source,
          targetAssetId: created.target,
          kind: "manual",
          label: created.label,
          createdAt: created.createdAt,
        },
      ]),
    );
    setLinkSourceId(null);
    setLinkDraftTargetId(null);
    setLinkingMode(false);
  };

  const removeManualLink = (manualId: string) => {
    const next = manualLinks.filter((l) => l.id !== manualId);
    setManualLinks(next);
    saveManualLinks(next);
    void bestEffort("delete-manual-graph-link", loomPersonalAssetsApi.deleteGraphLink(manualId));
  };

  if (items.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <section className="flex w-full max-w-[440px] flex-col items-start gap-4">
          <span className="font-mono text-label tracking-wide text-muted-foreground">
            {t`Asset Relationship Graph · No Nodes`}
          </span>
          <h2 className="text-heading2 font-semibold leading-[28px] tracking-[-0.44px] text-foreground">
            {t`Upload or generate assets to build your knowledge graph`}
          </h2>
          <p className="text-body leading-relaxed text-muted-foreground">
            {t`Connects asset tags, assistants, and manual reference links into an interactive graph with zoom, neighborhood focus, and canvas insertion.`}
          </p>
        </section>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      style={{
        backgroundImage: "radial-gradient(circle, rgba(142, 146, 155, 0.24) 1px, transparent 1px)",
        backgroundSize: "24px 24px",
      }}
      onWheel={(e) => {
        e.preventDefault();
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        const factor = e.deltaY < 0 ? 1.08 : 0.92;
        const nextZoom = Math.min(2.2, Math.max(0.35, zoom * factor));
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const worldX = (mx - pan.x) / zoom;
        const worldY = (my - pan.y) / zoom;
        setZoom(nextZoom);
        setPan({ x: mx - worldX * nextZoom, y: my - worldY * nextZoom });
      }}
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).closest("[data-graph-interactive]")) return;
        didMoveRef.current = false;
        dragRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          origX: pan.x,
          origY: pan.y,
          moved: false,
        };
      }}
      onMouseMove={(e) => {
        if (!dragRef.current) return;
        const dx = e.clientX - dragRef.current.startX;
        const dy = e.clientY - dragRef.current.startY;
        if (!dragRef.current.moved && Math.hypot(dx, dy) > 4) {
          dragRef.current.moved = true;
          didMoveRef.current = true;
        }
        setPan({
          x: dragRef.current.origX + dx,
          y: dragRef.current.origY + dy,
        });
      }}
      onMouseUp={() => {
        dragRef.current = null;
      }}
      onMouseLeave={() => {
        dragRef.current = null;
      }}
      onClick={(e) => {
        if (didMoveRef.current) return;
        if ((e.target as HTMLElement).closest("[data-graph-interactive]")) return;
        setSelectedNodeId(null);
      }}
      className="relative flex-1 cursor-grab overflow-hidden select-none active:cursor-grabbing"
    >
      {/* Top Floating Controls */}
      <div
        data-graph-interactive
        className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-center justify-between gap-3 px-4 pt-3"
      >
        {/* Left Stats + Search + Connect Pill */}
        <div className="pointer-events-auto inline-flex flex-wrap items-center gap-1 rounded-full border border-white/90 bg-card/92 p-1 shadow-[0_6px_20px_rgba(20,21,24,0.06)] backdrop-blur-md dark:border-border">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 text-label text-muted-foreground tabular-nums">
            <GitFork className="size-3.5" />
            <span>
              {t`${graphModel.stats.assetCount} assets · ${graphModel.stats.conceptCount} entities · ${graphModel.stats.edgeCount} links`}
            </span>
          </span>

          <ListSearchInput
            query={graphSearch}
            setQuery={setGraphSearch}
            label={t`Locate node`}
            placeholder={t`Locate node…`}
            shape="pill"
            size="sm"
            surface="muted"
            className="w-44"
          />

          <button
            type="button"
            onClick={() => {
              setLinkingMode((prev) => !prev);
              setLinkSourceId(null);
              setLinkDraftTargetId(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-label font-medium transition-colors ${
              linkingMode
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-foreground hover:bg-[#C7BEDB]/35 dark:bg-muted"
            }`}
          >
            <Link2 className="size-3.5" />
            <span>
              {linkingMode
                ? linkSourceId
                  ? t`Click target node…`
                  : t`Click source node…`
                : t`Link Assets`}
            </span>
          </button>
        </div>

        {/* Right Layer Toggles + Hop Depth */}
        <div className="pointer-events-auto flex items-center gap-2">
          <div className="inline-flex items-center gap-1 rounded-full border border-white/90 bg-card/92 p-1 shadow-[0_6px_20px_rgba(20,21,24,0.06)] backdrop-blur-md dark:border-border">
            <button
              type="button"
              aria-pressed={showLineage}
              onClick={() => setShowLineage((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-label font-medium transition-colors ${
                showLineage
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Workflow className="size-3.5" />
              <span>{t`Lineage`}</span>
            </button>
            <button
              type="button"
              aria-pressed={showConcepts}
              onClick={() => setShowConcepts((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-label font-medium transition-colors ${
                showConcepts
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Tag className="size-3.5" />
              <span>{t`AI Entities`}</span>
            </button>
            <button
              type="button"
              aria-pressed={showAgents}
              onClick={() => setShowAgents((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-label font-medium transition-colors ${
                showAgents
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <BotIcon className="size-3.5" />
              <span>{t`Assistants`}</span>
            </button>
          </div>

          <div className="inline-flex items-center gap-1 rounded-full border border-white/90 bg-card/92 p-1 shadow-[0_6px_20px_rgba(20,21,24,0.06)] backdrop-blur-md dark:border-border">
            {([1, 2] as const).map((depth) => {
              const active = hopDepth === depth;
              return (
                <button
                  key={depth}
                  type="button"
                  onClick={() => setHopDepth(depth)}
                  className={`rounded-full px-2.5 py-1 text-label font-medium tabular-nums transition-colors ${
                    active
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t`${depth}-hop`}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* World-Space Canvas: SVG Edges + Crisp HTML Nodes */}
      <div
        className="absolute inset-0"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: "0 0",
        }}
      >
        {/* SVG Edges Layer */}
        <svg
          className="pointer-events-none absolute inset-0 overflow-visible"
          width="1"
          height="1"
          aria-hidden="true"
        >
          {graphModel.edges.map((edge) => {
            const s = graphModel.nodeById.get(edge.source);
            const t = graphModel.nodeById.get(edge.target);
            if (!s || !t) return null;
            const sp = getNodePos(s);
            const tp = getNodePos(t);
            const curve = edgeCurvePath(sp.x, sp.y, tp.x, tp.y);
            const focusId = draggingNodeId ?? selectedNodeId;
            const isDim =
              draggingNodeId === null &&
              highlightedIds !== null &&
              (!highlightedIds.has(s.id) || !highlightedIds.has(t.id));
            const isBright =
              focusId !== null && (edge.source === focusId || edge.target === focusId);

            let stroke = "#8E929B";
            let strokeOpacity = isDim ? 0.08 : isBright ? 0.55 : 0.28;
            let strokeWidth = 1.25;
            let dashArray: string | undefined;

            if (edge.kind === "concept") {
              stroke = "#C7BEDB";
              dashArray = "4 4";
              strokeWidth = isBright ? 1.8 : 1.4;
              strokeOpacity = isDim ? 0.1 : isBright ? 0.95 : 0.65;
            } else if (edge.kind === "lineage") {
              stroke = "#141518";
              strokeWidth = isBright ? 2 : 1.65;
              strokeOpacity = isDim ? 0.08 : isBright ? 0.72 : 0.36;
            } else if (edge.kind === "manual") {
              stroke = "#F0B699";
              strokeWidth = isBright ? 2.2 : 1.75;
              strokeOpacity = isDim ? 0.12 : 0.9;
            }

            return (
              <g key={edge.id}>
                <path
                  d={curve.d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                  strokeDasharray={dashArray}
                  strokeOpacity={strokeOpacity}
                  strokeLinecap="round"
                />
                {edge.kind === "manual" && !isDim && (isBright || manualLinks.length <= 12) ? (
                  <g transform={`translate(${curve.mx}, ${curve.my})`}>
                    <rect
                      x={-24}
                      y={-9}
                      width={48}
                      height={18}
                      rx={9}
                      fill="#FFFFFF"
                      fillOpacity={0.94}
                      stroke="#F0B699"
                      strokeWidth={1}
                    />
                    <text
                      x={0}
                      y={3.5}
                      textAnchor="middle"
                      fontSize={10}
                      fill="#141518"
                      fontWeight={500}
                    >
                      {truncate(edge.label, 6)}
                    </text>
                  </g>
                ) : null}
              </g>
            );
          })}
        </svg>

        {/* Crisp HTML Nodes Layer */}
        {graphModel.nodes.map((node) => {
          const isSelected = selectedNodeId === node.id;
          const isLinkSource = linkSourceId === node.id;
          const isDragging = draggingNodeId === node.id;
          const isDim =
            draggingNodeId === null && highlightedIds !== null && !highlightedIds.has(node.id);
          const wrapperOpacity = isDim ? "opacity-25" : "opacity-100";
          const pos = getNodePos(node);
          const nodeStyle = {
            left: 0,
            top: 0,
            transform: `translate3d(${pos.x}px, ${pos.y}px, 0) translate(-50%, -50%)${isDragging ? " scale(1.06)" : ""}`,
          } as const;
          const dragHandlers = {
            onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) =>
              handleNodePointerDown(e, node),
            onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) =>
              handleNodePointerMove(e, node),
            onPointerUp: (e: ReactPointerEvent<HTMLButtonElement>) => finishNodeDrag(e, node),
            onPointerCancel: (e: ReactPointerEvent<HTMLButtonElement>) => finishNodeDrag(e, node),
          };
          const dragSurfaceClass = isDragging
            ? "z-30 cursor-grabbing shadow-[0_18px_40px_rgba(20,21,24,0.18)]"
            : "cursor-grab active:cursor-grabbing";

          if (node.kind === "agent") {
            const bot = node.agent?.id ? botsById.get(node.agent.id) : undefined;
            return (
              <button
                key={node.id}
                type="button"
                data-graph-interactive
                data-graph-node-id={node.id}
                data-dragging={isDragging ? "true" : undefined}
                {...dragHandlers}
                onClick={() => handleNodeClick(node)}
                style={nodeStyle}
                className={`absolute flex touch-none items-center gap-2 whitespace-nowrap rounded-full border bg-card px-3.5 py-2 shadow-[0_8px_24px_rgba(20,21,24,0.08)] transition-[box-shadow,border-color,opacity] duration-150 ${dragSurfaceClass} ${
                  isSelected || isLinkSource || isDragging
                    ? "border-primary ring-2 ring-primary/20"
                    : "border-border/60 hover:border-foreground/25"
                } ${wrapperOpacity}`}
              >
                {bot ? (
                  <BotAvatar
                    avatarSet={bot.avatarSet}
                    color={bot.color}
                    identity={bot.id}
                    size={24}
                    status={bot.status}
                  />
                ) : (
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">
                    <BotIcon className="size-3.5" />
                  </span>
                )}
                <span className="text-body-sm font-semibold text-foreground">{node.label}</span>
                <span className="font-mono text-caption text-muted-foreground tabular-nums">
                  {t`${node.degree} assets`}
                </span>
              </button>
            );
          }

          if (node.kind === "concept") {
            return (
              <button
                key={node.id}
                type="button"
                data-graph-interactive
                data-graph-node-id={node.id}
                data-dragging={isDragging ? "true" : undefined}
                {...dragHandlers}
                onClick={() => handleNodeClick(node)}
                style={nodeStyle}
                className={`absolute flex touch-none items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-label font-medium shadow-xs transition-[box-shadow,border-color,background-color,opacity] duration-150 ${dragSurfaceClass} ${
                  isSelected || isLinkSource || isDragging
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-[#C7BEDB]/60 bg-muted text-foreground hover:border-primary/40 dark:border-border dark:bg-muted"
                } ${wrapperOpacity}`}
              >
                <span># {truncate(node.label, 14)}</span>
                <span
                  className={`font-mono text-caption tabular-nums ${
                    isSelected || isLinkSource || isDragging
                      ? "text-primary-foreground/80"
                      : "text-muted-foreground"
                  }`}
                >
                  {node.degree}
                </span>
              </button>
            );
          }

          if (node.kind === "workflow") {
            return (
              <button
                key={node.id}
                type="button"
                data-graph-interactive
                data-graph-node-id={node.id}
                data-dragging={isDragging ? "true" : undefined}
                {...dragHandlers}
                onClick={() => handleNodeClick(node)}
                style={nodeStyle}
                className={`absolute flex touch-none items-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 py-2 text-primary-foreground shadow-[0_12px_32px_rgba(20,21,24,0.18)] transition-[box-shadow,opacity] duration-150 ${dragSurfaceClass} ${
                  isSelected || isDragging ? "ring-2 ring-[#C7BEDB]" : ""
                } ${wrapperOpacity}`}
              >
                <GitFork className="size-3.5 text-[#C7BEDB]" />
                <span className="text-label font-medium">{truncate(node.label, 18)}</span>
                <span className="rounded-full bg-white/15 px-2 py-0.5 font-mono text-caption tabular-nums">
                  {node.degree}
                </span>
              </button>
            );
          }

          const assetItem = node.file?.id ? itemByRowId.get(node.file.id) : undefined;
          const isImage = Boolean(assetItem?.modality === "image" && assetItem.previewUrl);
          const isCode = assetItem?.modality === "code";

          return (
            <button
              key={node.id}
              type="button"
              data-graph-interactive
              data-graph-node-id={node.id}
              data-dragging={isDragging ? "true" : undefined}
              {...dragHandlers}
              onClick={() => handleNodeClick(node)}
              style={nodeStyle}
              className={`group absolute flex touch-none flex-col items-center gap-1.5 transition-opacity duration-150 ${
                isDragging ? "z-30 cursor-grabbing" : "cursor-grab active:cursor-grabbing"
              } ${wrapperOpacity}`}
            >
              {isImage && assetItem?.previewUrl ? (
                <div
                  className={`relative rounded-[14px] transition-transform duration-150 group-hover:scale-105 ${
                    isSelected
                      ? "bg-card p-0.5 ring-2 ring-primary shadow-[0_12px_28px_rgba(20,21,24,0.14)]"
                      : isLinkSource
                        ? "bg-card p-0.5 ring-2 ring-[#F0B699] shadow-[0_10px_24px_rgba(20,21,24,0.12)]"
                        : "ring-1 ring-white shadow-[0_6px_18px_rgba(20,21,24,0.08)] dark:ring-border"
                  }`}
                >
                  <img
                    src={assetItem.previewUrl}
                    alt={node.label}
                    draggable={false}
                    className="size-14 rounded-[12px] object-cover"
                  />
                  {isSelected ? (
                    <span className="absolute -right-2 -top-2 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs">
                      <Check className="size-3" />
                    </span>
                  ) : null}
                </div>
              ) : (
                <div
                  className={`relative flex size-11 items-center justify-center rounded-[12px] border bg-card font-mono text-caption font-medium text-foreground shadow-xs transition-transform duration-150 group-hover:scale-105 ${
                    isSelected
                      ? "border-primary ring-2 ring-primary shadow-[0_10px_24px_rgba(20,21,24,0.12)]"
                      : isLinkSource
                        ? "border-[#F0B699] ring-2 ring-[#F0B699]"
                        : "border-border/60"
                  }`}
                >
                  {isCode ? (
                    <Terminal className="size-4 text-foreground" />
                  ) : (
                    <span>{node.ext || assetItem?.extLabel || "FILE"}</span>
                  )}
                  {isSelected ? (
                    <span className="absolute -right-1.5 -top-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs">
                      <Check className="size-2.5" />
                    </span>
                  ) : null}
                </div>
              )}

              <span
                className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-label shadow-xs transition-colors ${
                  isSelected
                    ? "bg-primary font-medium text-primary-foreground"
                    : "border border-border/40 bg-card/95 text-foreground"
                }`}
              >
                {truncate(node.label, 14)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Floating Right-Side Inspector Card */}
      {selectedNode ? (
        <aside
          data-graph-interactive
          aria-label={t`Selected node details`}
          className="absolute right-6 top-16 z-20 flex w-72 flex-col gap-3.5 rounded-[24px] border border-white/90 bg-card/95 p-4 shadow-[0_14px_36px_rgba(20,21,24,0.08)] backdrop-blur-md dark:border-border"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-label font-medium text-muted-foreground">
              {t`Lineage & Entity Details`}
            </span>
            <div className="flex items-center gap-1.5">
              <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-caption text-foreground dark:bg-muted">
                {nodeKindBadge(selectedNode.kind)}
              </span>
              <button
                type="button"
                aria-label={t`Close details`}
                onClick={() => setSelectedNodeId(null)}
                className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {selectedAssetItem?.modality === "image" && selectedAssetItem.previewUrl ? (
              <img
                src={selectedAssetItem.previewUrl}
                alt={selectedAssetItem.name}
                className="size-14 shrink-0 rounded-[12px] object-cover ring-1 ring-border/50"
              />
            ) : selectedNode.kind === "agent" ? (
              (() => {
                const bot = selectedNode.agent?.id
                  ? botsById.get(selectedNode.agent.id)
                  : undefined;
                return bot ? (
                  <BotAvatar
                    avatarSet={bot.avatarSet}
                    color={bot.color}
                    identity={bot.id}
                    size={48}
                    status={bot.status}
                  />
                ) : (
                  <div className="flex size-12 shrink-0 items-center justify-center rounded-[12px] bg-muted">
                    <BotIcon className="size-5 text-foreground" />
                  </div>
                );
              })()
            ) : (
              <div className="flex size-12 shrink-0 items-center justify-center rounded-[12px] bg-muted font-mono text-caption font-medium text-foreground dark:bg-muted">
                {selectedNode.kind === "concept" ? (
                  <Hash className="size-4" />
                ) : (
                  (selectedAssetItem?.extLabel ?? selectedNode.ext ?? "FILE")
                )}
              </div>
            )}

            <div className="flex min-w-0 flex-col gap-0.5">
              <h3 className="truncate text-body font-semibold leading-5 text-foreground">
                {selectedNode.label}
              </h3>
              <span className="truncate font-mono text-label text-muted-foreground tabular-nums">
                {selectedAssetItem
                  ? `${formatLibraryBytes(selectedAssetItem.sizeBytes)}${
                      selectedAssetItem.botId && botsById.get(selectedAssetItem.botId)
                        ? ` · ${botsById.get(selectedAssetItem.botId)?.name}`
                        : ""
                    } · ${formatShortTime(selectedAssetItem.createdAtMs)}`
                  : selectedNode.subtitle || t`${selectedNodeEdges.length} linked`}
              </span>
            </div>
          </div>

          {selectedAssetItem?.description ? (
            <p className="line-clamp-2 text-label leading-[18px] text-muted-foreground">
              {selectedAssetItem.description}
            </p>
          ) : null}

          {selectedNode.tags.length > 0 ? (
            <div className="flex flex-col gap-1.5 border-t border-border/40 pt-2.5">
              <span className="text-label font-medium text-muted-foreground">
                {t`AI Detected Entities`}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {selectedNode.tags.slice(0, 6).map((tagItem) => (
                  <span
                    key={tagItem}
                    className="rounded-full bg-muted px-2.5 py-0.5 text-label font-medium text-foreground dark:bg-muted"
                  >
                    # {tagItem}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5 border-t border-border/40 pt-2.5">
            <span className="text-label font-medium text-muted-foreground">
              {t`Linked Nodes (${selectedNodeEdges.length})`}
            </span>
            <div className="rk-scroll flex max-h-36 flex-col gap-1 overflow-y-auto">
              {selectedNodeEdges.length === 0 ? (
                <span className="text-label text-muted-foreground">{t`No direct links`}</span>
              ) : (
                selectedNodeEdges.map((edge) => {
                  const otherId = edge.source === selectedNode.id ? edge.target : edge.source;
                  const other = graphModel.nodeById.get(otherId);
                  if (!other) return null;
                  return (
                    <div
                      key={edge.id}
                      className="flex items-center justify-between gap-2 rounded-[10px] bg-muted/50 px-2.5 py-1.5 text-label"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedNodeId(other.id)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:text-primary"
                      >
                        <span className="shrink-0 font-mono text-caption text-muted-foreground">
                          {(() => {
                            const preset = RELATION_PRESETS.find((r) => r.value === edge.label);
                            return preset ? i18n._(preset.label) : edge.label || t`Linked`;
                          })()}
                        </span>
                        <span className="truncate font-medium text-foreground">{other.label}</span>
                      </button>
                      {edge.kind === "manual" && edge.manualId ? (
                        <button
                          type="button"
                          aria-label={t`Delete link`}
                          onClick={() => removeManualLink(edge.manualId!)}
                          className="shrink-0 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {selectedAssetItem ? (
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void onAddToCanvas(selectedAssetItem)}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-primary py-2 text-label font-medium text-primary-foreground shadow-[0_4px_12px_rgba(20,21,24,0.14)] transition-colors hover:bg-primary/90"
              >
                <PlusSquare className="size-3.5" />
                <span>{t`Use on canvas`}</span>
              </button>
              <button
                type="button"
                aria-label={t`Send to chat`}
                title={t`Send to chat`}
                onClick={() => onUseInChat(selectedAssetItem)}
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-muted/80"
              >
                <MessageSquare className="size-4" />
              </button>
              <button
                type="button"
                aria-label={t`View details`}
                title={t`View details`}
                onClick={() => onSelectItem(selectedAssetItem)}
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-muted/80"
              >
                <Maximize2 className="size-4" />
              </button>
            </div>
          ) : null}
        </aside>
      ) : null}

      {/* Manual Link Relation Picker Popover */}
      {linkDraftTargetId ? (
        <div
          data-graph-interactive
          className="absolute bottom-20 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/90 bg-card/95 px-4 py-2 shadow-[0_12px_32px_rgba(20,21,24,0.16)] backdrop-blur-md dark:border-border"
        >
          <span className="text-label font-medium text-muted-foreground">
            {t`Choose relation:`}
          </span>
          {RELATION_PRESETS.map((rel) => (
            <button
              key={rel.value}
              type="button"
              onClick={() => commitManualLink(rel.value)}
              className="rounded-full bg-muted px-3 py-1 text-label font-medium text-foreground transition-colors hover:bg-primary hover:text-primary-foreground dark:bg-muted"
            >
              {i18n._(rel.label)}
            </button>
          ))}
          <button
            type="button"
            aria-label={t`Cancel link`}
            onClick={() => {
              setLinkDraftTargetId(null);
              setLinkSourceId(null);
            }}
            className="ml-1 flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}

      {/* Bottom-Left Floating Zoom & Legend Pill */}
      <div
        data-graph-interactive
        className="absolute bottom-6 left-6 z-20 inline-flex items-center gap-4 rounded-full border border-border/40 bg-card/95 px-4 py-1.5 shadow-[0_8px_24px_rgba(20,21,24,0.08)] backdrop-blur-md"
      >
        <div className="inline-flex items-center gap-1.5 border-r border-border/50 pr-4">
          <button
            type="button"
            aria-label={t`Zoom out`}
            onClick={() => setZoom((z) => Math.max(0.35, z - 0.12))}
            className="flex size-6 items-center justify-center rounded-full text-foreground hover:bg-muted"
          >
            <Minus className="size-3.5" />
          </button>
          <span className="min-w-[38px] text-center font-mono text-label text-foreground tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            aria-label={t`Zoom in`}
            onClick={() => setZoom((z) => Math.min(2.2, z + 0.12))}
            className="flex size-6 items-center justify-center rounded-full text-foreground hover:bg-muted"
          >
            <Plus className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={t`Fit to view`}
            title={t`Fit to view`}
            onClick={fitView}
            className="flex size-6 items-center justify-center rounded-full text-foreground hover:bg-muted"
          >
            <Maximize2 className="size-3.5" />
          </button>
          {hasCustomLayout ? (
            <button
              type="button"
              data-testid="graph-reset-layout"
              aria-label={t`Reset layout`}
              title={t`Reset layout`}
              onClick={resetLayout}
              className="flex size-6 items-center justify-center rounded-full text-foreground hover:bg-muted"
            >
              <RotateCcw className="size-3.5" />
            </button>
          ) : null}
        </div>

        <div className="hidden items-center gap-3.5 text-label font-medium text-foreground sm:flex">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full border border-muted-foreground" />
            <span>{t`Asset`}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-primary" />
            <span>{t`Workflow Lineage`}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-[#C7BEDB]" />
            <span>{t`AI Entity`}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full border border-dashed border-muted-foreground" />
            <span>{t`Assistant`}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-[#F0B699]" />
            <span>{t`Manual Link`}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
