import { EditorContent, type JSONContent, useEditor } from "@tiptap/react";
import { ChevronDown, ChevronUp, Eye, EyeOff } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { isZhLocale } from "../locale-utils";
import { type AiDiffHunk, computeDocumentDiffHunks } from "./ai-diff";
import { BlockGutterHandle } from "./components/BlockGutterHandle";
import { BubbleToolbar } from "./components/BubbleToolbar";
import { DocTooltip, DocTooltipProvider } from "./components/DocTooltip";
import { DocumentFindBar } from "./components/DocumentFindBar";
import { DocumentOutline } from "./components/DocumentOutline";
import { PromptDialog, type PromptDialogRequest } from "./components/PromptDialog";
import { SlashMenu } from "./components/SlashMenu";
import {
  LoomDocumentEditorContext,
  type LoomDocumentImagePreview,
  type LoomDocumentSelectionExcerpt,
  type LoomWorkspaceDocSummary,
} from "./editor-context";
import { createDocumentExtensions } from "./extensions/createDocumentExtensions";
import { AI_DIFF_META } from "./extensions/LoomAiDiff";
import { markdownToTiptapJson, tiptapJsonToMarkdown } from "./markdown-codec";

export interface LoomDocumentStats {
  words: number;
  chars: number;
  readingMinutes: number;
  headings: number;
}

export interface LoomDocumentEditorProps {
  filePath: string;
  fileName: string;
  initialMarkdown: string;
  locale?: string | undefined;
  readOnly?: boolean | undefined;
  outlineOpen?: boolean | undefined;
  onToggleOutline?: (() => void) | undefined;
  onStatsChange?: ((stats: LoomDocumentStats) => void) | undefined;
  onSaveMarkdown: (markdown: string) => Promise<void> | void;
  onSaveStateChange?: ((state: "idle" | "saving" | "saved" | "error") => void) | undefined;
  resolveAssetUrl?: ((relPath: string) => string) | undefined;
  onWriteBase64File?: ((relPath: string, base64: string) => Promise<void>) | undefined;
  listWorkspaceDocs?: (() => Promise<LoomWorkspaceDocSummary[]>) | undefined;
  onCreateLinkedDoc?:
    | ((input: { title: string; markdown: string }) => Promise<LoomWorkspaceDocSummary | null>)
    | undefined;
  onOpenLinkedDoc?: ((filePath: string) => Promise<void> | void) | undefined;
  onStageText?: ((text: string) => void) | undefined;
  onAttachSelection?: ((selection: LoomDocumentSelectionExcerpt) => void) | undefined;
  onPreviewImage?: ((image: LoomDocumentImagePreview) => void) | undefined;
  diffBarContainer?: HTMLElement | null | undefined;
}

export interface LoomDocumentEditorHandle {
  getMarkdown: () => string;
  getHtml: () => string;
  getScrollTop: () => number;
  setScrollTop: (top: number) => void;
  updateExternalMarkdown: (markdown: string, options?: { silent?: boolean }) => void;
  flushSave: () => Promise<void>;
}

/** Heuristic detector for plain clipboard text that should be parsed as rich Markdown blocks. */
export function looksLikeMarkdown(raw: string): boolean {
  const text = raw.replace(/\r\n?/g, "\n").trim();
  if (!text || text.length < 3) return false;
  if (/^#{1,4}\s+\S/m.test(text)) return true;
  if (/^```[\w-]*\n[\s\S]+```/m.test(text) || /^```/m.test(text)) return true;
  if (/^[-*+]\s+\[[ xX]\]\s+\S/m.test(text)) return true;
  if (/^>\s+\S/m.test(text)) return true;
  if (/^\|.+\|\s*\n\|[\s:|-]+\|/m.test(text)) return true;
  const listLines = text.match(/^(?:[-*+]|\d+\.)\s+\S/gm);
  if (listLines && listLines.length >= 2) return true;
  if (/(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/.test(text)) return true;
  return false;
}

function htmlHasRichStructure(html: string): boolean {
  return /<(?:h[1-6]|ul|ol|li|table|blockquote|pre|code|strong|b|em|i|u|a\s)/i.test(html);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
    reader.readAsDataURL(blob);
  });
}

function inferImageExtension(mimeOrName: string): string {
  const lower = mimeOrName.toLowerCase();
  if (lower.includes("jpeg") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "jpg";
  if (lower.includes("webp") || lower.endsWith(".webp")) return "webp";
  if (lower.includes("gif") || lower.endsWith(".gif")) return "gif";
  if (lower.includes("svg") || lower.endsWith(".svg")) return "svg";
  return "png";
}

function sanitizeImageFileName(rawName: string): string {
  const stem = rawName
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return stem || "image";
}

function computeDocumentStats(bodyText: string, headings: number): LoomDocumentStats {
  const full = bodyText.trim();
  if (!full) {
    return { words: 0, chars: 0, readingMinutes: 0, headings };
  }
  const cjkMatches = full.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = full.replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, " ").trim();
  const latinWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;
  const words = cjkCount + latinWords;
  const chars = full.replace(/\s+/g, "").length;
  const readingMinutes = words > 0 ? Math.max(1, Math.ceil(words / 320)) : 0;
  return { words, chars, readingMinutes, headings };
}

function buildInlineTitleDoc(markdown: string, fileName: string, locale?: string) {
  const parsed = markdownToTiptapJson(markdown, {
    extractTitle: false,
    fallbackTitle: fileName,
    locale,
  });
  const baseName = (fileName.split(/[\\/]/).pop() ?? fileName).replace(/\.[^.]+$/, "").trim();
  const content = Array.isArray(parsed.doc.content) ? [...parsed.doc.content] : [];
  const first = content[0];
  const hasLeadingH1 = first?.type === "heading" && Number(first.attrs?.level ?? 1) === 1;
  if (!hasLeadingH1) {
    const titleNode = {
      type: "heading",
      attrs: { level: 1 },
      ...(baseName ? { content: [{ type: "text", text: baseName }] } : {}),
    };
    const bodyContent = !markdown.trim() ? [{ type: "paragraph" }] : content;
    return {
      type: "doc",
      content: [titleNode, ...bodyContent],
    };
  }
  return parsed.doc;
}

export const LoomDocumentEditor = React.forwardRef<LoomDocumentEditorHandle, LoomDocumentEditorProps>(
  function LoomDocumentEditor(props, ref) {
    const isZh = isZhLocale(props.locale);
    const readOnly = props.readOnly === true;

    const initialDoc = React.useMemo(
      () => buildInlineTitleDoc(props.initialMarkdown, props.fileName, props.locale),
      // Only compute on mount / file change; updates come through updateExternalMarkdown
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [props.filePath],
    );

    const lastSavedMarkdownRef = React.useRef<string>(props.initialMarkdown);
    const dirtyRef = React.useRef(false);
    const applyingExternalRef = React.useRef(false);
    const saveTimerRef = React.useRef<number | null>(null);
    const savingPromiseRef = React.useRef<Promise<void> | null>(null);

    const onSaveMarkdownRef = React.useRef(props.onSaveMarkdown);
    onSaveMarkdownRef.current = props.onSaveMarkdown;
    const onSaveStateChangeRef = React.useRef(props.onSaveStateChange);
    onSaveStateChangeRef.current = props.onSaveStateChange;
    const onWriteBase64FileRef = React.useRef(props.onWriteBase64File);
    onWriteBase64FileRef.current = props.onWriteBase64File;
    const onStatsChangeRef = React.useRef(props.onStatsChange);
    onStatsChangeRef.current = props.onStatsChange;
    const statsTimerRef = React.useRef<number | null>(null);

    const scrollRef = React.useRef<HTMLDivElement | null>(null);
    const [scrollEl, setScrollEl] = React.useState<HTMLDivElement | null>(null);
    const assignScrollRef = React.useCallback((el: HTMLDivElement | null) => {
      scrollRef.current = el;
      setScrollEl(el);
    }, []);
    const fileInputRef = React.useRef<HTMLInputElement | null>(null);
    const attachmentInputRef = React.useRef<HTMLInputElement | null>(null);
    const pendingImgPosRef = React.useRef<number | undefined>(undefined);
    const pendingAttachmentPosRef = React.useRef<number | undefined>(undefined);
    const activeFilePathRef = React.useRef(props.filePath);
    const pointerDownRef = React.useRef<{ x: number; y: number } | null>(null);
    const [promptRequest, setPromptRequest] = React.useState<PromptDialogRequest | null>(null);
    const [findOpen, setFindOpen] = React.useState(false);
    const [aiDiffSession, setAiDiffSession] = React.useState<{
      prevMarkdown: string;
      prevDocJson: JSONContent;
      hunks: AiDiffHunk[];
      activeIndex: number;
      visible: boolean;
    } | null>(null);
    const aiDiffSessionRef = React.useRef(aiDiffSession);
    aiDiffSessionRef.current = aiDiffSession;
    const acceptHunkRef = React.useRef<(id: string) => void>(() => {});
    const rejectHunkRef = React.useRef<(id: string) => void>(() => {});
    const selectHunkRef = React.useRef<(id: string) => void>(() => {});

    const [slashTrigger, setSlashTrigger] = React.useState<{
      kind: "slash" | "mention";
      from: number;
      to: number;
      query: string;
      coords: { top: number; left: number };
      triggerChar?: string | undefined;
    } | null>(null);

    const extensions = React.useMemo(
      () => createDocumentExtensions({ mode: "full", isZh }),
      [isZh],
    );

    const persistImageFile = React.useCallback(async (file: File): Promise<string | null> => {
      const writeBase64 = onWriteBase64FileRef.current;
      if (!writeBase64) return null;
      const base64 = await blobToBase64(file);
      const ext = inferImageExtension(file.type || file.name);
      const safeName = sanitizeImageFileName(file.name);
      const relPath = `assets/${safeName}-${Date.now()}.${ext}`;
      await writeBase64(relPath, base64);
      return `./${relPath}`;
    }, []);

    const persistAttachmentFile = React.useCallback(async (file: File): Promise<string | null> => {
      const writeBase64 = onWriteBase64FileRef.current;
      if (!writeBase64) return null;
      const base64 = await blobToBase64(file);
      const extMatch = /\.([a-zA-Z0-9]{1,10})$/.exec(file.name);
      const ext = extMatch?.[1]?.toLowerCase() ?? "bin";
      const safeName = sanitizeImageFileName(file.name);
      const relPath = `assets/${safeName}-${Date.now()}.${ext}`;
      await writeBase64(relPath, base64);
      return `./${relPath}`;
    }, []);

    const detectTrigger = React.useCallback((ed: NonNullable<ReturnType<typeof useEditor>>) => {
      if (readOnly || !ed.isEditable) {
        setSlashTrigger(null);
        return;
      }
      const { selection } = ed.state;
      if (!selection.empty) {
        setSlashTrigger(null);
        return;
      }
      const { $from } = selection;
      if ($from.parent.type.name === "codeBlock") {
        setSlashTrigger(null);
        return;
      }
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\ufffc", "\ufffc");
      const slashMatch = /(?:^|\s)([/／、]([^\s/／、]*))$/.exec(textBefore);
      if (slashMatch) {
        const triggerText = slashMatch[1]!;
        const triggerChar = triggerText[0] ?? "/";
        const query = slashMatch[2] ?? "";
        const to = $from.pos;
        const from = to - triggerText.length;
        try {
          const coords = ed.view.coordsAtPos(to);
          setSlashTrigger({
            kind: "slash",
            from,
            to,
            query,
            coords: { top: coords.bottom, left: coords.left },
            triggerChar,
          });
          return;
        } catch {
          // ignore
        }
      }

      const bracketMatch = /(\[\[([^\s[\]]*))$/.exec(textBefore);
      const mentionMatch = bracketMatch ?? /(?:^|\s)(@([^\s@]*))$/.exec(textBefore);
      if (mentionMatch && (props.listWorkspaceDocs || props.onCreateLinkedDoc)) {
        const triggerText = mentionMatch[1]!;
        const query = mentionMatch[2] ?? "";
        const to = $from.pos;
        const from = to - triggerText.length;
        try {
          const coords = ed.view.coordsAtPos(to);
          setSlashTrigger({ kind: "mention", from, to, query, coords: { top: coords.bottom, left: coords.left } });
          return;
        } catch {
          // ignore
        }
      }

      setSlashTrigger(null);
    }, [props.listWorkspaceDocs, props.onCreateLinkedDoc, readOnly]);

    const editor = useEditor({
      extensions,
      content: initialDoc,
      editable: !readOnly,
      immediatelyRender: true,
      editorProps: {
        attributes: {
          class: "loom-doc-prosemirror",
          "data-testid": "loom-doc-prosemirror",
        },
        handlePaste: (_view, event) => {
          if (readOnly) return false;
          const allFiles = Array.from(event.clipboardData?.files ?? []);
          if (allFiles.length > 0) {
            const imageFiles = allFiles.filter((f) => f.type.startsWith("image/"));
            const otherFiles = allFiles.filter((f) => !f.type.startsWith("image/"));
            if (imageFiles.length > 0 || (otherFiles.length > 0 && onWriteBase64FileRef.current)) {
              event.preventDefault();
              void (async () => {
                for (const file of imageFiles) {
                  const rel = await persistImageFile(file);
                  if (rel && editor && !editor.isDestroyed) {
                    editor
                      .chain()
                      .focus()
                      .insertContent({ type: "loomImage", attrs: { src: rel, alt: file.name } })
                      .run();
                  }
                }
                for (const file of otherFiles) {
                  const rel = await persistAttachmentFile(file);
                  if (rel && editor && !editor.isDestroyed) {
                    editor
                      .chain()
                      .focus()
                      .insertContent({ type: "loomAttachment", attrs: { src: rel, name: file.name } })
                      .run();
                  }
                }
              })();
              return true;
            }
          }

          if (editor?.state.selection.$from.parent.type.name === "codeBlock") {
            return false;
          }

          const plain = event.clipboardData?.getData("text/plain") ?? "";
          const html = event.clipboardData?.getData("text/html") ?? "";

          if (editor && !editor.state.selection.empty && /^https?:\/\/\S+$/i.test(plain.trim())) {
            event.preventDefault();
            editor.chain().focus().extendMarkRange("link").setLink({ href: plain.trim() }).run();
            return true;
          }

          if (plain && (!html || !htmlHasRichStructure(html)) && looksLikeMarkdown(plain)) {
            const parsed = markdownToTiptapJson(plain, {
              extractTitle: false,
              locale: props.locale,
            });
            const blocks = Array.isArray(parsed.doc.content) ? parsed.doc.content : [];
            if (blocks.length > 0 && editor && !editor.isDestroyed) {
              event.preventDefault();
              editor.chain().focus().insertContent(blocks).run();
              return true;
            }
          }

          return false;
        },
        handleDrop: (view, event) => {
          if (readOnly) return false;
          const allFiles = Array.from(event.dataTransfer?.files ?? []);
          if (allFiles.length === 0) return false;
          const imageFiles = allFiles.filter((f) => f.type.startsWith("image/"));
          const otherFiles = allFiles.filter((f) => !f.type.startsWith("image/"));
          if (imageFiles.length === 0 && (!otherFiles.length || !onWriteBase64FileRef.current)) {
            return false;
          }
          event.preventDefault();
          const dropCoords = view.posAtCoords({ left: event.clientX, top: event.clientY });
          void (async () => {
            for (const file of imageFiles) {
              const rel = await persistImageFile(file);
              if (rel && editor && !editor.isDestroyed) {
                const chain = dropCoords ? editor.chain().focus(dropCoords.pos) : editor.chain().focus();
                chain
                  .insertContent({ type: "loomImage", attrs: { src: rel, alt: file.name } })
                  .run();
              }
            }
            for (const file of otherFiles) {
              const rel = await persistAttachmentFile(file);
              if (rel && editor && !editor.isDestroyed) {
                const chain = dropCoords ? editor.chain().focus(dropCoords.pos) : editor.chain().focus();
                chain
                  .insertContent({ type: "loomAttachment", attrs: { src: rel, name: file.name } })
                  .run();
              }
            }
          })();
          return true;
        },
      },
      onUpdate: ({ editor: ed }) => {
        if (applyingExternalRef.current || readOnly) return;
        if (aiDiffSessionRef.current) setAiDiffSession(null);
        dirtyRef.current = true;
        detectTrigger(ed);
        scheduleDebouncedSave();
        scheduleStatsUpdate(ed);
      },
      onSelectionUpdate: ({ editor: ed }) => {
        if (applyingExternalRef.current) return;
        detectTrigger(ed);
      },
    });

    const getMarkdown = React.useCallback((): string => {
      if (!editor) return lastSavedMarkdownRef.current;
      return tiptapJsonToMarkdown(editor.getJSON());
    }, [editor]);

    const performSave = React.useCallback(async () => {
      if (readOnly) return;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (!dirtyRef.current) return;
      const nextMarkdown = getMarkdown();
      if (nextMarkdown === lastSavedMarkdownRef.current) {
        dirtyRef.current = false;
        return;
      }

      dirtyRef.current = false;
      onSaveStateChangeRef.current?.("saving");
      let task!: Promise<void>;
      task = (async () => {
        try {
          await onSaveMarkdownRef.current(nextMarkdown);
          lastSavedMarkdownRef.current = nextMarkdown;
          onSaveStateChangeRef.current?.("saved");
        } catch (err) {
          dirtyRef.current = true;
          onSaveStateChangeRef.current?.("error");
          throw err;
        } finally {
          if (savingPromiseRef.current === task) {
            savingPromiseRef.current = null;
          }
        }
      })();
      savingPromiseRef.current = task;
      await task;
    }, [getMarkdown, readOnly]);

    const scheduleStatsUpdate = React.useCallback(
      (ed: NonNullable<ReturnType<typeof useEditor>> | null) => {
        if (!ed || ed.isDestroyed || !onStatsChangeRef.current) return;
        if (statsTimerRef.current !== null) {
          window.clearTimeout(statsTimerRef.current);
        }
        statsTimerRef.current = window.setTimeout(() => {
          statsTimerRef.current = null;
          if (ed.isDestroyed || !onStatsChangeRef.current) return;
          let headings = 0;
          ed.state.doc.descendants((n, pos) => {
            if (n.type.name === "heading" && n.textContent.trim()) {
              if (!(pos === 0 && Number(n.attrs?.level ?? 1) === 1)) {
                headings += 1;
              }
              return false;
            }
            return true;
          });
          onStatsChangeRef.current(
            computeDocumentStats(ed.state.doc.textBetween(0, ed.state.doc.content.size, " "), headings),
          );
        }, 240);
      },
      [],
    );

    const scheduleDebouncedSave = React.useCallback(() => {
      if (readOnly) return;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void performSave().catch(() => {});
      }, 320);
    }, [performSave, readOnly]);

    React.useEffect(() => {
      if (!editor) return;
      editor.setEditable(!readOnly);
      scheduleStatsUpdate(editor);
    }, [editor, readOnly, scheduleStatsUpdate]);

    // If filePath changes on an already-mounted instance, reload content cleanly
    React.useEffect(() => {
      if (activeFilePathRef.current === props.filePath) return;
      activeFilePathRef.current = props.filePath;
      if (!editor || editor.isDestroyed) return;
      const nextDoc = buildInlineTitleDoc(props.initialMarkdown, props.fileName, props.locale);
      applyingExternalRef.current = true;
      try {
        editor.commands.setContent(nextDoc, { emitUpdate: false });
        lastSavedMarkdownRef.current = props.initialMarkdown;
        dirtyRef.current = false;
      } finally {
        applyingExternalRef.current = false;
      }
    }, [editor, props.fileName, props.filePath, props.initialMarkdown, props.locale]);

    // Save on Cmd+S / Ctrl+S, Cmd+F / Ctrl+F inside editor, and flush on unmount
    React.useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
        const rootNode = scrollRef.current?.closest(".loom-doc-editor-root");
        const inEditor =
          rootNode &&
          (rootNode.contains(document.activeElement) || document.activeElement === rootNode);
        if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "s") {
          if (inEditor) {
            e.preventDefault();
            void performSave().catch(() => {});
          }
        } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "f") {
          if (inEditor) {
            e.preventDefault();
            e.stopPropagation();
            setFindOpen(true);
          }
        }
      };
      const handleOpenFindEvent = () => {
        const rootNode = scrollRef.current?.closest(".loom-doc-editor-root") as HTMLElement | null;
        if (rootNode && !rootNode.closest("[hidden]")) {
          setFindOpen(true);
        }
      };
      window.addEventListener("keydown", handleKeyDown, true);
      window.addEventListener("loom:doc-find-open", handleOpenFindEvent);
      return () => {
        window.removeEventListener("keydown", handleKeyDown, true);
        window.removeEventListener("loom:doc-find-open", handleOpenFindEvent);
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        if (statsTimerRef.current !== null) {
          window.clearTimeout(statsTimerRef.current);
          statsTimerRef.current = null;
        }
        if (dirtyRef.current && !readOnly) {
          const md = getMarkdown();
          if (md !== lastSavedMarkdownRef.current) {
            lastSavedMarkdownRef.current = md;
            void Promise.resolve(onSaveMarkdownRef.current(md)).catch(() => {});
          }
        }
      };
    }, [getMarkdown, performSave, readOnly]);

    const syncAiDiffToPlugin = React.useCallback(
      (
        ed: NonNullable<ReturnType<typeof useEditor>>,
        hunks: AiDiffHunk[],
        activeHunkId: string | null,
        visible: boolean,
      ) => {
        if (ed.isDestroyed) return;
        const tr = ed.state.tr.setMeta(AI_DIFF_META, {
          hunks,
          activeHunkId,
          visible,
          isZh,
          onAcceptHunk: (id: string) => acceptHunkRef.current(id),
          onRejectHunk: (id: string) => rejectHunkRef.current(id),
          onSelectHunk: (id: string) => selectHunkRef.current(id),
        });
        ed.view.dispatch(tr);
      },
      [isZh],
    );

    const scrollToDiffHunk = React.useCallback((hunkId: string) => {
      const scroller = scrollRef.current;
      if (!scroller) return;
      const el = scroller.querySelector<HTMLElement>(`[data-diff-hunk="${hunkId}"]`);
      if (!el) return;
      const sRect = scroller.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      if (eRect.top < sRect.top + 56 || eRect.bottom > sRect.bottom - 56) {
        el.scrollIntoView?.({ block: "center", behavior: "smooth" });
      }
    }, []);

    // Update content cleanly when external markdown arrives (render inline Track-Changes diff)
    const updateExternalMarkdown = React.useCallback(
      (markdown: string, options?: { silent?: boolean }) => {
        if (!editor || editor.isDestroyed) return;
        const currentMd = tiptapJsonToMarkdown(editor.getJSON());
        if (markdown.trim() === currentMd.trim()) {
          lastSavedMarkdownRef.current = markdown;
          dirtyRef.current = false;
          return;
        }
        const prevScrollTop = scrollRef.current?.scrollTop ?? 0;
        const existingSession = aiDiffSessionRef.current;
        const baseMarkdown = existingSession ? existingSession.prevMarkdown : currentMd;
        const baseDocJson = existingSession ? existingSession.prevDocJson : editor.getJSON();

        const nextDoc = buildInlineTitleDoc(markdown, props.fileName, props.locale);
        applyingExternalRef.current = true;
        try {
          editor.commands.setContent(nextDoc, { emitUpdate: false });
          lastSavedMarkdownRef.current = markdown;
          dirtyRef.current = false;
        } finally {
          applyingExternalRef.current = false;
        }

        if (options?.silent || readOnly || baseMarkdown.trim().length === 0) {
          setAiDiffSession(null);
          syncAiDiffToPlugin(editor, [], null, true);
          if (scrollRef.current) scrollRef.current.scrollTop = prevScrollTop;
          return;
        }

        const nextDocJson = editor.getJSON();
        const hunks = computeDocumentDiffHunks(baseDocJson, nextDocJson);
        if (hunks.length === 0) {
          setAiDiffSession(null);
          syncAiDiffToPlugin(editor, [], null, true);
          if (scrollRef.current) scrollRef.current.scrollTop = prevScrollTop;
          return;
        }

        const activeHunkId = hunks[0]!.id;
        setAiDiffSession({
          prevMarkdown: baseMarkdown,
          prevDocJson: baseDocJson,
          hunks,
          activeIndex: 0,
          visible: true,
        });
        syncAiDiffToPlugin(editor, hunks, activeHunkId, true);

        requestAnimationFrame(() => {
          if (editor.isDestroyed) return;
          const scroller = scrollRef.current;
          if (scroller) scroller.scrollTop = prevScrollTop;
          scrollToDiffHunk(activeHunkId);
        });
      },
      [editor, props.fileName, props.locale, readOnly, scrollToDiffHunk, syncAiDiffToPlugin],
    );

    const handleAcceptAllDiff = React.useCallback(() => {
      setAiDiffSession(null);
      if (editor && !editor.isDestroyed) {
        syncAiDiffToPlugin(editor, [], null, true);
      }
    }, [editor, syncAiDiffToPlugin]);

    const handleRejectAllDiff = React.useCallback(() => {
      const session = aiDiffSessionRef.current;
      if (!editor || editor.isDestroyed || !session || readOnly) return;
      const restoreDoc = buildInlineTitleDoc(session.prevMarkdown, props.fileName, props.locale);
      setAiDiffSession(null);
      applyingExternalRef.current = true;
      try {
        editor.commands.setContent(restoreDoc, { emitUpdate: false });
        syncAiDiffToPlugin(editor, [], null, true);
      } finally {
        applyingExternalRef.current = false;
      }
      dirtyRef.current = true;
      void performSave().catch(() => {});
    }, [editor, performSave, props.fileName, props.locale, readOnly, syncAiDiffToPlugin]);

    const handleAcceptHunk = React.useCallback(
      (hunkId: string) => {
        const session = aiDiffSessionRef.current;
        if (!editor || editor.isDestroyed || !session) return;
        const remaining = session.hunks.filter((h) => h.id !== hunkId);
        if (remaining.length === 0) {
          setAiDiffSession(null);
          syncAiDiffToPlugin(editor, [], null, true);
          return;
        }
        const nextIdx = Math.min(session.activeIndex, remaining.length - 1);
        const activeId = remaining[nextIdx]!.id;
        setAiDiffSession({ ...session, hunks: remaining, activeIndex: nextIdx });
        syncAiDiffToPlugin(editor, remaining, activeId, session.visible);
      },
      [editor, syncAiDiffToPlugin],
    );

    const handleRejectHunk = React.useCallback(
      (hunkId: string) => {
        const session = aiDiffSessionRef.current;
        if (!editor || editor.isDestroyed || !session || readOnly) return;
        const targetIdx = session.hunks.findIndex((h) => h.id === hunkId);
        if (targetIdx < 0) return;
        const target = session.hunks[targetIdx]!;

        const curJson = editor.getJSON() as JSONContent;
        const blocks: JSONContent[] = Array.isArray(curJson.content) ? [...curJson.content] : [];
        let pivot = 0;
        let delta = 0;

        if (target.kind === "added" && target.nextBlockIndex !== null) {
          if (target.nextBlockIndex >= 0 && target.nextBlockIndex < blocks.length) {
            blocks.splice(target.nextBlockIndex, 1);
          }
          pivot = target.nextBlockIndex;
          delta = -1;
        } else if (
          target.kind === "modified" &&
          target.nextBlockIndex !== null &&
          target.oldNodeJson
        ) {
          if (target.nextBlockIndex >= 0 && target.nextBlockIndex < blocks.length) {
            blocks[target.nextBlockIndex] = target.oldNodeJson;
          }
          pivot = target.nextBlockIndex;
          delta = 0;
        } else if (target.kind === "deleted" && target.oldNodeJson) {
          const insertAt = Math.max(0, Math.min(target.insertBeforeIndex, blocks.length));
          blocks.splice(insertAt, 0, target.oldNodeJson);
          pivot = insertAt;
          delta = 1;
        }

        const remaining: AiDiffHunk[] = [];
        session.hunks.forEach((h, idx) => {
          if (h.id === hunkId) return;
          if (delta === 0) {
            remaining.push(h);
            return;
          }
          let nextBlockIndex = h.nextBlockIndex;
          let insertBeforeIndex = h.insertBeforeIndex;
          if (delta === 1) {
            if (nextBlockIndex !== null && nextBlockIndex >= pivot) nextBlockIndex += 1;
            if (idx > targetIdx && insertBeforeIndex >= pivot) insertBeforeIndex += 1;
          } else if (delta === -1) {
            if (nextBlockIndex !== null && nextBlockIndex > pivot) nextBlockIndex -= 1;
            if (insertBeforeIndex > pivot) insertBeforeIndex = Math.max(0, insertBeforeIndex - 1);
          }
          remaining.push({ ...h, nextBlockIndex, insertBeforeIndex });
        });

        const nextIdx =
          remaining.length === 0 ? 0 : Math.min(session.activeIndex, remaining.length - 1);
        const activeId = remaining[nextIdx]?.id ?? null;

        applyingExternalRef.current = true;
        try {
          editor.commands.setContent({ type: "doc", content: blocks }, { emitUpdate: false });
          syncAiDiffToPlugin(editor, remaining, activeId, session.visible);
        } finally {
          applyingExternalRef.current = false;
        }

        if (remaining.length === 0) {
          setAiDiffSession(null);
        } else {
          setAiDiffSession({ ...session, hunks: remaining, activeIndex: nextIdx });
        }

        dirtyRef.current = true;
        void performSave().catch(() => {});
      },
      [editor, performSave, readOnly, syncAiDiffToPlugin],
    );

    acceptHunkRef.current = handleAcceptHunk;
    rejectHunkRef.current = handleRejectHunk;

    const handleSelectDiffHunk = React.useCallback(
      (hunkId: string) => {
        const session = aiDiffSessionRef.current;
        if (!editor || editor.isDestroyed || !session) return;
        const idx = session.hunks.findIndex((h) => h.id === hunkId);
        if (idx < 0 || idx === session.activeIndex) return;
        setAiDiffSession({ ...session, activeIndex: idx });
        syncAiDiffToPlugin(editor, session.hunks, hunkId, session.visible);
      },
      [editor, syncAiDiffToPlugin],
    );
    selectHunkRef.current = handleSelectDiffHunk;

    const handleJumpDiffHunk = React.useCallback(
      (delta: 1 | -1) => {
        const session = aiDiffSessionRef.current;
        if (!editor || editor.isDestroyed || !session || session.hunks.length === 0) return;
        const nextIdx =
          (session.activeIndex + delta + session.hunks.length) % session.hunks.length;
        const target = session.hunks[nextIdx]!;
        const visible = true;
        setAiDiffSession({ ...session, activeIndex: nextIdx, visible });
        syncAiDiffToPlugin(editor, session.hunks, target.id, visible);
        requestAnimationFrame(() => scrollToDiffHunk(target.id));
      },
      [editor, scrollToDiffHunk, syncAiDiffToPlugin],
    );

    const handleToggleDiffVisible = React.useCallback(() => {
      const session = aiDiffSessionRef.current;
      if (!editor || editor.isDestroyed || !session) return;
      const nextVisible = !session.visible;
      const activeId = session.hunks[session.activeIndex]?.id ?? null;
      setAiDiffSession({ ...session, visible: nextVisible });
      syncAiDiffToPlugin(editor, session.hunks, activeId, nextVisible);
    }, [editor, syncAiDiffToPlugin]);

    React.useImperativeHandle(
      ref,
      () => ({
        getMarkdown,
        getHtml: () => (editor && !editor.isDestroyed ? editor.getHTML() : ""),
        getScrollTop: () => scrollRef.current?.scrollTop ?? 0,
        setScrollTop: (top: number) => {
          if (scrollRef.current) scrollRef.current.scrollTop = top;
        },
        updateExternalMarkdown,
        flushSave: async () => {
          await performSave();
          if (savingPromiseRef.current) {
            await savingPromiseRef.current;
          }
        },
      }),
      [editor, getMarkdown, performSave, updateExternalMarkdown],
    );

    const handleCanvasEmptyClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const down = pointerDownRef.current;
      pointerDownRef.current = null;
      if (!editor || readOnly) return;
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) {
        return;
      }
      if ((window.getSelection()?.toString() ?? "").length > 0 || !editor.state.selection.empty) {
        return;
      }
      const target = e.target as HTMLElement;
      if (
        target === e.currentTarget ||
        target.classList.contains("loom-doc-paper-sheet") ||
        target.classList.contains("loom-doc-page-inner") ||
        target.classList.contains("loom-doc-bottom-spacer")
      ) {
        const pmBottom = editor.view.dom.getBoundingClientRect().bottom;
        if (e.clientY < pmBottom && !target.classList.contains("loom-doc-bottom-spacer")) {
          return;
        }
        e.stopPropagation();
        const { doc } = editor.state;
        const lastChild = doc.lastChild;
        if (!lastChild || lastChild.type.name !== "paragraph") {
          const endPos = doc.content.size;
          editor.chain().focus().insertContentAt(endPos, { type: "paragraph" }).focus("end").run();
        } else {
          editor.chain().focus("end").run();
        }
      }
    };

    const handleImageFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file || !editor) return;
      const rel = await persistImageFile(file);
      if (rel) {
        const insertAt = pendingImgPosRef.current;
        pendingImgPosRef.current = undefined;
        const chain =
          typeof insertAt === "number" ? editor.chain().focus(insertAt) : editor.chain().focus();
        chain.insertContent({ type: "loomImage", attrs: { src: rel, alt: file.name } }).run();
      }
    };

    const handleAttachmentFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file || !editor) return;
      const rel = await persistAttachmentFile(file);
      if (rel) {
        const insertAt = pendingAttachmentPosRef.current;
        pendingAttachmentPosRef.current = undefined;
        const chain =
          typeof insertAt === "number" ? editor.chain().focus(insertAt) : editor.chain().focus();
        chain.insertContent({ type: "loomAttachment", attrs: { src: rel, name: file.name } }).run();
      }
    };

    const ctxValue = React.useMemo(
      () => ({
        locale: props.locale ?? "zh-CN",
        isZh,
        readOnly,
        resolveAssetUrl: props.resolveAssetUrl,
        onWriteBase64File: props.onWriteBase64File,
        listWorkspaceDocs: props.listWorkspaceDocs,
        onCreateLinkedDoc: props.onCreateLinkedDoc,
        onOpenLinkedDoc: props.onOpenLinkedDoc,
        onStageText: props.onStageText,
        onAttachSelection: props.onAttachSelection,
        onPreviewImage: props.onPreviewImage,
      }),
      [
        isZh,
        props.listWorkspaceDocs,
        props.locale,
        props.onAttachSelection,
        props.onCreateLinkedDoc,
        props.onOpenLinkedDoc,
        props.onPreviewImage,
        props.onStageText,
        props.onWriteBase64File,
        props.resolveAssetUrl,
        readOnly,
      ],
    );

    return (
      <DocTooltipProvider>
        <LoomDocumentEditorContext.Provider value={ctxValue}>
          <div
            className={`loom-doc-editor-root ${props.outlineOpen ? "has-pinned-outline" : ""}`}
            data-testid="loom-doc-editor-root"
            data-file-path={props.filePath}
          >
            <div
              ref={assignScrollRef}
              className="loom-doc-scroll-area"
              onMouseDown={(e) => {
                pointerDownRef.current = {
                  x: e.clientX,
                  y: e.clientY,
                };
              }}
              onClick={handleCanvasEmptyClick}
            >
              <div className="loom-doc-paper-sheet" onClick={handleCanvasEmptyClick}>
                {readOnly ? (
                  <div className="loom-doc-readonly-banner" data-testid="loom-doc-readonly-banner">
                    <span>{isZh ? "只读模式 · 仅支持查看与复制" : "Read-only · View & copy only"}</span>
                  </div>
                ) : null}

                <div className="loom-doc-page-inner" onClick={handleCanvasEmptyClick}>
                  {editor ? <EditorContent editor={editor} className="loom-doc-editor-content" /> : null}

                  <div
                    className="loom-doc-bottom-spacer"
                    aria-hidden="true"
                    onClick={handleCanvasEmptyClick}
                  />
                </div>
              </div>
            </div>

          {editor ? (
            <>
              <DocumentFindBar
                editor={editor}
                open={findOpen}
                readOnly={readOnly}
                isZh={isZh}
                scrollContainer={scrollEl}
                onClose={() => setFindOpen(false)}
              />
              {aiDiffSession && aiDiffSession.hunks.length > 0
                ? (() => {
                    const diffBarNode = (
                      <div
                        className="loom-doc-ai-diff-bar"
                        role="region"
                        aria-label={isZh ? "AI 修订对比控制栏" : "AI diff review"}
                        data-testid="loom-doc-ai-diff-bar"
                      >
                        <div className="loom-doc-ai-diff-nav">
                          <span
                            className="loom-doc-ai-diff-counter"
                            data-testid="loom-doc-ai-diff-counter"
                          >
                            {aiDiffSession.activeIndex + 1} / {aiDiffSession.hunks.length}
                          </span>
                          <DocTooltip label={isZh ? "上一处修订" : "Previous change"} side="bottom">
                            <button
                              type="button"
                              className="loom-doc-ai-icon-btn"
                              aria-label={isZh ? "上一处修订" : "Previous change"}
                              onClick={() => handleJumpDiffHunk(-1)}
                            >
                              <ChevronUp size={15} aria-hidden="true" />
                            </button>
                          </DocTooltip>
                          <DocTooltip label={isZh ? "下一处修订" : "Next change"} side="bottom">
                            <button
                              type="button"
                              className="loom-doc-ai-icon-btn"
                              aria-label={isZh ? "下一处修订" : "Next change"}
                              onClick={() => handleJumpDiffHunk(1)}
                            >
                              <ChevronDown size={15} aria-hidden="true" />
                            </button>
                          </DocTooltip>
                        </div>

                        <DocTooltip
                          label={
                            aiDiffSession.visible
                              ? isZh
                                ? "隐藏对比标记，预览成稿"
                                : "Hide diff marks"
                              : isZh
                                ? "返回原文修订对比"
                                : "Show diff marks"
                          }
                          side="bottom"
                        >
                          <button
                            type="button"
                            className={`loom-doc-ai-toggle-pill ${!aiDiffSession.visible ? "is-preview-final" : ""}`}
                            aria-label={isZh ? "切换预览终稿" : "Toggle final preview"}
                            aria-pressed={!aiDiffSession.visible}
                            data-testid="loom-doc-ai-toggle-diff"
                            onClick={handleToggleDiffVisible}
                          >
                            {aiDiffSession.visible ? (
                              <Eye size={14} aria-hidden="true" />
                            ) : (
                              <EyeOff size={14} aria-hidden="true" />
                            )}
                            <span>
                              {aiDiffSession.visible
                                ? isZh
                                  ? "预览终稿"
                                  : "Preview final"
                                : isZh
                                  ? "返回对比"
                                  : "Show diff"}
                            </span>
                          </button>
                        </DocTooltip>

                        <div className="loom-doc-ai-diff-actions">
                          <button
                            type="button"
                            className="loom-doc-ai-reject-btn"
                            data-testid="loom-doc-ai-undo-btn"
                            onClick={handleRejectAllDiff}
                          >
                            <span>{isZh ? "撤回" : "Reject"}</span>
                          </button>

                          <button
                            type="button"
                            className="loom-doc-ai-accept-btn"
                            data-testid="loom-doc-ai-accept-btn"
                            onClick={handleAcceptAllDiff}
                          >
                            <span>{isZh ? "保留全部" : "Accept all"}</span>
                          </button>
                        </div>
                      </div>
                    );
                    return props.diffBarContainer
                      ? createPortal(diffBarNode, props.diffBarContainer)
                      : diffBarNode;
                  })()
                : null}
              <DocumentOutline
                editor={editor}
                scrollContainer={scrollEl}
                pinnedOpen={Boolean(props.outlineOpen)}
                onTogglePinned={props.onToggleOutline}
              />
              <BubbleToolbar
                editor={editor}
                scrollContainer={scrollEl}
                onRequestPrompt={setPromptRequest}
              />
              <BlockGutterHandle
                editor={editor}
                scrollContainer={scrollEl}
                onOpenSlashAfterBlock={(pos, coords) =>
                  setSlashTrigger({
                    kind: "slash",
                    from: pos,
                    to: pos,
                    query: "",
                    coords,
                  })
                }
              />
              <SlashMenu
                editor={editor}
                trigger={slashTrigger}
                onClose={() => setSlashTrigger(null)}
                onRequestImageUpload={(pos) => {
                  pendingImgPosRef.current = pos;
                  fileInputRef.current?.click();
                }}
                onRequestAttachmentUpload={(pos) => {
                  pendingAttachmentPosRef.current = pos;
                  attachmentInputRef.current?.click();
                }}
                onRequestPrompt={setPromptRequest}
              />
            </>
          ) : null}

          <PromptDialog request={promptRequest} onClose={() => setPromptRequest(null)} />

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => void handleImageFilePicked(e)}
          />
          <input
            ref={attachmentInputRef}
            type="file"
            hidden
            onChange={(e) => void handleAttachmentFilePicked(e)}
          />
          </div>
        </LoomDocumentEditorContext.Provider>
      </DocTooltipProvider>
    );
  },
);
