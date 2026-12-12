'use client';
import React from 'react';
import { Check, FolderPlus } from 'lucide-react';
import { Button } from '@designpod/canvas-components';
import { useCanvasUiHost } from '../platform/ui-host';
import { cr } from '../locales/canvas-remainder';

/** Only mount when the caller has an actual result. */
export function CanvasSaveAssetButton({ nodeId, className = '', draft }: { nodeId?: string; className?: string; draft?: Parameters<NonNullable<NonNullable<ReturnType<typeof useCanvasUiHost>>['saveResource']>>[0] }) {
  const host = useCanvasUiHost();
  const [busy, setBusy] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [status, setStatus] = React.useState('');
  const resetTimerRef = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => { if (resetTimerRef.current !== undefined) window.clearTimeout(resetTimerRef.current); }, []);
  if (!host?.saveResource) return null;
  return <><Button type="button" variant="ghost" size="icon" className={`loom-tooltip ${className}${saved ? ' is-saved' : ''}`} data-tooltip={status || cr().saveToAssets} aria-label={cr().saveToAssets} aria-busy={busy || undefined} disabled={busy} onPointerDown={event => event.stopPropagation()} onClick={event => {
    event.stopPropagation();
    if (busy) return;
    setBusy(true); setStatus(''); setSaved(false);
    (draft ? host.saveResource!({ ...draft, nodeId: nodeId ?? draft.nodeId }) : new Promise<boolean | void>((resolve, reject) => event.currentTarget.dispatchEvent(new CustomEvent('canvas:save-resource', { bubbles: true, detail: { nodeId, resolve, reject } }))))
      .then((result) => {
        if (result === false) return;
        setSaved(true);
        setStatus(cr().savedToAssets);
        if (resetTimerRef.current !== undefined) window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = window.setTimeout(() => { setSaved(false); setStatus(''); }, 2200);
      })
      .catch(error => setStatus(error instanceof Error ? error.message : cr().saveFailed))
      .finally(() => setBusy(false));
  }}>{saved ? <Check size={17} strokeWidth={1.75} style={{ color: 'var(--status-success, #16a34a)' }} aria-hidden="true" /> : <FolderPlus size={18} strokeWidth={1.75} aria-hidden="true" />}</Button><span className="sr-only" role="status">{status}</span></>;
}
