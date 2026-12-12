import * as React from 'react';
import { Cpu } from 'lucide-react';
import { IMAGE_GENERATION_COUNTS } from '@designpod/canvas-contracts';
import { Icon } from '../ui/Icon';
import { Button, extractModelLabelChannel, formatCleanModelLabel } from '@designpod/canvas-components';
import { cr } from '../locales/canvas-remainder';

import {
  requireCanvasPopoverRenderer,
  requireCanvasMenuRenderer,
  useCanvasUiHost,
  type CanvasMenuRenderer,
  type CanvasPopoverRenderProps,
  type CanvasPopoverRenderer,
} from '../platform/ui-host';
import { CanvasSelectionItem } from './CanvasSelectionItem';

export interface ImageGenerationModelOption {
  value: string;
  label: string;
  provider?: string;
  transport?: 'cli' | 'api';
  health?: { status: 'healthy' | 'degraded'; reason?: string };
}

export type ImageGenerationPopoverRenderProps = CanvasPopoverRenderProps;
export type ImageGenerationPopoverRenderer = CanvasPopoverRenderer;

function FallbackImageModelIcon() {
  return <Cpu size={14} strokeWidth={1.75} className="minimax-image-model-icon" aria-hidden="true" />;
}

export function ImageGenerationOptionControls({
  model, modelOptions, showModel = true, ratio, ratioOptions, selectedRatios = [ratio],
  resolution, resolutionOptions = [], onModelChange, onRatioChange,
  onResolutionChange, onAnyOpen,
  renderPopover,
  renderMenu,
  testIdPrefix, count, onCountChange, onTemplateClick, templateLabel,
}: {
  count?: number;
  onCountChange?: (count: number) => void;
  onTemplateClick?: () => void;
  templateLabel?: string;
  model: string;
  showModel?: boolean;
  modelOptions: readonly ImageGenerationModelOption[];
  ratio: string;
  ratioOptions: readonly string[];
  selectedRatios?: readonly string[];
  resolution?: string;
  resolutionOptions?: readonly string[];
  onModelChange: (model: string) => void;
  onRatioChange: (ratio: string) => void;
  onResolutionChange?: (resolution: string) => void;
  onAnyOpen?: () => void;
  renderPopover?: ImageGenerationPopoverRenderer;
  renderMenu?: CanvasMenuRenderer;
  testIdPrefix?: string;
}) {
  const [countOpen, setCountOpen] = React.useState(false);
  const [modelOpen, setModelOpen] = React.useState(false);
  const [paramsOpen, setParamsOpen] = React.useState(false);
  const uiHost = useCanvasUiHost();
  const popoverRenderer = requireCanvasPopoverRenderer(uiHost, renderPopover);
  const menuRenderer = requireCanvasMenuRenderer(uiHost, renderMenu);
  const selectedModel = modelOptions.find(option => option.value === model);
  const selectedModelRawLabel = selectedModel?.label ?? cr().modelUnconfigured(model);
  const selectedModelLabel = selectedModel
    ? formatCleanModelLabel(selectedModel.label)
    : selectedModelRawLabel;
  const resolvedTemplateLabel = templateLabel ?? cr().template;

  const cleanLabelCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const option of modelOptions) {
      const clean = formatCleanModelLabel(option.label);
      counts.set(clean, (counts.get(clean) ?? 0) + 1);
    }
    return counts;
  }, [modelOptions]);

  const renderModelIcon = (option: { value: string; label: string; provider?: string }) =>
    uiHost?.renderModelIcon?.({
      modelId: option.value,
      provider: option.provider,
      label: option.label,
      kind: 'image',
      className: 'minimax-image-model-icon',
    }) ?? <FallbackImageModelIcon />;

  const setModelPickerOpen = (next: boolean) => {
    setModelOpen(next);
    if (next) {
      setParamsOpen(false);
      setCountOpen(false);
      onAnyOpen?.();
    }
  };
  const setParamsPickerOpen = (next: boolean) => {
    setParamsOpen(next);
    if (next) {
      setModelOpen(false);
      setCountOpen(false);
      onAnyOpen?.();
    }
  };

  return (
    <div className="minimax-image-generation-options">
      {showModel && <>{menuRenderer({
        open: modelOpen,
        onOpenChange: setModelPickerOpen,
        contentClassName: 'is-model-menu',
        ariaLabel: cr().selectModel,
        selectedValue: model,
        onSelectedValueChange: onModelChange,
        side: 'top',
        align: 'start',
        trigger: <Button variant="ghost" className={`minimax-image-chip is-model${selectedModel?.health?.status === 'degraded' ? ' is-degraded' : ''}`} title={selectedModel?.health?.status === 'degraded' && selectedModel.health.reason ? `${selectedModelRawLabel} · ${selectedModel.health.reason}` : selectedModelRawLabel} aria-expanded={modelOpen} data-testid={testIdPrefix ? `${testIdPrefix}-model` : undefined}>
          {renderModelIcon({ value: model, label: selectedModelRawLabel, provider: selectedModel?.provider })}
          <span className="loom-model-chip-label">{selectedModelLabel}</span>
          {selectedModel?.health?.status === 'degraded' ? <span className="loom-model-health-dot" aria-hidden="true" /> : null}
        </Button>,
        label: cr().model,
        items: modelOptions.map(option => {
          const cleanLabel = formatCleanModelLabel(option.label);
          const channel = (cleanLabelCounts.get(cleanLabel) ?? 0) > 1
            ? extractModelLabelChannel(option.label)
            : undefined;
          const isDegraded = option.health?.status === 'degraded';
          const speedHint = !isDegraded && option.transport
            ? (option.transport === 'cli' ? cr().modelSpeedCli : cr().modelSpeedApi)
            : undefined;
          return {
            id: option.value,
            value: option.value,
            content: <>
              {renderModelIcon(option)}
              <span className="loom-model-menu-name">{cleanLabel}</span>
              {channel ? <span className="loom-model-menu-channel">{channel}</span> : null}
              {isDegraded ? (
                <span className="loom-model-menu-health" title={option.health?.reason}>
                  {cr().modelHealthIssue}
                </span>
              ) : speedHint ? (
                <span className="loom-model-menu-meta">{speedHint}</span>
              ) : null}
            </>,
          };
        }),
      })}
      <span className="minimax-image-divider" aria-hidden="true" /></>}
      {popoverRenderer({
        open: paramsOpen,
        onOpenChange: setParamsPickerOpen,
        contentClassName: 'is-params-menu',
        ariaLabel: cr().imageParams,
        trigger: <Button variant="ghost" className="minimax-image-chip is-params" aria-expanded={paramsOpen} data-testid={testIdPrefix ? `${testIdPrefix}-ratio` : undefined}>
          <span className="minimax-ratio-icon" aria-hidden="true" style={{ aspectRatio: ratio.replace(':', ' / '), width: 'auto' }} />
          <span>{ratio}{resolution ? ` · ${resolution}` : ''}</span>
        </Button>,
        children: <>
          <section><strong>{cr().aspectRatio}</strong><div className="minimax-image-option-grid is-ratio">
            {ratioOptions.map(option => <CanvasSelectionItem key={option} selected={selectedRatios.includes(option)} onClick={() => onRatioChange(option)}>{option}</CanvasSelectionItem>)}
          </div></section>
          {resolution && resolutionOptions.length > 0 && onResolutionChange ? <section><strong>{cr().resolution}</strong><div className="minimax-image-option-grid">
            {resolutionOptions.map(option => <CanvasSelectionItem key={option} selected={resolution === option} onClick={() => onResolutionChange(option)}>{option}</CanvasSelectionItem>)}
          </div></section> : null}</>,
      })}
      {count !== undefined && onCountChange && <>
        <span className="minimax-image-divider" aria-hidden="true"/>
        {menuRenderer({ open: countOpen, onOpenChange: open => { setCountOpen(open); if (open) { setModelOpen(false); setParamsOpen(false); onAnyOpen?.(); } }, ariaLabel: cr().imageCount, label: cr().imageCount, contentClassName: 'is-count-menu', side: 'top', selectedValue: String(count), onSelectedValueChange: value => onCountChange(Number(value)), trigger: <Button variant="ghost" className="minimax-image-chip is-count">× {count}</Button>, items: IMAGE_GENERATION_COUNTS.map(value => ({ id: String(value), value: String(value), content: <span>× {value}</span> })) })}
      </>}
      {onTemplateClick && <><span className="minimax-image-divider" aria-hidden="true"/><Button variant="ghost" className="minimax-image-chip is-template" aria-label={cr().chooseImageTemplate} aria-haspopup="dialog" onClick={() => { setCountOpen(false); setModelOpen(false); setParamsOpen(false); onTemplateClick(); }}><Icon name="layers" size={15}/><span>{resolvedTemplateLabel}</span></Button></>}
    </div>
  );
}
