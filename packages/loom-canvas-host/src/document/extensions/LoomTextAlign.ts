import { Extension } from "@tiptap/core";

export type LoomTextAlignment = "left" | "center" | "right";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    loomTextAlign: {
      setTextAlign: (alignment: LoomTextAlignment) => ReturnType;
      unsetTextAlign: () => ReturnType;
    };
  }
}

export const LoomTextAlign = Extension.create({
  name: "loomTextAlign",

  addOptions() {
    return {
      types: ["heading", "paragraph"],
      defaultAlignment: "left" as LoomTextAlignment,
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          textAlign: {
            default: this.options.defaultAlignment,
            parseHTML: (element) => {
              const alignAttr = element.getAttribute("align")?.trim().toLowerCase();
              const styleAlign = element.style?.textAlign?.trim().toLowerCase();
              const resolved = styleAlign || alignAttr;
              if (resolved === "center" || resolved === "right") return resolved;
              return this.options.defaultAlignment;
            },
            renderHTML: (attributes) => {
              if (attributes.textAlign === "center" || attributes.textAlign === "right") {
                return { style: `text-align: ${attributes.textAlign}` };
              }
              return {};
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setTextAlign:
        (alignment) =>
        ({ commands }) => {
          let updated = false;
          for (const type of this.options.types as string[]) {
            if (commands.updateAttributes(type, { textAlign: alignment })) {
              updated = true;
            }
          }
          return updated;
        },
      unsetTextAlign:
        () =>
        ({ commands }) => {
          let updated = false;
          for (const type of this.options.types as string[]) {
            if (commands.resetAttributes(type, "textAlign")) {
              updated = true;
            }
          }
          return updated;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Shift-l": () => this.editor.commands.setTextAlign("left"),
      "Mod-Shift-e": () => this.editor.commands.setTextAlign("center"),
      "Mod-Shift-r": () => this.editor.commands.setTextAlign("right"),
    };
  },
});
