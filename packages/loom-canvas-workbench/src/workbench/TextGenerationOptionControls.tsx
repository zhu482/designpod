import React from 'react';
import { type ArtifactTextOptions } from '@designpod/canvas-contracts';
import { CanvasLengthMenu } from './CanvasLengthMenu';
import { cr } from '../locales/canvas-remainder';

export function TextGenerationOptionControls({ value, onChange }: {
  value: ArtifactTextOptions; onChange: (value: ArtifactTextOptions) => void;
}) {
  const [lengthOpen, setLengthOpen] = React.useState(false);
  const copy = cr();
  const textLengths = [
    { value: 'auto' as const, label: copy.textLengthAuto, detail: copy.textLengthAutoCompact, menuLabel: copy.automaticLength },
    { value: 'short' as const, label: copy.textLengthShort, detail: copy.textLengthShortDetail, menuLabel: copy.textLengthShort },
    { value: 'medium' as const, label: copy.textLengthMedium, detail: copy.textLengthMediumDetail, menuLabel: copy.textLengthMedium },
    { value: 'long' as const, label: copy.textLengthLong, detail: copy.textLengthLongDetail, menuLabel: copy.textLengthLong },
  ];
  const selected = textLengths.find(option => option.value === value.length) ?? textLengths[0]!;
  return <div className="basic-output-options">
    <CanvasLengthMenu open={lengthOpen} onOpenChange={setLengthOpen} value={selected.value} triggerLabel={selected.label}
      options={textLengths.map(option => ({ ...option, label: option.menuLabel }))}
      onChange={length => onChange({ ...value, length })} />
  </div>;
}
