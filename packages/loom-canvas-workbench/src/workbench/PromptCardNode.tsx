'use client';

import React from 'react';
import { Copy, X } from 'lucide-react';
import { Button } from '@designpod/canvas-components';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { CompositionSafeTextarea } from './CompositionSafeField';
import { handleCanvasCardKeyDown } from './CanvasCardPrimitives';
import { cr } from '../locales/canvas-remainder';

export type WorkbenchPromptCard = {
  id: string;
  imageId: string;
  taskId: string;
  x: number;
  y: number;
  text: string;
  negativePrompt?: string;
  model?: string;
  ratio?: '1:1' | '2:3' | '3:2' | '3:4' | '4:3' | '4:5' | '5:4' | '9:16' | '16:9' | '21:9';
  resolution?: '2K' | '4K';
};

export type PromptCardData = {
  card: WorkbenchPromptCard;
  busy?: boolean;
  onChange: (id: string, text: string) => void;
  onClose: (id: string) => void;
  onGenerate: (id: string) => void;
};

export const PromptCardNode = React.memo(function PromptCardNode({ data, selected }: NodeProps<Node<PromptCardData>>) {
  const { card, busy, onChange, onClose, onGenerate } = data;
  const [copied, setCopied] = React.useState(false);

  async function copyPrompt() {
    await navigator.clipboard.writeText(card.text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <article
      data-canvas-node-surface
      className={`prompt-card-node${selected ? ' is-selected' : ''}`}
      tabIndex={0}
      onKeyDown={event => handleCanvasCardKeyDown(event, { onRemove: () => onClose(card.id) })}
    >
      <Handle type="target" position={Position.Left} className="node-handle" />
      <header className="prompt-card-head prompt-card-drag">
        <div>
          <span>PROMPT</span>
          <strong>{cr().imagePrompt}</strong>
        </div>
        <Button variant="ghost" size="icon" className="nodrag nopan" aria-label={cr().closePrompt} onClick={() => onClose(card.id)}><X size={15} strokeWidth={1.75} aria-hidden="true" /></Button>
      </header>
      <CompositionSafeTextarea
        className={`prompt-card-editor nodrag nopan${selected ? ' nowheel' : ''}`}
        value={card.text}
        onValueChange={text => onChange(card.id, text)}
        spellCheck={false}
        aria-label={cr().imagePrompt}
      />
      <footer className="prompt-card-actions nodrag nopan">
        <Button variant="ghost" className="prompt-copy" onClick={() => void copyPrompt()}>
          <Copy size={14} strokeWidth={1.75} aria-hidden="true" />{copied ? cr().copied : cr().copy}
        </Button>
        <Button variant="primary" className="prompt-generate" disabled={busy || !card.text.trim()} onClick={() => onGenerate(card.id)}>
          {busy ? cr().generatingEllipsis : cr().generateWithPrompt}
        </Button>
      </footer>
    </article>
  );
});

export function buildPromptCardNode(args: {
  card: WorkbenchPromptCard;
  imageWidth: number;
  imageHeight: number;
  busy?: boolean;
  callbacks: Omit<PromptCardData, 'card' | 'busy'>;
}): Node<PromptCardData> {
  const promptHeight = 348;
  return {
    id: args.card.id,
    type: 'promptCard',
    position: {
      x: args.imageWidth + 12,
      y: (args.imageHeight - promptHeight) / 2,
    },
    parentId: args.card.imageId,
    draggable: false,
    selectable: true,
    data: {
      card: args.card,
      busy: args.busy,
      ...args.callbacks,
    },
  };
}
