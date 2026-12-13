import type { AnyExtension } from "@tiptap/core";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { BackgroundColor, Color, TextStyle } from "@tiptap/extension-text-style";
import { Placeholder } from "@tiptap/extensions";
import StarterKit from "@tiptap/starter-kit";
import { getRuntimeHostLocale, isZhLocale } from "../../locale-utils";
import { LoomAiDiff } from "./LoomAiDiff";
import { LoomAttachment, LoomBookmark } from "./LoomBookmark";
import { LoomCallout } from "./LoomCallout";
import { LoomCodeBlock } from "./LoomCodeBlock";
import { LoomDatabase } from "./LoomDatabase";
import { LoomImage } from "./LoomImage";
import { LoomLinkedDoc, LoomLinkedDocCard } from "./LoomLinkedDoc";
import { LoomTextAlign } from "./LoomTextAlign";

export interface CreateDocumentExtensionsOptions {
  mode: "full" | "inline";
  isZh?: boolean;
}

export function createDocumentExtensions({
  mode,
  isZh = isZhLocale(getRuntimeHostLocale()),
}: CreateDocumentExtensionsOptions): AnyExtension[] {
  const placeholderText =
    mode === "inline"
      ? isZh
        ? "输入内容，支持 Markdown 快捷键…"
        : "Type something…"
      : isZh
        ? "输入正文，键入 / 插入块，或输入 @ 关联文档…"
        : "Type '/' for commands, or '@' to link a doc…";

  return [
    StarterKit.configure({
      heading: {
        levels: mode === "inline" ? [1, 2, 3] : [1, 2, 3, 4],
      },
      codeBlock: false,
      ...(mode === "inline" ? { trailingNode: false } : {}),
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        HTMLAttributes: {
          target: "_blank",
          rel: "noopener noreferrer",
        },
      },
    }),
    TextStyle,
    Color.configure({ types: ["textStyle"] }),
    BackgroundColor.configure({ types: ["textStyle"] }),
    TaskList,
    TaskItem.configure({
      nested: true,
    }),
    LoomCodeBlock,
    LoomCallout,
    LoomImage,
    LoomLinkedDoc,
    LoomLinkedDocCard,
    LoomBookmark,
    LoomAttachment,
    LoomDatabase,
    LoomTextAlign,
    ...(mode === "full" ? [LoomAiDiff.configure({ isZh })] : []),
    Placeholder.configure({
      placeholder: ({ node, pos }) => {
        if (node.type.name === "heading") {
          if (mode === "full" && pos === 0 && Number(node.attrs?.level ?? 1) === 1) {
            return isZh ? "无标题文档" : "Untitled";
          }
          return isZh ? "输入标题" : "Heading";
        }
        return mode === "full" ? placeholderText : "";
      },
      emptyEditorClass: "is-editor-empty",
      emptyNodeClass: "is-node-empty",
    }),
  ];
}
