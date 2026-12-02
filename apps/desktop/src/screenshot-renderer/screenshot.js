(() => {
  const bridge = window.loomScreenshotOverlay;
  if (!bridge) return;

  const stage = document.getElementById("stage");
  const screenImg = document.getElementById("screen-img");
  const maskHole = document.getElementById("mask-hole");
  const hoverFrame = document.getElementById("hover-frame");
  const hoverBadge = document.getElementById("hover-badge");
  const selectionBox = document.getElementById("selection-box");
  const selectionBadge = document.getElementById("selection-badge");
  const annotationsSvg = document.getElementById("annotations-svg");
  const notesLayer = document.getElementById("notes-layer");
  const topHint = document.getElementById("top-hint");
  const toolbar = document.getElementById("toolbar");
  const btnUndo = document.getElementById("btn-undo");
  const btnClear = document.getElementById("btn-clear");
  const btnCancel = document.getElementById("btn-cancel");
  const noteEditor = document.getElementById("note-editor");
  const noteEditorDot = document.getElementById("note-editor-dot");
  const noteEditorInput = document.getElementById("note-editor-input");
  const noteEditorOk = document.getElementById("note-editor-ok");

  const toolButtons = Array.from(toolbar.querySelectorAll("[data-tool]"));
  const colorButtons = Array.from(toolbar.querySelectorAll("[data-color]"));
  const actionButtons = Array.from(toolbar.querySelectorAll("[data-action]"));

  let imageDataUrl = "";
  let imageNaturalWidth = 0;
  let imageNaturalHeight = 0;
  let displayWidth = window.innerWidth;
  let displayHeight = window.innerHeight;
  let detectedWindows = [];

  /** @type {{ x: number; y: number; w: number; h: number; label?: string } | null} */
  let selection = null;
  /** @type {{ owner: string; title: string; x: number; y: number; w: number; h: number } | null} */
  let hoveredWindow = null;

  /** @type {"select" | "rect" | "arrow" | "text"} */
  let activeTool = "select";
  let activeColor = "#EF4444";

  /**
   * Annotations live in selection-relative CSS coordinates (x, y relative to selection top-left).
   * @type {Array<
   *   | { id: string; kind: "rect"; color: string; x: number; y: number; w: number; h: number; note?: string }
   *   | { id: string; kind: "arrow"; color: string; x1: number; y1: number; x2: number; y2: number; note?: string }
   *   | { id: string; kind: "text"; color: string; x: number; y: number; note: string }
   * >}
   */
  let annotations = [];
  let draftAnnotation = null;
  let editingNoteId = null;
  let editingNewTextPoint = null;

  /** Pointer interaction state */
  let dragMode = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOriginSel = null;
  let dragHandle = null;
  let dragPendingWindow = null;
  let dragTargetId = null;
  let dragTargetPart = null; // "body" | "start" | "end" | "note"
  let dragTargetOrigin = null;
  let dragMovedEnough = false;

  function uid() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function clamp(v, min, max) {
    return Math.min(Math.max(v, min), max);
  }

  function setMaskRect(rect) {
    if (!rect || rect.w <= 0 || rect.h <= 0) {
      maskHole.setAttribute("x", "0");
      maskHole.setAttribute("y", "0");
      maskHole.setAttribute("width", "0");
      maskHole.setAttribute("height", "0");
      return;
    }
    maskHole.setAttribute("x", String(rect.x));
    maskHole.setAttribute("y", String(rect.y));
    maskHole.setAttribute("width", String(rect.w));
    maskHole.setAttribute("height", String(rect.h));
  }

  function findWindowAt(x, y) {
    for (const win of detectedWindows) {
      if (x >= win.x && x <= win.x + win.w && y >= win.y && y <= win.y + win.h) {
        return win;
      }
    }
    return null;
  }

  function updateHoverUI() {
    if (selection || dragMode === "create" || !hoveredWindow) {
      hoverFrame.classList.add("hidden");
      if (!selection && dragMode !== "create") {
        setMaskRect(null);
      }
      return;
    }
    const w = hoveredWindow;
    hoverFrame.classList.remove("hidden");
    hoverFrame.style.left = `${w.x}px`;
    hoverFrame.style.top = `${w.y}px`;
    hoverFrame.style.width = `${w.w}px`;
    hoverFrame.style.height = `${w.h}px`;
    hoverBadge.textContent = `${w.owner} · ${Math.round(w.w)} × ${Math.round(w.h)}`;
    hoverBadge.classList.toggle("inside", w.y < 36);
    setMaskRect(w);
  }

  function updateToolbarPosition() {
    if (!selection || dragMode === "create" || dragMode === "move" || dragMode === "resize") {
      toolbar.classList.add("hidden");
      return;
    }
    toolbar.classList.remove("hidden");
    const tbRect = toolbar.getBoundingClientRect();
    const tbW = tbRect.width || 560;
    const tbH = tbRect.height || 44;
    const margin = 10;

    let left = selection.x + selection.w - tbW;
    left = clamp(left, 12, Math.max(12, displayWidth - tbW - 12));

    let top = selection.y + selection.h + margin;
    if (top + tbH > displayHeight - 12) {
      if (selection.y - tbH - margin >= 12) {
        top = selection.y - tbH - margin;
      } else {
        top = clamp(selection.y + selection.h - tbH - margin, 12, displayHeight - tbH - 12);
      }
    }
    toolbar.style.left = `${Math.round(left)}px`;
    toolbar.style.top = `${Math.round(top)}px`;
  }

  function updateToolButtonsUI() {
    for (const btn of toolButtons) {
      btn.classList.toggle("active", btn.dataset.tool === activeTool);
    }
    for (const btn of colorButtons) {
      btn.classList.toggle("active", btn.dataset.color === activeColor);
    }
    btnUndo.disabled = annotations.length === 0;
    btnClear.disabled = annotations.length === 0;
    selectionBox.classList.toggle("drawing", activeTool !== "select");
  }

  function getNoteAnchor(item) {
    if (!selection) return { x: 0, y: 0 };
    if (item.notePos) {
      return {
        x: clamp(item.notePos.x, 4, Math.max(4, selection.w - 40)),
        y: clamp(item.notePos.y, 4, Math.max(4, selection.h - 28)),
      };
    }
    if (item.kind === "rect") {
      const belowY = item.y + item.h + 8;
      const useAbove = belowY + 34 > selection.h && item.y > 38;
      return {
        x: clamp(item.x, 4, Math.max(4, selection.w - 180)),
        y: useAbove ? Math.max(4, item.y - 34) : Math.min(Math.max(4, selection.h - 32), belowY),
      };
    }
    if (item.kind === "arrow") {
      return {
        x: clamp(item.x1 - 8, 4, Math.max(4, selection.w - 180)),
        y: clamp(item.y1 - 14, 4, Math.max(4, selection.h - 32)),
      };
    }
    return {
      x: clamp(item.x, 4, Math.max(4, selection.w - 180)),
      y: clamp(item.y, 4, Math.max(4, selection.h - 32)),
    };
  }

  function startDraggingAnnotation(e, item, part) {
    if (e.button !== 0 || !selection) return;
    e.stopPropagation();
    closeNoteEditor(true);
    dragMode = "drag-annotation";
    dragTargetId = item.id;
    dragTargetPart = part;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragMovedEnough = false;
    const anchor = getNoteAnchor(item);
    dragTargetOrigin = {
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      x1: item.x1,
      y1: item.y1,
      x2: item.x2,
      y2: item.y2,
      noteX: anchor.x,
      noteY: anchor.y,
      hadCustomNotePos: Boolean(item.notePos),
    };
    stage.setPointerCapture(e.pointerId);
  }

  function renderAnnotations() {
    const svgNS = "http://www.w3.org/2000/svg";
    annotationsSvg.innerHTML = "";
    notesLayer.innerHTML = "";

    const items = draftAnnotation ? [...annotations, draftAnnotation] : annotations;

    for (const item of items) {
      const isCommitted = item !== draftAnnotation;

      if (item.kind === "rect") {
        const g = document.createElementNS(svgNS, "g");
        g.setAttribute("class", "annot-group");

        const rect = document.createElementNS(svgNS, "rect");
        rect.setAttribute("x", String(item.x));
        rect.setAttribute("y", String(item.y));
        rect.setAttribute("width", String(Math.max(1, item.w)));
        rect.setAttribute("height", String(Math.max(1, item.h)));
        rect.setAttribute("rx", "4");
        rect.setAttribute("fill", "none");
        rect.setAttribute("stroke", item.color);
        rect.setAttribute("stroke-width", "2.5");
        rect.setAttribute("filter", "drop-shadow(0 1px 2px rgba(0,0,0,0.28))");
        g.appendChild(rect);

        if (isCommitted) {
          const hit = document.createElementNS(svgNS, "rect");
          hit.setAttribute("x", String(item.x));
          hit.setAttribute("y", String(item.y));
          hit.setAttribute("width", String(Math.max(1, item.w)));
          hit.setAttribute("height", String(Math.max(1, item.h)));
          hit.setAttribute("rx", "4");
          hit.setAttribute("fill", "none");
          hit.setAttribute("stroke", "transparent");
          hit.setAttribute("stroke-width", "14");
          hit.setAttribute("class", "annot-hit");
          hit.addEventListener("pointerdown", (e) => startDraggingAnnotation(e, item, "body"));
          g.appendChild(hit);
        }

        annotationsSvg.appendChild(g);
      } else if (item.kind === "arrow") {
        const dx = item.x2 - item.x1;
        const dy = item.y2 - item.y1;
        const len = Math.hypot(dx, dy);
        if (len >= 4) {
          const angle = Math.atan2(dy, dx);
          const headLen = Math.min(15, Math.max(10, len * 0.25));
          const spread = Math.PI / 6.5;

          const g = document.createElementNS(svgNS, "g");
          g.setAttribute("class", "annot-group");

          const line = document.createElementNS(svgNS, "line");
          line.setAttribute("x1", String(item.x1));
          line.setAttribute("y1", String(item.y1));
          line.setAttribute("x2", String(item.x2 - Math.cos(angle) * (headLen * 0.55)));
          line.setAttribute("y2", String(item.y2 - Math.sin(angle) * (headLen * 0.55)));
          line.setAttribute("stroke", item.color);
          line.setAttribute("stroke-width", "2.8");
          line.setAttribute("stroke-linecap", "round");
          line.setAttribute("filter", "drop-shadow(0 1px 2px rgba(0,0,0,0.28))");
          g.appendChild(line);

          const p1x = item.x2;
          const p1y = item.y2;
          const p2x = item.x2 - headLen * Math.cos(angle - spread);
          const p2y = item.y2 - headLen * Math.sin(angle - spread);
          const p3x = item.x2 - headLen * Math.cos(angle + spread);
          const p3y = item.y2 - headLen * Math.sin(angle + spread);

          const head = document.createElementNS(svgNS, "polygon");
          head.setAttribute("points", `${p1x},${p1y} ${p2x},${p2y} ${p3x},${p3y}`);
          head.setAttribute("fill", item.color);
          head.setAttribute("filter", "drop-shadow(0 1px 2px rgba(0,0,0,0.28))");
          g.appendChild(head);

          if (isCommitted) {
            const hitLine = document.createElementNS(svgNS, "line");
            hitLine.setAttribute("x1", String(item.x1));
            hitLine.setAttribute("y1", String(item.y1));
            hitLine.setAttribute("x2", String(item.x2));
            hitLine.setAttribute("y2", String(item.y2));
            hitLine.setAttribute("stroke", "transparent");
            hitLine.setAttribute("stroke-width", "16");
            hitLine.setAttribute("stroke-linecap", "round");
            hitLine.setAttribute("class", "annot-hit");
            hitLine.addEventListener("pointerdown", (e) =>
              startDraggingAnnotation(e, item, "body"),
            );
            g.appendChild(hitLine);

            // Draggable tail & tip endpoints so user can re-aim the arrow effortlessly
            for (const [part, cx, cy] of [
              ["start", item.x1, item.y1],
              ["end", item.x2, item.y2],
            ]) {
              const ep = document.createElementNS(svgNS, "circle");
              ep.setAttribute("cx", String(cx));
              ep.setAttribute("cy", String(cy));
              ep.setAttribute("r", "5.5");
              ep.setAttribute("fill", "#ffffff");
              ep.setAttribute("stroke", item.color);
              ep.setAttribute("stroke-width", "2");
              ep.setAttribute(
                "class",
                dragMode === "drag-annotation" &&
                  dragTargetId === item.id &&
                  dragTargetPart === part
                  ? "annot-endpoint dragging"
                  : "annot-endpoint",
              );
              ep.addEventListener("pointerdown", (e) => startDraggingAnnotation(e, item, part));
              g.appendChild(ep);
            }
          }

          annotationsSvg.appendChild(g);
        }
      }

      if (item.note && item.note.trim() && item.id !== editingNoteId) {
        const anchor = getNoteAnchor(item);
        const pill = document.createElement("div");
        pill.className =
          dragMode === "drag-annotation" && dragTargetId === item.id && dragTargetPart === "note"
            ? "note-pill dragging"
            : "note-pill";
        pill.style.left = `${anchor.x}px`;
        pill.style.top = `${anchor.y}px`;
        pill.dataset.noteId = item.id;
        pill.title = "拖动调整位置 · 单击编辑文字";

        const dot = document.createElement("span");
        dot.className = "note-pill-dot";
        dot.style.background = item.color;

        const span = document.createElement("span");
        span.textContent = item.note;

        pill.appendChild(dot);
        pill.appendChild(span);
        pill.addEventListener("pointerdown", (e) => {
          startDraggingAnnotation(e, item, "note");
        });
        notesLayer.appendChild(pill);
      }
    }
  }

  function updateSelectionUI() {
    if (!selection) {
      selectionBox.classList.add("hidden");
      stage.classList.remove("has-selection");
      topHint.classList.remove("hidden");
      toolbar.classList.add("hidden");
      closeNoteEditor(false);
      updateHoverUI();
      return;
    }

    topHint.classList.add("hidden");
    hoverFrame.classList.add("hidden");
    stage.classList.add("has-selection");
    selectionBox.classList.remove("hidden");
    selectionBox.style.left = `${selection.x}px`;
    selectionBox.style.top = `${selection.y}px`;
    selectionBox.style.width = `${selection.w}px`;
    selectionBox.style.height = `${selection.h}px`;

    const prefix = selection.label ? `${selection.label} · ` : "";
    selectionBadge.textContent = `${prefix}${Math.round(selection.w)} × ${Math.round(selection.h)}`;
    selectionBadge.classList.toggle("inside", selection.y < 36);

    setMaskRect(selection);
    renderAnnotations();
    updateToolButtonsUI();
    updateToolbarPosition();
  }

  function openNoteEditorAtScreen(screenX, screenY, color, initialText) {
    const editorW = 240;
    const editorH = 36;
    const left = clamp(screenX, 12, Math.max(12, displayWidth - editorW - 12));
    const top = clamp(screenY, 12, Math.max(12, displayHeight - editorH - 12));
    noteEditor.style.left = `${Math.round(left)}px`;
    noteEditor.style.top = `${Math.round(top)}px`;
    noteEditorDot.style.background = color;
    noteEditorInput.value = initialText || "";
    noteEditor.classList.remove("hidden");
    requestAnimationFrame(() => {
      noteEditorInput.focus();
      noteEditorInput.select();
    });
  }

  function openNoteEditorForAnnotation(item) {
    if (!selection) return;
    editingNoteId = item.id;
    editingNewTextPoint = null;
    const anchor = getNoteAnchor(item);
    renderAnnotations();
    openNoteEditorAtScreen(selection.x + anchor.x, selection.y + anchor.y, item.color, item.note || "");
  }

  function openNoteEditorForNewText(relX, relY) {
    if (!selection) return;
    editingNoteId = null;
    editingNewTextPoint = { x: relX, y: relY, color: activeColor };
    openNoteEditorAtScreen(selection.x + relX, selection.y + relY - 14, activeColor, "");
  }

  function closeNoteEditor(commit) {
    if (noteEditor.classList.contains("hidden")) return;
    const value = noteEditorInput.value.trim();

    if (commit) {
      if (editingNoteId) {
        const target = annotations.find((a) => a.id === editingNoteId);
        if (target) {
          if (target.kind === "text") {
            if (value) target.note = value;
            else annotations = annotations.filter((a) => a.id !== editingNoteId);
          } else {
            target.note = value || undefined;
          }
        }
      } else if (editingNewTextPoint && value) {
        annotations.push({
          id: uid(),
          kind: "text",
          color: editingNewTextPoint.color,
          x: editingNewTextPoint.x,
          y: editingNewTextPoint.y,
          note: value,
        });
      }
    }

    editingNoteId = null;
    editingNewTextPoint = null;
    noteEditor.classList.add("hidden");
    noteEditorInput.value = "";
    renderAnnotations();
    updateToolButtonsUI();
  }

  noteEditorInput.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      closeNoteEditor(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeNoteEditor(false);
    }
  });

  noteEditorOk.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeNoteEditor(true);
  });

  noteEditor.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
  });

  // Toolbar interactions
  toolbar.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
  });

  for (const btn of toolButtons) {
    btn.addEventListener("click", () => {
      closeNoteEditor(true);
      const t = btn.dataset.tool;
      activeTool = activeTool === t ? "select" : t;
      updateToolButtonsUI();
    });
  }

  for (const btn of colorButtons) {
    btn.addEventListener("click", () => {
      activeColor = btn.dataset.color;
      updateToolButtonsUI();
    });
  }

  btnUndo.addEventListener("click", () => {
    closeNoteEditor(false);
    if (annotations.length > 0) {
      annotations.pop();
      renderAnnotations();
      updateToolButtonsUI();
    }
  });

  btnClear.addEventListener("click", () => {
    closeNoteEditor(false);
    annotations = [];
    renderAnnotations();
    updateToolButtonsUI();
  });

  btnCancel.addEventListener("click", () => {
    bridge.cancel();
  });

  for (const btn of actionButtons) {
    btn.addEventListener("click", () => {
      closeNoteEditor(true);
      void exportAndSubmit(btn.dataset.action);
    });
  }

  // Stage pointer handlers
  stage.addEventListener("pointermove", (e) => {
    if (!dragMode) {
      if (!selection) {
        const hit = findWindowAt(e.clientX, e.clientY);
        if (hit !== hoveredWindow) {
          hoveredWindow = hit;
          updateHoverUI();
        }
      }
      return;
    }

    const cx = clamp(e.clientX, 0, displayWidth);
    const cy = clamp(e.clientY, 0, displayHeight);

    if (dragMode === "pending-create") {
      if (Math.hypot(cx - dragStartX, cy - dragStartY) >= 6) {
        dragMode = "create";
        dragPendingWindow = null;
        selection = {
          x: Math.min(dragStartX, cx),
          y: Math.min(dragStartY, cy),
          w: Math.max(1, Math.abs(cx - dragStartX)),
          h: Math.max(1, Math.abs(cy - dragStartY)),
        };
        annotations = [];
        updateSelectionUI();
      }
      return;
    }

    if (dragMode === "create" && selection) {
      selection = {
        x: Math.min(dragStartX, cx),
        y: Math.min(dragStartY, cy),
        w: Math.max(1, Math.abs(cx - dragStartX)),
        h: Math.max(1, Math.abs(cy - dragStartY)),
      };
      updateSelectionUI();
      return;
    }

    if (dragMode === "move" && dragOriginSel) {
      const dx = cx - dragStartX;
      const dy = cy - dragStartY;
      selection = {
        ...dragOriginSel,
        x: clamp(dragOriginSel.x + dx, 0, displayWidth - dragOriginSel.w),
        y: clamp(dragOriginSel.y + dy, 0, displayHeight - dragOriginSel.h),
      };
      updateSelectionUI();
      return;
    }

    if (dragMode === "resize" && dragOriginSel && dragHandle) {
      const dx = cx - dragStartX;
      const dy = cy - dragStartY;
      let left = dragOriginSel.x;
      let top = dragOriginSel.y;
      let right = dragOriginSel.x + dragOriginSel.w;
      let bottom = dragOriginSel.y + dragOriginSel.h;

      if (dragHandle.includes("w")) left = Math.min(right - 24, clamp(left + dx, 0, displayWidth));
      if (dragHandle.includes("e")) right = Math.max(left + 24, clamp(right + dx, 0, displayWidth));
      if (dragHandle.includes("n")) top = Math.min(bottom - 24, clamp(top + dy, 0, displayHeight));
      if (dragHandle.includes("s")) bottom = Math.max(top + 24, clamp(bottom + dy, 0, displayHeight));

      selection = {
        x: left,
        y: top,
        w: right - left,
        h: bottom - top,
      };
      updateSelectionUI();
      return;
    }

    if (dragMode === "drag-annotation" && selection && dragTargetId && dragTargetOrigin) {
      const item = annotations.find((a) => a.id === dragTargetId);
      if (!item) return;
      const dx = cx - dragStartX;
      const dy = cy - dragStartY;
      if (Math.hypot(dx, dy) >= 4) dragMovedEnough = true;

      if (dragTargetPart === "note") {
        const nx = clamp(dragTargetOrigin.noteX + dx, 4, Math.max(4, selection.w - 40));
        const ny = clamp(dragTargetOrigin.noteY + dy, 4, Math.max(4, selection.h - 28));
        if (item.kind === "text") {
          item.x = nx;
          item.y = ny;
          item.notePos = { x: nx, y: ny };
        } else {
          item.notePos = { x: nx, y: ny };
        }
      } else if (dragTargetPart === "body") {
        if (item.kind === "rect") {
          const nx = clamp(dragTargetOrigin.x + dx, 0, Math.max(0, selection.w - item.w));
          const ny = clamp(dragTargetOrigin.y + dy, 0, Math.max(0, selection.h - item.h));
          const actualDx = nx - dragTargetOrigin.x;
          const actualDy = ny - dragTargetOrigin.y;
          item.x = nx;
          item.y = ny;
          if (dragTargetOrigin.hadCustomNotePos) {
            item.notePos = {
              x: clamp(dragTargetOrigin.noteX + actualDx, 4, Math.max(4, selection.w - 40)),
              y: clamp(dragTargetOrigin.noteY + actualDy, 4, Math.max(4, selection.h - 28)),
            };
          }
        } else if (item.kind === "arrow") {
          const minX = Math.min(dragTargetOrigin.x1, dragTargetOrigin.x2);
          const maxX = Math.max(dragTargetOrigin.x1, dragTargetOrigin.x2);
          const minY = Math.min(dragTargetOrigin.y1, dragTargetOrigin.y2);
          const maxY = Math.max(dragTargetOrigin.y1, dragTargetOrigin.y2);
          const clampedDx = clamp(dx, -minX, selection.w - maxX);
          const clampedDy = clamp(dy, -minY, selection.h - maxY);
          item.x1 = dragTargetOrigin.x1 + clampedDx;
          item.y1 = dragTargetOrigin.y1 + clampedDy;
          item.x2 = dragTargetOrigin.x2 + clampedDx;
          item.y2 = dragTargetOrigin.y2 + clampedDy;
          if (dragTargetOrigin.hadCustomNotePos) {
            item.notePos = {
              x: clamp(dragTargetOrigin.noteX + clampedDx, 4, Math.max(4, selection.w - 40)),
              y: clamp(dragTargetOrigin.noteY + clampedDy, 4, Math.max(4, selection.h - 28)),
            };
          }
        }
      } else if (dragTargetPart === "start" && item.kind === "arrow") {
        item.x1 = clamp(dragTargetOrigin.x1 + dx, 0, selection.w);
        item.y1 = clamp(dragTargetOrigin.y1 + dy, 0, selection.h);
      } else if (dragTargetPart === "end" && item.kind === "arrow") {
        item.x2 = clamp(dragTargetOrigin.x2 + dx, 0, selection.w);
        item.y2 = clamp(dragTargetOrigin.y2 + dy, 0, selection.h);
      }
      renderAnnotations();
      return;
    }

    if (dragMode === "annotate" && selection && draftAnnotation) {
      const rx = clamp(cx - selection.x, 0, selection.w);
      const ry = clamp(cy - selection.y, 0, selection.h);
      if (draftAnnotation.kind === "rect") {
        draftAnnotation.x = Math.min(dragStartX, rx);
        draftAnnotation.y = Math.min(dragStartY, ry);
        draftAnnotation.w = Math.abs(rx - dragStartX);
        draftAnnotation.h = Math.abs(ry - dragStartY);
      } else if (draftAnnotation.kind === "arrow") {
        draftAnnotation.x2 = rx;
        draftAnnotation.y2 = ry;
      }
      renderAnnotations();
    }
  });

  stage.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;

    // Commit open note editor if clicking outside it
    if (!noteEditor.classList.contains("hidden")) {
      closeNoteEditor(true);
    }

    const handleEl = e.target.closest?.("[data-handle]");
    if (handleEl && selection) {
      dragMode = "resize";
      dragHandle = handleEl.dataset.handle;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragOriginSel = { ...selection };
      stage.setPointerCapture(e.pointerId);
      updateToolbarPosition();
      return;
    }

    if (selection && selectionBox.contains(e.target)) {
      const rx = clamp(e.clientX - selection.x, 0, selection.w);
      const ry = clamp(e.clientY - selection.y, 0, selection.h);

      if (activeTool === "select") {
        dragMode = "move";
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        dragOriginSel = { ...selection };
        stage.setPointerCapture(e.pointerId);
        updateToolbarPosition();
        return;
      }

      if (activeTool === "text") {
        openNoteEditorForNewText(rx, ry);
        return;
      }

      if (activeTool === "rect") {
        dragMode = "annotate";
        dragStartX = rx;
        dragStartY = ry;
        draftAnnotation = {
          id: uid(),
          kind: "rect",
          color: activeColor,
          x: rx,
          y: ry,
          w: 0,
          h: 0,
        };
        stage.setPointerCapture(e.pointerId);
        return;
      }

      if (activeTool === "arrow") {
        dragMode = "annotate";
        dragStartX = rx;
        dragStartY = ry;
        draftAnnotation = {
          id: uid(),
          kind: "arrow",
          color: activeColor,
          x1: rx,
          y1: ry,
          x2: rx,
          y2: ry,
        };
        stage.setPointerCapture(e.pointerId);
        return;
      }
    }

    // Starting a new selection (or clicking a hovered window)
    dragMode = "pending-create";
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragPendingWindow = !selection ? findWindowAt(e.clientX, e.clientY) : null;
    stage.setPointerCapture(e.pointerId);
  });

  stage.addEventListener("pointerup", (e) => {
    if (!dragMode) return;
    const finishedMode = dragMode;
    dragMode = null;
    dragHandle = null;
    dragOriginSel = null;
    try {
      stage.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore release errors.
    }

    if (finishedMode === "pending-create") {
      if (dragPendingWindow) {
        const w = dragPendingWindow;
        dragPendingWindow = null;
        selection = { x: w.x, y: w.y, w: w.w, h: w.h, label: w.owner };
        annotations = [];
        updateSelectionUI();
      }
      return;
    }

    if (finishedMode === "create") {
      if (!selection || selection.w < 10 || selection.h < 10) {
        selection = null;
      }
      updateSelectionUI();
      return;
    }

    if (finishedMode === "move" || finishedMode === "resize") {
      updateSelectionUI();
      return;
    }

    if (finishedMode === "drag-annotation") {
      const targetId = dragTargetId;
      const targetPart = dragTargetPart;
      const moved = dragMovedEnough;
      dragTargetId = null;
      dragTargetPart = null;
      dragTargetOrigin = null;
      dragMovedEnough = false;
      renderAnnotations();
      // Single-clicking a note pill without dragging opens the inline editor
      if (targetPart === "note" && !moved && targetId) {
        const target = annotations.find((a) => a.id === targetId);
        if (target) openNoteEditorForAnnotation(target);
      }
      return;
    }

    if (finishedMode === "annotate" && draftAnnotation) {
      const committed = draftAnnotation;
      draftAnnotation = null;
      const valid =
        (committed.kind === "rect" && committed.w >= 14 && committed.h >= 14) ||
        (committed.kind === "arrow" &&
          Math.hypot(committed.x2 - committed.x1, committed.y2 - committed.y1) >= 18);

      if (valid) {
        annotations.push(committed);
        renderAnnotations();
        updateToolButtonsUI();
        // Immediately pop open inline note input so user can describe this box/arrow for AI!
        openNoteEditorForAnnotation(committed);
      } else {
        renderAnnotations();
      }
    }
  });

  // Global keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (!noteEditor.classList.contains("hidden")) return;

    if (e.key === "Escape") {
      e.preventDefault();
      bridge.cancel();
      return;
    }

    if (!selection) return;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (annotations.length > 0) {
        annotations.pop();
        renderAnnotations();
        updateToolButtonsUI();
      }
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c") {
      e.preventDefault();
      void exportAndSubmit("copy");
      return;
    }

    if (!e.metaKey && !e.ctrlKey && !e.altKey) {
      if (e.key === "1") {
        activeTool = activeTool === "rect" ? "select" : "rect";
        updateToolButtonsUI();
      } else if (e.key === "2") {
        activeTool = activeTool === "arrow" ? "select" : "arrow";
        updateToolButtonsUI();
      } else if (e.key === "3") {
        activeTool = activeTool === "text" ? "select" : "text";
        updateToolButtonsUI();
      }
    }
  });

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  async function exportAndSubmit(action) {
    if (!selection || !imageDataUrl) return;

    const img = new Image();
    img.src = imageDataUrl;
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
    });

    const scaleX = (imageNaturalWidth || img.naturalWidth) / displayWidth;
    const scaleY = (imageNaturalHeight || img.naturalHeight) / displayHeight;
    const sx = Math.round(selection.x * scaleX);
    const sy = Math.round(selection.y * scaleY);
    const sw = Math.max(1, Math.round(selection.w * scaleX));
    const sh = Math.max(1, Math.round(selection.h * scaleY));

    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    const k = (scaleX + scaleY) / 2;

    for (const item of annotations) {
      ctx.save();
      if (item.kind === "rect") {
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 2.5 * k;
        ctx.shadowColor = "rgba(0,0,0,0.22)";
        ctx.shadowBlur = 4 * k;
        drawRoundedRect(
          ctx,
          item.x * scaleX,
          item.y * scaleY,
          item.w * scaleX,
          item.h * scaleY,
          4 * k,
        );
        ctx.stroke();
      } else if (item.kind === "arrow") {
        const x1 = item.x1 * scaleX;
        const y1 = item.y1 * scaleY;
        const x2 = item.x2 * scaleX;
        const y2 = item.y2 * scaleY;
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy);
        if (len >= 4) {
          const angle = Math.atan2(dy, dx);
          const headLen = Math.min(16 * k, Math.max(10 * k, len * 0.25));
          const spread = Math.PI / 6.5;

          ctx.strokeStyle = item.color;
          ctx.fillStyle = item.color;
          ctx.lineWidth = 2.8 * k;
          ctx.lineCap = "round";
          ctx.shadowColor = "rgba(0,0,0,0.22)";
          ctx.shadowBlur = 4 * k;

          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2 - Math.cos(angle) * (headLen * 0.55), y2 - Math.sin(angle) * (headLen * 0.55));
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - headLen * Math.cos(angle - spread), y2 - headLen * Math.sin(angle - spread));
          ctx.lineTo(x2 - headLen * Math.cos(angle + spread), y2 - headLen * Math.sin(angle + spread));
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.restore();

      if (item.note && item.note.trim()) {
        ctx.save();
        const anchor = getNoteAnchor(item);
        const fontSize = Math.round(12.5 * k);
        ctx.font = `500 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
        const padX = 10 * k;
        const padY = 5 * k;
        const dotR = 3.5 * k;
        const gap = 6 * k;
        const textW = ctx.measureText(item.note).width;
        const boxW = Math.min(sw - 8 * k, padX + dotR * 2 + gap + textW + padX);
        const boxH = fontSize + padY * 2 + 2 * k;
        const bx = clamp(anchor.x * scaleX, 4 * k, Math.max(4 * k, sw - boxW - 4 * k));
        const by = clamp(anchor.y * scaleY, 4 * k, Math.max(4 * k, sh - boxH - 4 * k));

        ctx.shadowColor = "rgba(15, 23, 42, 0.2)";
        ctx.shadowBlur = 12 * k;
        ctx.shadowOffsetY = 3 * k;
        ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
        drawRoundedRect(ctx, bx, by, boxW, boxH, 8 * k);
        ctx.fill();

        ctx.shadowColor = "transparent";
        ctx.strokeStyle = "rgba(15, 23, 42, 0.14)";
        ctx.lineWidth = 1 * k;
        ctx.stroke();

        ctx.fillStyle = item.color;
        ctx.beginPath();
        ctx.arc(bx + padX + dotR, by + boxH / 2, dotR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#18191B";
        ctx.textBaseline = "middle";
        ctx.fillText(item.note, bx + padX + dotR * 2 + gap, by + boxH / 2 + 0.5 * k);
        ctx.restore();
      }
    }

    const outDataUrl = canvas.toDataURL("image/png");
    bridge.submit({
      action,
      dataUrl: outDataUrl,
      width: sw,
      height: sh,
    });
  }

  bridge.onInit((payload) => {
    imageDataUrl = payload.dataUrl || "";
    imageNaturalWidth = payload.imageWidth || 0;
    imageNaturalHeight = payload.imageHeight || 0;
    displayWidth = payload.displayWidth || window.innerWidth;
    displayHeight = payload.displayHeight || window.innerHeight;
    detectedWindows = Array.isArray(payload.windows) ? payload.windows : [];
    screenImg.src = imageDataUrl;
    selection = null;
    annotations = [];
    activeTool = "select";
    updateSelectionUI();
  });
})();
