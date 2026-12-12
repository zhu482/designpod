import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "@designpod/canvas-components";
import { X } from "lucide-react";
import React from "react";

export interface PromptDialogRequest {
  title: string;
  description?: string;
  primaryLabel: string;
  primaryValue: string;
  primaryPlaceholder?: string;
  secondaryLabel?: string;
  secondaryValue?: string;
  secondaryPlaceholder?: string;
  confirmText: string;
  cancelText: string;
  onConfirm: (primary: string, secondary: string) => Promise<void> | void;
  onCancel?: () => void;
}

export interface PromptDialogProps {
  request: PromptDialogRequest | null;
  onClose: () => void;
}

export const PromptDialog: React.FC<PromptDialogProps> = ({ request, onClose }) => {
  const [primary, setPrimary] = React.useState("");
  const [secondary, setSecondary] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (!request) return;
    setPrimary(request.primaryValue);
    setSecondary(request.secondaryValue ?? "");
    setSubmitting(false);
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 10);
    return () => window.clearTimeout(id);
  }, [request]);

  if (!request) return null;

  const handleCancel = () => {
    if (submitting) return;
    request.onCancel?.();
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const pVal = primary.trim();
    const sVal = secondary.trim();
    const onConfirm = request.onConfirm;
    onClose();
    await onConfirm(pVal, sVal);
  };

  return (
    <Dialog
      as="form"
      className="loom-doc-prompt-modal"
      closeOnBackdrop={!submitting}
      closeOnEscape={!submitting}
      onClose={handleCancel}
      onSubmit={(e) => void handleSubmit(e)}
      data-testid="loom-doc-prompt-dialog"
    >
      <DialogHeader>
        <div className="loom-doc-dialog-head">
          <DialogTitle>{request.title}</DialogTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            shape="pill"
            disabled={submitting}
            aria-label={request.cancelText}
            onClick={handleCancel}
          >
            <X size={15} />
          </Button>
        </div>
        {request.description ? (
          <DialogDescription>{request.description}</DialogDescription>
        ) : null}
      </DialogHeader>

      <DialogBody>
        <label className="loom-doc-dialog-field">
          <span>{request.primaryLabel}</span>
          <Input
            ref={inputRef}
            type="text"
            value={primary}
            placeholder={request.primaryPlaceholder}
            onChange={(e) => setPrimary(e.target.value)}
            data-testid="loom-doc-prompt-primary"
          />
        </label>

        {request.secondaryLabel !== undefined ? (
          <label className="loom-doc-dialog-field">
            <span>{request.secondaryLabel}</span>
            <Input
              type="text"
              value={secondary}
              placeholder={request.secondaryPlaceholder}
              onChange={(e) => setSecondary(e.target.value)}
              data-testid="loom-doc-prompt-secondary"
            />
          </label>
        ) : null}
      </DialogBody>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          shape="pill"
          disabled={submitting}
          onClick={handleCancel}
        >
          {request.cancelText}
        </Button>
        <Button
          type="submit"
          variant="primary"
          shape="pill"
          disabled={submitting}
          data-testid="loom-doc-prompt-confirm"
        >
          {request.confirmText}
        </Button>
      </DialogFooter>
    </Dialog>
  );
};
