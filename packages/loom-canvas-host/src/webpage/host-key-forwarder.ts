export interface HostKeyForwardMessage {
  t: "hostKey";
  key: string;
  meta: boolean;
  shift: boolean;
  code: string;
}

const EDITABLE_CONTAINER_SELECTOR =
  '[role="dialog"], [role="textbox"], [contenteditable="true"], .loom-chat-composer';

/** Checks whether the keyboard event originated inside a text-entry control or dialog. */
export function isEditableHostTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return target.closest(EDITABLE_CONTAINER_SELECTOR) !== null;
}

/**
 * Forwards editor-scoped shortcuts (Delete/Backspace, Undo/Redo, Arrow nudge)
 * from the outer host window into the embedded Windcraft editor iframe when
 * focus rests on the host shell rather than an editable text control.
 */
export function forwardHostEditorKeyDown(opts: {
  event: KeyboardEvent;
  selectedTag?: string | undefined;
  postHostKey: (msg: HostKeyForwardMessage) => void;
}): boolean {
  const { event, selectedTag, postHostKey } = opts;
  if (event.defaultPrevented || event.isComposing) return false;
  if (isEditableHostTarget(event.target)) return false;

  const keyLower = event.key.toLowerCase();
  const hasMeta = event.metaKey || event.ctrlKey;
  const hasNonBodySelection = Boolean(selectedTag && selectedTag.toLowerCase() !== "body");

  if (!hasMeta && !event.altKey && (event.key === "Delete" || event.key === "Backspace")) {
    if (!hasNonBodySelection) return false;
    event.preventDefault();
    event.stopPropagation();
    postHostKey({
      t: "hostKey",
      key: keyLower,
      meta: false,
      shift: event.shiftKey,
      code: event.code,
    });
    return true;
  }

  if (hasMeta && !event.altKey && (keyLower === "z" || keyLower === "y")) {
    event.preventDefault();
    event.stopPropagation();
    postHostKey({
      t: "hostKey",
      key: keyLower,
      meta: true,
      shift: event.shiftKey,
      code: event.code,
    });
    return true;
  }

  if (!hasMeta && !event.altKey && event.key.startsWith("Arrow") && hasNonBodySelection) {
    event.preventDefault();
    event.stopPropagation();
    postHostKey({
      t: "hostKey",
      key: keyLower,
      meta: false,
      shift: event.shiftKey,
      code: event.code,
    });
    return true;
  }

  return false;
}
