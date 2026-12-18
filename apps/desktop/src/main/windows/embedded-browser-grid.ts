export type EmbeddedGridMode = "off" | "columns" | "baseline8";

export function normalizeGridMode(raw: unknown): EmbeddedGridMode {
  if (raw === "columns" || raw === "baseline8" || raw === "off") return raw;
  return raw === true ? "columns" : "off";
}

export function gridOverlayScript(mode: EmbeddedGridMode, isZh: boolean): string {
  const baselineLabel = isZh ? "8px / 32px 间距网格" : "8px / 32px spacing grid";
  return `(() => {
    const id = "__loom_grid_overlay__";
    const win = window;
    const prevCleanup = win.__loomGridCleanup__;
    if (typeof prevCleanup === "function") {
      try { prevCleanup(); } catch {}
      win.__loomGridCleanup__ = null;
    }
    const existing = document.getElementById(id);
    if (existing) existing.remove();
    const mode = ${JSON.stringify(mode)};
    if (mode === "off") return true;

    const root = document.createElement("div");
    root.id = id;
    root.setAttribute("aria-hidden", "true");
    Object.assign(root.style, {
      position: "fixed",
      inset: "0",
      zIndex: "2147483647",
      pointerEvents: "none",
      boxSizing: "border-box",
      overflow: "hidden",
    });

    const render = () => {
      root.replaceChildren();
      const w = win.innerWidth || 1440;
      const colCount = w <= 480 ? 4 : w <= 900 ? 8 : 12;
      const gutterPx = w <= 480 ? 12 : w <= 900 ? 16 : 20;
      const marginPx = w <= 480 ? 16 : w <= 900 ? 24 : 32;

      if (mode === "columns") {
        const grid = document.createElement("div");
        Object.assign(grid.style, {
          display: "grid",
          width: "100%",
          height: "100%",
          gridTemplateColumns: "repeat(" + colCount + ", minmax(0, 1fr))",
          gap: gutterPx + "px",
          padding: "0 " + marginPx + "px",
          boxSizing: "border-box",
        });
        for (let i = 0; i < colCount; i += 1) {
          const col = document.createElement("div");
          Object.assign(col.style, {
            position: "relative",
            height: "100%",
            borderLeft: "1px solid rgba(244, 63, 94, 0.28)",
            borderRight: "1px solid rgba(244, 63, 94, 0.28)",
            background: "rgba(244, 63, 94, 0.09)",
          });
          const num = document.createElement("span");
          num.textContent = String(i + 1);
          Object.assign(num.style, {
            position: "absolute",
            top: "6px",
            left: "50%",
            transform: "translateX(-50%)",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            fontSize: "10px",
            fontWeight: "500",
            lineHeight: "1",
            color: "rgba(244, 63, 94, 0.88)",
          });
          col.appendChild(num);
          grid.appendChild(col);
        }
        root.appendChild(grid);

        const center = document.createElement("div");
        Object.assign(center.style, {
          position: "absolute",
          top: "0",
          bottom: "0",
          left: "50%",
          width: "1px",
          transform: "translateX(-50%)",
          borderLeft: "1px dashed rgba(244, 63, 94, 0.45)",
        });
        root.appendChild(center);
      } else {
        const layer = document.createElement("div");
        Object.assign(layer.style, {
          width: "100%",
          height: "100%",
          backgroundImage: [
            "linear-gradient(to right, rgba(244, 63, 94, 0.14) 1px, transparent 1px)",
            "linear-gradient(to bottom, rgba(244, 63, 94, 0.14) 1px, transparent 1px)",
            "linear-gradient(to right, rgba(244, 63, 94, 0.30) 1px, transparent 1px)",
            "linear-gradient(to bottom, rgba(244, 63, 94, 0.30) 1px, transparent 1px)",
          ].join(", "),
          backgroundSize: "8px 8px, 8px 8px, 32px 32px, 32px 32px",
        });
        root.appendChild(layer);
      }

      const hud = document.createElement("div");
      Object.assign(hud.style, {
        position: "absolute",
        top: "12px",
        right: "12px",
        display: "inline-flex",
        alignItems: "center",
        gap: "6px",
        padding: "4px 10px",
        borderRadius: "9999px",
        background: "rgba(20, 21, 24, 0.86)",
        color: "#ffffff",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: "11px",
        fontWeight: "500",
        boxShadow: "0 4px 12px rgba(0, 0, 0, 0.2)",
        backdropFilter: "blur(8px)",
      });
      const dot = document.createElement("span");
      Object.assign(dot.style, {
        width: "6px",
        height: "6px",
        borderRadius: "9999px",
        background: "#F43F5E",
        display: "inline-block",
      });
      const text = document.createElement("span");
      text.textContent = mode === "columns"
        ? ${JSON.stringify(isZh)}
          ? colCount + " 栏 · " + gutterPx + "px 槽 · " + marginPx + "px 边距"
          : colCount + " cols · " + gutterPx + "px gutter · " + marginPx + "px margin"
        : ${JSON.stringify(baselineLabel)};
      hud.appendChild(dot);
      hud.appendChild(text);
      root.appendChild(hud);
    };

    render();
    (document.body || document.documentElement)?.appendChild(root);
    const onResize = () => render();
    win.addEventListener("resize", onResize);
    win.__loomGridCleanup__ = () => win.removeEventListener("resize", onResize);
    return true;
  })()`;
}
