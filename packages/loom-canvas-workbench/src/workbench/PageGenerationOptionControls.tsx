import React from 'react';
import { Palette } from 'lucide-react';
import { Button } from '@designpod/canvas-components';
import { CanvasLengthMenu } from './CanvasLengthMenu';
import { cr } from '../locales/canvas-remainder';
import type { CanvasBasicNode } from './BasicCanvasNode';
import { CanvasDesignSystemResourcePicker, type CanvasDesignSystemReference } from './ImageReferenceResourcePicker';

function DesignSystemIcon() {
  return <Palette size={15} strokeWidth={1.75} aria-hidden="true" />;
}

/** The same length and design-system controls on canvas and workflows. */
export function PageGenerationOptionControls({ isPresentation, presentationOptions, webpageOptions, onPresentationOptionsChange, onWebpageOptionsChange }: {
  isPresentation: boolean;
  presentationOptions: NonNullable<CanvasBasicNode['presentationOptions']>;
  webpageOptions: NonNullable<CanvasBasicNode['webpageOptions']>;
  onPresentationOptionsChange: (value: NonNullable<CanvasBasicNode['presentationOptions']>) => void;
  onWebpageOptionsChange: (value: NonNullable<CanvasBasicNode['webpageOptions']>) => void;
}) {
  const [lengthOpen, setLengthOpen] = React.useState(false);
  const [designSystemPickerOpen, setDesignSystemPickerOpen] = React.useState(false);
  const copy = cr();
  const presentationLengths = [
    { value: 'concise' as const, label: copy.lengthBrief, detail: copy.lengthBriefCompact },
    { value: 'standard' as const, label: copy.lengthMedium, detail: copy.lengthMediumCompact },
    { value: 'detailed' as const, label: copy.lengthDetailed, detail: copy.lengthDetailedCompact },
  ];
  const selectedLength = presentationLengths.find(option => option.value === presentationOptions.length) ?? presentationLengths[1]!;
  const activeDesignSystemId = isPresentation ? presentationOptions.designSystemId : webpageOptions.designSystemId;
  const selectedDesignSystemTitle = (isPresentation ? presentationOptions.designSystemTitle : webpageOptions.designSystemTitle) || copy.designSystem;
  return <>
            {isPresentation ? <div className="basic-output-options">
              <CanvasLengthMenu open={lengthOpen} onOpenChange={setLengthOpen} value={selectedLength.value} triggerLabel={selectedLength.label}
                options={presentationLengths} onChange={length => onPresentationOptionsChange({ ...presentationOptions, length })} />
              <i className="minimax-image-divider" />
              <Button variant="ghost" className="minimax-image-chip basic-output-option-chip" aria-haspopup="dialog" aria-expanded={designSystemPickerOpen} onClick={() => { setLengthOpen(false); setDesignSystemPickerOpen(true); }}>
                <DesignSystemIcon /><span>{selectedDesignSystemTitle}</span>
              </Button>
            </div> : <div className="basic-output-options">
              <Button variant="ghost" className="minimax-image-chip basic-output-option-chip" aria-haspopup="dialog" aria-expanded={designSystemPickerOpen} onClick={() => { setDesignSystemPickerOpen(true); }}>
                <DesignSystemIcon /><span>{selectedDesignSystemTitle}</span>
              </Button>
            </div>}
        <CanvasDesignSystemResourcePicker
          open={designSystemPickerOpen}
          selectedId={activeDesignSystemId}
          onClose={() => setDesignSystemPickerOpen(false)}
          onSelect={(system: CanvasDesignSystemReference | null) => {
            if (isPresentation) {
              if (system) {
                onPresentationOptionsChange({
                  ...presentationOptions,
                  designSystemId: system.id,
                  designSystemTitle: system.title,
                });
                return;
              }
              const {
                designSystemId: _designSystemId,
                designSystemTitle: _designSystemTitle,
                ...rest
              } = presentationOptions;
              onPresentationOptionsChange(rest);
              return;
            }
            if (system) {
              onWebpageOptionsChange({
                ...webpageOptions,
                designSystemId: system.id,
                designSystemTitle: system.title,
              });
              return;
            }
            const {
              designSystemId: _designSystemId,
              designSystemTitle: _designSystemTitle,
              ...rest
            } = webpageOptions;
            onWebpageOptionsChange(rest);
          }}
        />
  </>;
}
