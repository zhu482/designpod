import { useCanvasUiHost } from '../platform/ui-host';
import { ian } from '../locales/image-asset-node';
import { CanvasFailedState } from './CanvasFailedState';

/** Keep the useful previous image visible while rendering the unified Ethereal Mist failure state. */
export function ImageGenerationError({
  error,
  onRetry,
  placement,
}: {
  error: string;
  onRetry: () => void;
  placement?: 'card';
}) {
  const host = useCanvasUiHost();
  const copy = ian();
  return (
    <CanvasFailedState
      kind="image"
      compact={placement === 'card'}
      title={copy.generateFailedTitle}
      error={error}
      onRetry={onRetry}
      retryLabel={copy.retry}
      secondaryAction={
        host?.openExecutionSettings
          ? { label: copy.openSettings, onClick: host.openExecutionSettings }
          : undefined
      }
    />
  );
}
