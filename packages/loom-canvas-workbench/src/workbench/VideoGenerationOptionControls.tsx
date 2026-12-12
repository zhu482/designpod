import React from 'react';
import { Button, formatCleanModelLabel } from '@designpod/canvas-components';
import { VIDEO_GENERATION_ASPECTS, VIDEO_GENERATION_RESOLUTIONS, videoGenerationLengths, type ArtifactVideoOptions } from '@designpod/canvas-contracts';
import { requireCanvasMenuRenderer, useCanvasUiHost } from '../platform/ui-host';
import { vn } from '../locales/video-node';
import { cr } from '../locales/canvas-remainder';
import { VideoCameraMoveControl } from './VideoCameraMoveControl';

export const VIDEO_GENERATION_MODES = [
  { id: 't2v', labelKey: 'textToVideo', cap: 't2v' },
  { id: 'firstlast', labelKey: 'firstLast', cap: 'i2v' },
  { id: 'omni', labelKey: 'omniRef', cap: 'omni' },
] as const;
export function VideoGenerationOptionControls({ value, models, aspects = VIDEO_GENERATION_ASPECTS, lengths, disabled, showMode, showModel = true, onChange }: {
  value: ArtifactVideoOptions;
  models: readonly { id: string; label: string; provider?: string; caps: string[] }[];
  aspects?: readonly string[]; lengths?: readonly number[]; disabled?: boolean; showMode?: boolean;
  showModel?: boolean;
  onChange: (patch: Partial<ArtifactVideoOptions>) => void;
}) {
  const uiHost = useCanvasUiHost();
  const renderMenu = requireCanvasMenuRenderer(uiHost);
  const copy = cr();
  const [open, setOpen] = React.useState('');
  const rawMode = value.mode || 't2v';
  const mode = rawMode === 'i2v' ? 'firstlast' : rawMode;
  const requiredCap = mode === 'firstlast' ? 'i2v' : mode;
  const model = value.model || models.find(item => item.caps.includes(requiredCap))?.id || '';
  const choices = videoGenerationLengths(model, lengths);
  const menu = (id: string, label: string, selected: string, items: { value: string; label: string; disabled?: boolean }[], change: (value: string) => void, blocked = false) => renderMenu({
    open: open === id, onOpenChange: next => setOpen(next ? id : ''), ariaLabel: label, label, side: 'top', selectedValue: selected, onSelectedValueChange: change,
    trigger: <Button variant="ghost" className="minimax-image-chip" disabled={disabled || blocked}>{items.find(item => item.value === selected)?.label || copy.modelUnavailable(selected)}</Button>,
    items: items.map(item => ({ id: item.value, value: item.value, content: item.label, disabled: item.disabled })),
  });
  return <div className="minimax-image-toolbar-left video-node-toolbar-left">
    {showMode && menu('mode', vn().ui.genMode, mode, VIDEO_GENERATION_MODES.map(item => ({ value: item.id, label: vn().labels[item.labelKey], disabled: !models.some(m => m.caps.includes(item.cap)) })), nextMode => {
      const cap = nextMode === 'firstlast' ? 'i2v' : nextMode;
      const next = models.find(item => item.id === model && item.caps.includes(cap)) ?? models.find(item => item.caps.includes(cap));
      onChange({ mode: nextMode as ArtifactVideoOptions['mode'], ...(next ? { model: next.id } : {}) });
    })}
    {showModel && renderMenu({
      open: open === 'model',
      onOpenChange: next => setOpen(next ? 'model' : ''),
      ariaLabel: vn().labels.videoModel,
      label: vn().labels.videoModel,
      side: 'top',
      selectedValue: model,
      onSelectedValueChange: nextModel => onChange({ model: nextModel }),
      trigger: (() => {
        const active = models.find(item => item.id === model);
        const label = active ? formatCleanModelLabel(active.label) : copy.modelUnavailable(model);
        return (
          <Button variant="ghost" className="minimax-image-chip is-model" disabled={disabled} title={active?.label ?? label}>
            {uiHost?.renderModelIcon?.({
              modelId: active?.id ?? model,
              provider: active?.provider,
              label: active?.label ?? model,
              kind: 'video',
              className: 'minimax-image-model-icon',
            })}
            <span className="loom-model-chip-label">{label}</span>
          </Button>
        );
      })(),
      items: models.map(item => ({
        id: item.id,
        value: item.id,
        disabled: !item.caps.includes(requiredCap),
        content: <>
          {uiHost?.renderModelIcon?.({
            modelId: item.id,
            provider: item.provider,
            label: item.label,
            kind: 'video',
            className: 'minimax-image-model-icon',
          })}
          <span className="loom-model-menu-name">{formatCleanModelLabel(item.label)}</span>
        </>,
      })),
    })}
    <VideoCameraMoveControl value={value.cameraMove} disabled={disabled} onChange={cameraMove => onChange({ cameraMove })}/>
    <span className="minimax-image-divider" aria-hidden="true"/>
    {menu('ratio', vn().ui.aspect, value.ratio || '16:9', [...new Set([value.ratio || '16:9', ...aspects])].map(value => ({ value, label: value })), ratio => onChange({ ratio }), mode !== 't2v')}
    {menu('resolution', vn().ui.resolution, value.resolution || '720p', VIDEO_GENERATION_RESOLUTIONS.map(value => ({ value, label: value })), resolution => onChange({ resolution }))}
    {menu('duration', copy.videoDuration, String(value.duration ?? 5), choices.map(value => ({ value: String(value), label: copy.secondsCount(value) })), duration => onChange({ duration: Number(duration) }))}
  </div>;
}
