import * as React from 'react';
import { Cpu } from 'lucide-react';
import { IMAGE_GENERATION_COUNTS } from '@loom/contracts';
import { Icon } from '../ui/Icon';
import { Button } from '@loom/components';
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

export interface ImageGenerationModelOption { value: string; label: string; }

export type ImageGenerationPopoverRenderProps = CanvasPopoverRenderProps;
export type ImageGenerationPopoverRenderer = CanvasPopoverRenderer;

function MiniMaxImageModelIcon() {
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
  const selectedModelLabel = selectedModel?.label ?? cr().modelUnconfigured(model);
  const resolvedTemplateLabel = templateLabel ?? cr().template;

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
        trigger: <Button variant="ghost" className="minimax-image-chip is-model" title={selectedModelLabel} aria-expanded={modelOpen} data-testid={testIdPrefix ? `${testIdPrefix}-model` : undefined}>
          <MiniMaxImageModelIcon /><span>{selectedModelLabel}</span>
        </Button>,
        label: cr().model,
        items: modelOptions.map(option => ({
          id: option.value,
          value: option.value,
          content: <><MiniMaxImageModelIcon /><span>{option.label}</span></>,
        })),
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
