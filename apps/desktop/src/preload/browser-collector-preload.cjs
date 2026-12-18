const { ipcRenderer } = require("electron");

(() => {
  if (window.top !== window.self) return;
  const proto = window.location?.protocol;
  if (proto !== "http:" && proto !== "https:") return;

  const CHANNEL = "__loom_browser_collector__";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const IS_ZH = String(navigator.language || "")
    .toLowerCase()
    .startsWith("zh");
  const LABELS = IS_ZH
    ? {
        collectCanvasAria: "采入 DesignPod 画布",
        toCanvas: "入画布",
        toLibrary: "存资料库",
        sentCanvas: "已发入画布",
        sentLibrary: "已发入库",
        captureSection: "截区块入画布",
        saveTokens: "提样式卡",
        inspectHint: "点选任意区块截入画布 · Esc 退出",
      }
    : {
        collectCanvasAria: "Collect to DesignPod canvas",
        toCanvas: "Canvas",
        toLibrary: "Library",
        sentCanvas: "Sent to Canvas",
        sentLibrary: "Sent to Library",
        captureSection: "Crop to Canvas",
        saveTokens: "Copy Tokens",
        inspectHint: "Click any block to collect · Esc to exit",
      };

  const DESIGNPOD_LOGO_PATH =
    "M13.9 23.5C13.9 20.375 15.075 18.031 16.838 16.469C18.6 14.906 20.95 14.125 23.3 14.125C25.65 14.125 28 14.906 29.763 16.469C31.525 18.031 32.7 20.375 32.7 23.5C32.7 30 32.7 36.5 32.7 42.998C32.7 49.497 32.7 55.994 32.7 62.488C32.7 68.981 32.7 75.472 32.7 81.958C32.7 88.444 32.7 94.925 32.7 101.4C32.7 106.225 33.319 110.488 34.478 114.167C35.638 117.847 37.338 120.944 39.5 123.438C41.663 125.931 44.288 127.822 47.297 129.089C50.306 130.356 53.7 131 57.4 131C58.8 131 60.138 130.938 61.419 130.813C62.7 130.688 63.925 130.5 65.1 130.25C66.275 130 67.4 129.688 68.481 129.313C69.563 128.938 70.6 128.5 71.6 128C70.775 126.25 70.044 124.438 69.411 122.572C68.778 120.706 68.244 118.788 67.813 116.825C67.381 114.863 67.053 112.856 66.833 110.816C66.613 108.775 66.5 106.7 66.5 104.6C66.5 98.025 67.9 91.762 70.433 86.067C72.966 80.372 76.631 75.244 81.163 70.938C85.694 66.631 91.091 63.147 97.086 60.739C103.081 58.331 109.675 57 116.6 57C120.9 57 125.075 57.538 129.061 58.548C133.047 59.559 136.844 61.044 140.388 62.938C143.931 64.831 147.222 67.134 150.195 69.783C153.169 72.431 155.825 75.425 158.1 78.7C160.375 75.425 163.031 72.431 166.005 69.783C168.978 67.134 172.269 64.831 175.813 62.938C179.356 61.044 183.153 59.559 187.139 58.548C191.125 57.538 195.3 57 199.6 57C205.025 57 210.219 57.875 215.063 59.497C219.906 61.119 224.4 63.488 228.425 66.475C232.45 69.463 236.006 73.069 238.975 77.166C241.944 81.263 244.325 85.85 246 90.8C247.625 88.15 249.331 85.594 251.17 83.141C253.009 80.688 254.981 78.338 257.138 76.1C259.294 73.863 261.634 71.738 264.211 69.734C266.788 67.731 269.6 65.85 272.7 64.1C277.725 61.075 283.063 59.25 288.461 58.484C293.859 57.719 299.319 58.012 304.588 59.225C309.856 60.438 314.934 62.569 319.57 65.478C324.206 68.388 328.4 72.075 331.9 76.4C334.175 73.575 336.75 71.044 339.547 68.836C342.344 66.628 345.362 64.744 348.525 63.213C351.688 61.681 354.994 60.503 358.366 59.708C361.738 58.913 365.175 58.5 368.6 58.5C375.425 58.5 381.781 59.725 387.477 61.994C393.172 64.263 398.206 67.575 402.388 71.75C406.569 75.925 409.897 80.963 412.18 86.681C414.463 92.4 415.7 98.8 415.7 105.7C415.7 108.6 415.7 111.5 415.7 114.4C415.7 117.3 415.7 120.2 415.7 123.1C415.7 126 415.7 128.9 415.7 131.8C415.7 134.7 415.7 137.6 415.7 140.5C415.7 141.8 415.438 143.038 414.963 144.163C414.487 145.288 413.8 146.3 412.95 147.15C412.1 148 411.088 148.688 409.963 149.163C408.838 149.638 407.6 149.9 406.3 149.9C405 149.9 403.763 149.638 402.638 149.163C401.513 148.688 400.5 148 399.65 147.15C398.8 146.3 398.112 145.288 397.637 144.163C397.162 143.038 396.9 141.8 396.9 140.5C396.9 137.6 396.9 134.7 396.9 131.8C396.9 128.9 396.9 126 396.9 123.1C396.9 120.2 396.9 117.3 396.9 114.4C396.9 111.5 396.9 108.6 396.9 105.7C396.9 101.425 396.119 97.513 394.7 94.048C393.281 90.584 391.225 87.569 388.675 85.088C386.125 82.606 383.081 80.659 379.688 79.333C376.294 78.006 372.55 77.3 368.6 77.3C364.725 77.3 361.069 77.975 357.764 79.244C354.459 80.513 351.506 82.375 349.038 84.75C346.569 87.125 344.584 90.013 343.217 93.331C341.85 96.65 341.1 100.4 341.1 104.5C341.1 107.475 341.1 110.456 341.1 113.441C341.1 116.425 341.1 119.413 341.1 122.4C341.1 125.388 341.1 128.375 341.1 131.359C341.1 134.344 341.1 137.325 341.1 140.3C341.1 141.6 340.838 142.838 340.363 143.962C339.888 145.087 339.2 146.1 338.35 146.95C337.5 147.8 336.487 148.487 335.362 148.962C334.237 149.438 333 149.7 331.7 149.7C330.4 149.7 329.163 149.438 328.038 148.962C326.913 148.487 325.9 147.8 325.05 146.95C324.2 146.1 323.513 145.087 323.038 143.962C322.563 142.838 322.3 141.6 322.3 140.3C322.3 137.15 322.3 133.994 322.3 130.834C322.3 127.675 322.3 124.512 322.3 121.35C322.3 118.188 322.3 115.025 322.3 111.866C322.3 108.706 322.3 105.55 322.3 102.4C322.3 96.55 320.931 91.538 318.602 87.48C316.272 83.422 312.981 80.319 309.138 78.288C305.294 76.256 300.897 75.297 296.355 75.527C291.813 75.756 287.125 77.175 282.7 79.9C278.275 82.675 274.231 86.506 270.402 90.944C266.572 95.381 262.956 100.425 259.388 105.625C255.819 110.825 252.297 116.181 248.655 121.244C245.013 126.306 241.25 131.075 237.2 135.1C234.575 137.85 231.85 140.294 229.005 142.413C226.159 144.531 223.194 146.325 220.087 147.775C216.981 149.225 213.734 150.331 210.327 151.075C206.919 151.819 203.35 152.2 199.6 152.2C195.3 152.2 191.125 151.663 187.139 150.652C183.153 149.641 179.356 148.156 175.813 146.263C172.269 144.369 168.978 142.066 166.005 139.417C163.031 136.769 160.375 133.775 158.1 130.5C155.825 133.775 153.169 136.769 150.195 139.417C147.222 142.066 143.931 144.369 140.388 146.263C136.844 148.156 133.047 149.641 129.061 150.652C125.075 151.663 120.9 152.2 116.6 152.2C113.325 152.2 110.113 151.9 106.995 151.327C103.878 150.753 100.856 149.906 97.963 148.813C95.069 147.719 92.303 146.378 89.698 144.817C87.094 143.256 84.65 141.475 82.4 139.5C80.65 141.2 78.856 142.694 76.989 143.978C75.122 145.263 73.181 146.338 71.138 147.2C69.094 148.063 66.947 148.713 64.667 149.147C62.388 149.581 59.975 149.8 57.4 149.8C50.875 149.8 44.894 148.575 39.592 146.288C34.291 144 29.669 140.65 25.863 136.4C22.056 132.15 19.066 127 17.027 121.113C14.988 115.225 13.9 108.6 13.9 101.4C13.9 94.9 13.9 88.406 13.9 81.916C13.9 75.425 13.9 68.938 13.9 62.45C13.9 55.963 13.9 49.475 13.9 42.984C13.9 36.494 13.9 30 13.9 23.5ZM147.9 104.6C147.9 120.506 133.887 133.4 116.6 133.4C99.313 133.4 85.3 120.506 85.3 104.6C85.3 88.694 99.313 75.8 116.6 75.8C133.887 75.8 147.9 88.694 147.9 104.6ZM231.2 104.6C231.2 120.506 217.052 133.4 199.6 133.4C182.148 133.4 168 120.506 168 104.6C168 88.694 182.148 75.8 199.6 75.8C217.052 75.8 231.2 88.694 231.2 104.6Z";

  function createLogoSvg() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 430 166");
    svg.setAttribute("class", "loom-logo");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "DesignPod");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("fill", "currentColor");
    path.setAttribute("fill-rule", "evenodd");
    path.setAttribute("d", DESIGNPOD_LOGO_PATH);
    svg.appendChild(path);
    return svg;
  }

  function createIconSvg(kind) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "loom-ico");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", kind === "check" ? "2" : "1.6");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    if (kind === "canvas") {
      const rect = document.createElementNS(SVG_NS, "rect");
      rect.setAttribute("x", "2.5");
      rect.setAttribute("y", "2.5");
      rect.setAttribute("width", "11");
      rect.setAttribute("height", "11");
      rect.setAttribute("rx", "2.4");
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", "M8 5.4v5.2M5.4 8h5.2");
      svg.append(rect, path);
    } else if (kind === "library") {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute(
        "d",
        "M4 2.5h8a1.5 1.5 0 0 1 1.5 1.5v9.6l-5.5-3.2-5.5 3.2V4A1.5 1.5 0 0 1 4 2.5Z",
      );
      svg.appendChild(path);
    } else {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", "m3.5 8.3 3 3 6-6.2");
      svg.appendChild(path);
    }
    return svg;
  }

  function appendIconLabel(parent, iconKind, labelText, spanClass) {
    const span = document.createElement("span");
    if (spanClass) span.className = spanClass;
    span.textContent = labelText;
    parent.append(createIconSvg(iconKind), span);
  }

  const BADGE_INSET = 10;
  const BADGE_RESERVED_WIDTH = 218;
  const BADGE_HEIGHT = 32;
  const BADGE_HOVER_PAD = 14;

  let host = null;
  let shadow = null;
  let imageBadge = null;
  let selectionBar = null;
  let savedPill = null;
  let inspectorBox = null;
  let inspectorHud = null;
  let inspectorActions = null;
  let inspectorBanner = null;
  let aiBox = null;
  let aiCursor = null;
  let aiRipple = null;
  let aiTag = null;
  let lastAiRippleSeq = -1;
  let inspectorMode = false;
  let inspectedEl = null;
  let pinnedInspectedEl = null;

  let activeImageData = null;
  let activeImageRect = null;
  let activeSelectionData = null;
  let hoverPillActive = false;
  let isSavedState = false;
  let hideImageTimer = null;
  let savedResetTimer = null;
  let moveScheduled = false;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let selectionTimer = null;

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function pointInRect(x, y, rect, pad = 0) {
    if (!rect) return false;
    return (
      x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad
    );
  }

  function isValidImageUrl(raw) {
    if (!raw || typeof raw !== "string") return false;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("data:image/svg") || trimmed.startsWith("blob:")) {
      return false;
    }
    return /^https?:\/\//i.test(trimmed) || trimmed.startsWith("data:image/");
  }

  function resolveUrl(raw) {
    try {
      return new URL(raw, window.location.href).toString();
    } catch {
      return raw;
    }
  }

  function isEligibleImageElement(img) {
    if (!img || img.tagName !== "IMG") return null;
    const rect = img.getBoundingClientRect();
    if (rect.width < 96 || rect.height < 96) return null;
    const cs = window.getComputedStyle(img);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return null;
    const src = resolveUrl(
      img.currentSrc ||
        img.src ||
        img.getAttribute("data-src") ||
        img.getAttribute("data-original") ||
        "",
    );
    if (!isValidImageUrl(src)) return null;
    return {
      imageUrl: src,
      title: (img.alt || img.title || document.title || "").trim().slice(0, 80),
      rect,
    };
  }

  function findHoveredImage(clientX, clientY) {
    const startEl = document.elementFromPoint(clientX, clientY);
    if (startEl && startEl !== host) {
      let el = startEl;
      for (let depth = 0; el && depth < 5; depth += 1, el = el.parentElement) {
        if (el.tagName === "IMG") {
          const direct = isEligibleImageElement(el);
          if (direct) return direct;
        }
        const cs = window.getComputedStyle(el);
        const bg = cs.backgroundImage;
        if (bg && bg !== "none" && bg.includes("url(")) {
          const match = /url\(["']?([^"')]+)["']?\)/i.exec(bg);
          if (match && match[1]) {
            const src = resolveUrl(match[1]);
            if (isValidImageUrl(src)) {
              const rect = el.getBoundingClientRect();
              if (
                rect.width >= 120 &&
                rect.height >= 120 &&
                cs.visibility !== "hidden" &&
                cs.opacity !== "0"
              ) {
                return {
                  imageUrl: src,
                  title: (el.getAttribute("aria-label") || document.title || "")
                    .trim()
                    .slice(0, 80),
                  rect,
                };
              }
            }
          }
        }
      }
    }

    if (typeof document.elementsFromPoint === "function") {
      const stack = document.elementsFromPoint(clientX, clientY);
      for (let i = 0; i < stack.length && i < 12; i += 1) {
        const node = stack[i];
        if (!node || node === host) continue;
        if (node.tagName === "IMG") {
          const info = isEligibleImageElement(node);
          if (info) return info;
        }
      }
    }
    return null;
  }

  function isEditableTarget(node) {
    const el = node && node.nodeType === 3 ? node.parentElement : node;
    if (!el || typeof el.closest !== "function") return false;
    return Boolean(el.isContentEditable || el.closest("input, textarea, [contenteditable]"));
  }

  function positionImageBadge(rect) {
    if (!imageBadge || !rect) return;
    const maxLeft = Math.max(8, window.innerWidth - BADGE_RESERVED_WIDTH - 8);
    const maxTop = Math.max(8, window.innerHeight - BADGE_HEIGHT - 8);
    const rawLeft = rect.left + BADGE_INSET;
    const rawTop = rect.top + BADGE_INSET;
    const left = clamp(rawLeft, 8, maxLeft);
    const top = clamp(rawTop, 8, maxTop);
    imageBadge.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }

  function hideImageBarSoon(delay = 160) {
    if (hideImageTimer !== null) window.clearTimeout(hideImageTimer);
    hideImageTimer = window.setTimeout(() => {
      hideImageTimer = null;
      if (hoverPillActive || isSavedState || !imageBadge) return;
      imageBadge.style.display = "none";
      delete imageBadge.dataset.expanded;
      activeImageData = null;
      activeImageRect = null;
    }, delay);
  }

  function showImageBar(info) {
    ensureMounted();
    if (!imageBadge) return;
    if (hideImageTimer !== null) {
      window.clearTimeout(hideImageTimer);
      hideImageTimer = null;
    }
    activeImageData = info;
    activeImageRect = info.rect;
    positionImageBadge(info.rect);
    imageBadge.style.display = "inline-flex";
  }

  function flashBadgeSaved(labelText) {
    if (!imageBadge || !savedPill) return;
    if (savedResetTimer !== null) window.clearTimeout(savedResetTimer);
    if (hideImageTimer !== null) {
      window.clearTimeout(hideImageTimer);
      hideImageTimer = null;
    }
    isSavedState = true;
    imageBadge.dataset.saved = "true";
    const span = savedPill.querySelector(".loom-saved-text");
    if (span) span.textContent = labelText;
    savedResetTimer = window.setTimeout(() => {
      savedResetTimer = null;
      isSavedState = false;
      if (!imageBadge) return;
      delete imageBadge.dataset.saved;
      if (!hoverPillActive && !pointInRect(lastPointerX, lastPointerY, activeImageRect, 0)) {
        imageBadge.style.display = "none";
        delete imageBadge.dataset.expanded;
        activeImageData = null;
        activeImageRect = null;
      }
    }, 1200);
  }

  function sendImageCollect(target, feedbackText) {
    if (!activeImageData) return;
    ipcRenderer.send(CHANNEL, {
      kind: "image",
      target,
      imageUrl: activeImageData.imageUrl,
      title: activeImageData.title,
      pageUrl: window.location.href,
      pageTitle: document.title || window.location.hostname,
    });
    flashBadgeSaved(feedbackText);
  }

  function hideSelectionBar() {
    if (selectionBar) {
      selectionBar.style.display = "none";
    }
    activeSelectionData = null;
  }

  function showSelectionBar(info) {
    ensureMounted();
    if (!selectionBar) return;
    activeSelectionData = info;
    selectionBar.style.visibility = "hidden";
    selectionBar.style.display = "inline-flex";
    const barWidth = selectionBar.offsetWidth || 204;
    const barHeight = selectionBar.offsetHeight || 34;
    const centerLeft = info.rect.left + info.rect.width / 2 - barWidth / 2;
    const left = clamp(centerLeft, 8, Math.max(8, window.innerWidth - barWidth - 8));
    const preferAbove = info.rect.top - barHeight - 10;
    const top =
      preferAbove >= 8
        ? preferAbove
        : clamp(info.rect.bottom + 10, 8, Math.max(8, window.innerHeight - barHeight - 8));
    selectionBar.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
    selectionBar.style.visibility = "visible";
  }

  function pointerWithinActiveZone() {
    if (pointInRect(lastPointerX, lastPointerY, activeImageRect, 0)) return true;
    if (imageBadge && imageBadge.style.display !== "none") {
      if (
        pointInRect(lastPointerX, lastPointerY, imageBadge.getBoundingClientRect(), BADGE_HOVER_PAD)
      ) {
        return true;
      }
    }
    return false;
  }

  function ensureMounted() {
    if (host && document.documentElement.contains(host)) return;
    const container = document.body || document.documentElement;
    if (!container) return;

    host = document.createElement("div");
    host.id = "__loom_collector_host__";
    host.style.cssText =
      "all:initial;position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147483647;";

    shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; font-size: 14px; line-height: 1; }
      *, *::before, *::after { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif; }
      @keyframes loom-pop { from { opacity: 0; } to { opacity: 1; } }
      .loom-surface { position: fixed; top: 0; left: 0; display: none; align-items: center; background: rgba(255,255,255,0.92); border: 1px solid rgba(255,255,255,0.86); color: #141518; backdrop-filter: blur(14px) saturate(1.5); -webkit-backdrop-filter: blur(14px) saturate(1.5); box-shadow: 0 0 0 0.5px rgba(20,21,24,0.10), 0 4px 12px rgba(20,21,24,0.10), 0 10px 24px rgba(20,21,24,0.08); pointer-events: auto; user-select: none; animation: loom-pop 140ms cubic-bezier(0.23,1,0.32,1); }
      .loom-img-badge { height: 32px; border-radius: 10px; padding: 3px 4px; gap: 0; z-index: 2147483647; transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, box-shadow 140ms ease; }
      .loom-img-badge::before { content: ""; position: absolute; inset: -8px; pointer-events: auto; }
      .loom-img-badge > * { position: relative; z-index: 1; }
      .loom-brand-btn { appearance: none; border: 0; background: transparent; color: #141518; display: inline-flex; align-items: center; justify-content: center; height: 24px; padding: 0 6px; border-radius: 7px; cursor: pointer; flex: none; transition: background-color 120ms ease, transform 120ms ease; }
      .loom-brand-btn:hover { background: rgba(20,21,24,0.06); }
      .loom-brand-btn:active { transform: scale(0.96); }
      .loom-logo { display: block; width: 38px; height: 15px; }
      .loom-actions { display: inline-flex; align-items: center; max-width: 0; opacity: 0; margin-left: 0; overflow: hidden; white-space: nowrap; pointer-events: none; transition: max-width 200ms cubic-bezier(0.23,1,0.32,1), margin-left 200ms cubic-bezier(0.23,1,0.32,1), opacity 140ms cubic-bezier(0.23,1,0.32,1); }
      .loom-img-badge:hover .loom-actions, .loom-img-badge:focus-within .loom-actions, .loom-img-badge[data-expanded="true"] .loom-actions { max-width: 176px; opacity: 1; margin-left: 2px; pointer-events: auto; }
      .loom-divider { width: 1px; height: 14px; background: rgba(20,21,24,0.10); margin: 0 3px; flex: none; }
      .loom-chip-group { display: inline-flex; align-items: center; gap: 3px; }
      .loom-btn { appearance: none; border: 0; display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 24px; padding: 0 8px; border-radius: 7px; font-size: 11.5px; font-weight: 500; line-height: 1; letter-spacing: -0.01em; cursor: pointer; white-space: nowrap; flex: none; transition: background-color 120ms ease-out, color 120ms ease-out, transform 120ms ease-out; }
      .loom-btn:active { transform: scale(0.97); }
      .loom-btn:focus-visible, .loom-brand-btn:focus-visible { outline: 1.5px solid #141518; outline-offset: 1px; }
      .loom-btn-primary { background: #141518; color: #ffffff; }
      .loom-btn-primary:hover { background: #26282e; }
      .loom-btn-secondary { background: transparent; color: #141518; }
      .loom-btn-secondary:hover { background: rgba(20,21,24,0.07); }
      .loom-ico { width: 12px; height: 12px; flex: none; display: block; }
      .loom-saved-pill { display: none; align-items: center; gap: 4px; height: 24px; padding: 0 8px; font-size: 11.5px; font-weight: 500; line-height: 1; white-space: nowrap; }
      .loom-img-badge[data-saved="true"] { background: #2e9e5b; border-color: rgba(46,158,91,0.9); color: #ffffff; }
      .loom-img-badge[data-saved="true"] .loom-brand-btn, .loom-img-badge[data-saved="true"] .loom-actions { display: none; }
      .loom-img-badge[data-saved="true"] .loom-saved-pill { display: inline-flex; }
      .loom-sel-bar { height: 34px; border-radius: 11px; padding: 4px 5px 4px 9px; gap: 2px; z-index: 2147483647; }
      .loom-sel-mark { display: inline-flex; align-items: center; color: #141518; flex: none; }
      .loom-sel-mark .loom-logo { width: 34px; height: 14px; }
      .loom-sel-bar .loom-divider { margin: 0 5px 0 6px; }
      .loom-inspect-box { position: fixed; display: none; pointer-events: none; box-sizing: border-box; border: 1.5px solid #141518; background: rgba(20,21,24,0.06); box-shadow: 0 0 0 1px rgba(255,255,255,0.9); border-radius: 4px; z-index: 2147483645; }
      .loom-inspect-hud { position: fixed; display: none; pointer-events: none; max-width: 360px; padding: 4px 8px; border-radius: 7px; background: rgba(20,21,24,0.92); color: #ffffff; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; box-shadow: 0 6px 18px rgba(0,0,0,0.2); z-index: 2147483646; }
      .loom-inspect-actions { height: 34px; border-radius: 11px; padding: 4px 6px; gap: 4px; z-index: 2147483647; }
      .loom-inspect-banner { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); display: none; align-items: center; gap: 8px; height: 30px; padding: 0 12px; border-radius: 999px; background: rgba(20,21,24,0.9); color: #ffffff; font-size: 11.5px; font-weight: 500; pointer-events: none; box-shadow: 0 6px 20px rgba(0,0,0,0.18); z-index: 2147483647; }
      .loom-ai-box { position: fixed; display: none; pointer-events: none; box-sizing: border-box; border: 1.5px solid #141518; background: rgba(20,21,24,0.08); box-shadow: 0 0 0 1.5px rgba(255,255,255,0.88), 0 6px 18px rgba(20,21,24,0.12); border-radius: 6px; transition: left 150ms cubic-bezier(0.22,1,0.36,1), top 150ms cubic-bezier(0.22,1,0.36,1), width 150ms cubic-bezier(0.22,1,0.36,1), height 150ms cubic-bezier(0.22,1,0.36,1); z-index: 2147483644; }
      .loom-ai-cursor { position: fixed; display: none; pointer-events: none; transform: translate(-4px, -3px); transition: left 170ms cubic-bezier(0.22,1,0.36,1), top 170ms cubic-bezier(0.22,1,0.36,1); z-index: 2147483647; }
      .loom-ai-pointer { display: block; width: 26px; height: 26px; filter: drop-shadow(0 3px 8px rgba(0,0,0,0.28)); }
      .loom-ai-ripple { position: absolute; left: 4px; top: 3px; width: 12px; height: 12px; margin: -6px 0 0 -6px; border-radius: 999px; border: 2px solid #141518; box-shadow: 0 0 0 1.5px rgba(255,255,255,0.9); opacity: 0; pointer-events: none; }
      .loom-ai-ripple.is-pulse { animation: loomAiRipple 480ms cubic-bezier(0.16,1,0.3,1) forwards; }
      @keyframes loomAiRipple { 0% { transform: scale(0.5); opacity: 0.95; } 100% { transform: scale(3.4); opacity: 0; } }
      .loom-ai-tag { position: absolute; left: 18px; top: 18px; padding: 3px 8px; border-radius: 999px; background: rgba(20,21,24,0.92); color: #ffffff; border: 1px solid rgba(255,255,255,0.2); font-size: 11px; font-weight: 500; line-height: 1.25; white-space: nowrap; max-width: 200px; overflow: hidden; text-overflow: ellipsis; box-shadow: 0 6px 16px rgba(0,0,0,0.22); }
      .loom-ai-tag.is-flip-x { left: auto; right: 12px; }
      .loom-ai-tag.is-flip-y { top: auto; bottom: 22px; }
      @media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
    `;

    imageBadge = document.createElement("div");
    imageBadge.className = "loom-surface loom-img-badge";
    imageBadge.addEventListener("pointerenter", () => {
      hoverPillActive = true;
      imageBadge.dataset.expanded = "true";
      if (hideImageTimer !== null) {
        window.clearTimeout(hideImageTimer);
        hideImageTimer = null;
      }
    });
    imageBadge.addEventListener("pointerleave", () => {
      hoverPillActive = false;
      delete imageBadge.dataset.expanded;
      if (!isSavedState && !pointInRect(lastPointerX, lastPointerY, activeImageRect, 0)) {
        hideImageBarSoon(140);
      }
    });

    const brandBtn = document.createElement("button");
    brandBtn.type = "button";
    brandBtn.className = "loom-brand-btn";
    brandBtn.setAttribute("aria-label", LABELS.collectCanvasAria);
    brandBtn.appendChild(createLogoSvg());
    brandBtn.addEventListener("mousedown", (event) => event.preventDefault());
    brandBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      sendImageCollect("canvas", LABELS.sentCanvas);
    });

    const actionsWrap = document.createElement("div");
    actionsWrap.className = "loom-actions";

    const badgeDivider = document.createElement("span");
    badgeDivider.className = "loom-divider";
    badgeDivider.setAttribute("aria-hidden", "true");

    const chipGroup = document.createElement("div");
    chipGroup.className = "loom-chip-group";

    const imgCanvasBtn = document.createElement("button");
    imgCanvasBtn.type = "button";
    imgCanvasBtn.className = "loom-btn loom-btn-primary";
    appendIconLabel(imgCanvasBtn, "canvas", LABELS.toCanvas);
    imgCanvasBtn.addEventListener("mousedown", (event) => event.preventDefault());
    imgCanvasBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      sendImageCollect("canvas", LABELS.sentCanvas);
    });

    const imgLibraryBtn = document.createElement("button");
    imgLibraryBtn.type = "button";
    imgLibraryBtn.className = "loom-btn loom-btn-secondary";
    appendIconLabel(imgLibraryBtn, "library", LABELS.toLibrary);
    imgLibraryBtn.addEventListener("mousedown", (event) => event.preventDefault());
    imgLibraryBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      sendImageCollect("library", LABELS.sentLibrary);
    });

    chipGroup.append(imgCanvasBtn, imgLibraryBtn);
    actionsWrap.append(badgeDivider, chipGroup);

    savedPill = document.createElement("div");
    savedPill.className = "loom-saved-pill";
    appendIconLabel(savedPill, "check", LABELS.sentCanvas, "loom-saved-text");

    imageBadge.append(brandBtn, actionsWrap, savedPill);

    selectionBar = document.createElement("div");
    selectionBar.className = "loom-surface loom-sel-bar";

    const selMark = document.createElement("span");
    selMark.className = "loom-sel-mark";
    selMark.setAttribute("aria-hidden", "true");
    selMark.appendChild(createLogoSvg());

    const selDivider = document.createElement("span");
    selDivider.className = "loom-divider";
    selDivider.setAttribute("aria-hidden", "true");

    const selGroup = document.createElement("div");
    selGroup.className = "loom-chip-group";

    const selLibraryBtn = document.createElement("button");
    selLibraryBtn.type = "button";
    selLibraryBtn.className = "loom-btn loom-btn-primary";
    appendIconLabel(selLibraryBtn, "library", LABELS.toLibrary);
    selLibraryBtn.addEventListener("mousedown", (event) => {
      event.preventDefault();
    });
    selLibraryBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!activeSelectionData) return;
      ipcRenderer.send(CHANNEL, {
        kind: "selection",
        target: "library",
        text: activeSelectionData.text,
        title: activeSelectionData.title,
        pageUrl: window.location.href,
        pageTitle: document.title || window.location.hostname,
      });
      hideSelectionBar();
    });

    const selCanvasBtn = document.createElement("button");
    selCanvasBtn.type = "button";
    selCanvasBtn.className = "loom-btn loom-btn-secondary";
    appendIconLabel(selCanvasBtn, "canvas", LABELS.toCanvas);
    selCanvasBtn.addEventListener("mousedown", (event) => {
      event.preventDefault();
    });
    selCanvasBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!activeSelectionData) return;
      ipcRenderer.send(CHANNEL, {
        kind: "selection",
        target: "canvas",
        text: activeSelectionData.text,
        title: activeSelectionData.title,
        pageUrl: window.location.href,
        pageTitle: document.title || window.location.hostname,
      });
      hideSelectionBar();
    });

    selGroup.append(selLibraryBtn, selCanvasBtn);
    selectionBar.append(selMark, selDivider, selGroup);

    inspectorBox = document.createElement("div");
    inspectorBox.className = "loom-inspect-box";
    inspectorHud = document.createElement("div");
    inspectorHud.className = "loom-inspect-hud";
    inspectorBanner = document.createElement("div");
    inspectorBanner.className = "loom-inspect-banner";
    inspectorBanner.textContent = LABELS.inspectHint;

    inspectorActions = document.createElement("div");
    inspectorActions.className = "loom-surface loom-inspect-actions";
    const cropSectionBtn = document.createElement("button");
    cropSectionBtn.type = "button";
    cropSectionBtn.className = "loom-btn loom-btn-primary";
    appendIconLabel(cropSectionBtn, "canvas", LABELS.captureSection);
    cropSectionBtn.addEventListener("mousedown", (event) => event.preventDefault());
    cropSectionBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      captureInspectedSection();
    });
    const tokenBtn = document.createElement("button");
    tokenBtn.type = "button";
    tokenBtn.className = "loom-btn loom-btn-secondary";
    appendIconLabel(tokenBtn, "library", LABELS.saveTokens);
    tokenBtn.addEventListener("mousedown", (event) => event.preventDefault());
    tokenBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      collectInspectedTokens();
    });
    inspectorActions.append(cropSectionBtn, tokenBtn);

    aiBox = document.createElement("div");
    aiBox.className = "loom-ai-box";
    aiCursor = document.createElement("div");
    aiCursor.className = "loom-ai-cursor";
    aiRipple = document.createElement("span");
    aiRipple.className = "loom-ai-ripple";
    const ptrSvg = document.createElementNS(SVG_NS, "svg");
    ptrSvg.setAttribute("class", "loom-ai-pointer");
    ptrSvg.setAttribute("viewBox", "0 0 24 24");
    ptrSvg.setAttribute("fill", "none");
    const ptrPath = document.createElementNS(SVG_NS, "path");
    ptrPath.setAttribute("d", "M4.5 3.5L19.5 11.4L12.6 13.4L10.3 20.1L4.5 3.5Z");
    ptrPath.setAttribute("fill", "#141518");
    ptrPath.setAttribute("stroke", "#FFFFFF");
    ptrPath.setAttribute("stroke-width", "2.2");
    ptrPath.setAttribute("stroke-linejoin", "round");
    ptrSvg.appendChild(ptrPath);
    aiTag = document.createElement("span");
    aiTag.className = "loom-ai-tag";
    aiCursor.append(aiRipple, ptrSvg, aiTag);

    shadow.append(
      style,
      imageBadge,
      selectionBar,
      inspectorBox,
      inspectorHud,
      inspectorActions,
      inspectorBanner,
      aiBox,
      aiCursor,
    );
    container.appendChild(host);
  }

  function rgbToHexShort(raw) {
    if (!raw || raw === "transparent") return "";
    const m = raw.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (!m) return "";
    if (m[4] !== undefined && parseFloat(m[4]) < 0.15) return "";
    return (
      "#" +
      [m[1], m[2], m[3]]
        .map((v) =>
          Math.min(255, Math.max(0, parseInt(v, 10)))
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")
        .toUpperCase()
    );
  }

  function hideInspectorUi() {
    if (inspectorBox) inspectorBox.style.display = "none";
    if (inspectorHud) inspectorHud.style.display = "none";
    if (inspectorActions) inspectorActions.style.display = "none";
  }

  function setInspectorMode(enabled) {
    inspectorMode = Boolean(enabled);
    inspectedEl = null;
    pinnedInspectedEl = null;
    if (inspectorMode) {
      ensureMounted();
      if (imageBadge) imageBadge.style.display = "none";
      hideSelectionBar();
      if (inspectorBanner) inspectorBanner.style.display = "inline-flex";
    } else {
      hideInspectorUi();
      if (inspectorBanner) inspectorBanner.style.display = "none";
    }
  }

  function describeInspectedElement(el) {
    const rect = el.getBoundingClientRect();
    const st = window.getComputedStyle(el);
    const tag = el.tagName.toLowerCase();
    const font = (st.fontFamily || "").split(",")[0]?.replace(/["']/g, "").trim() || "";
    const size = Math.round(parseFloat(st.fontSize || "14") || 14);
    const weight = st.fontWeight || "400";
    const bg = rgbToHexShort(st.backgroundColor);
    const fg = rgbToHexShort(st.color);
    const radius =
      st.borderRadius && st.borderRadius !== "0px" ? st.borderRadius.split(" ")[0] : "";
    const pad = st.paddingTop && st.paddingTop !== "0px" ? st.paddingTop : "";
    const heading = el.querySelector?.("h1,h2,h3")?.textContent?.trim() || "";
    const label = (heading || el.getAttribute("aria-label") || el.id || tag).slice(0, 36);
    const summary = [
      `${tag} ${Math.round(rect.width)}×${Math.round(rect.height)}`,
      font ? `${font} ${size}px/${weight}` : "",
      bg ? `bg ${bg}` : "",
      fg ? `fg ${fg}` : "",
      radius ? `r ${radius}` : "",
      pad ? `p ${pad}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return { rect, tag, label, font, size, weight, bg, fg, radius, pad, st, summary };
  }

  function renderInspectorHighlight(el, showActions) {
    ensureMounted();
    if (!el || !inspectorBox || !inspectorHud) return;
    const info = describeInspectedElement(el);
    const r = info.rect;
    if (r.width < 8 || r.height < 8) return;
    inspectorBox.style.left = `${Math.round(r.left)}px`;
    inspectorBox.style.top = `${Math.round(r.top)}px`;
    inspectorBox.style.width = `${Math.round(r.width)}px`;
    inspectorBox.style.height = `${Math.round(r.height)}px`;
    inspectorBox.style.display = "block";

    inspectorHud.textContent = info.summary;
    inspectorHud.style.display = "block";
    const hudLeft = clamp(Math.round(r.left), 8, Math.max(8, window.innerWidth - 368));
    const hudTop = r.top >= 34 ? Math.round(r.top - 28) : Math.round(r.bottom + 6);
    inspectorHud.style.left = `${hudLeft}px`;
    inspectorHud.style.top = `${clamp(hudTop, 8, Math.max(8, window.innerHeight - 32))}px`;

    if (inspectorActions) {
      if (showActions) {
        inspectorActions.style.display = "inline-flex";
        const actTop = r.bottom + 46 <= window.innerHeight ? r.bottom + 8 : Math.max(46, r.top + 8);
        inspectorActions.style.left = `${clamp(Math.round(r.left), 8, Math.max(8, window.innerWidth - 260))}px`;
        inspectorActions.style.top = `${Math.round(actTop)}px`;
      } else {
        inspectorActions.style.display = "none";
      }
    }
  }

  function captureInspectedSection() {
    const el = pinnedInspectedEl || inspectedEl;
    if (!el) return;
    const info = describeInspectedElement(el);
    const clip = {
      x: Math.max(0, Math.floor(info.rect.left + window.scrollX)),
      y: Math.max(0, Math.floor(info.rect.top + window.scrollY)),
      width: Math.max(8, Math.ceil(info.rect.width)),
      height: Math.max(8, Math.ceil(info.rect.height)),
    };
    setInspectorMode(false);
    // Wait one animation frame so the highlight overlay is fully hidden before CDP screenshot.
    window.requestAnimationFrame(() => {
      ipcRenderer.send(CHANNEL, {
        kind: "section",
        target: "canvas",
        clip,
        title: info.label || document.title || "Section",
        pageUrl: window.location.href,
        pageTitle: document.title || window.location.hostname,
      });
    });
  }

  function collectInspectedTokens() {
    const el = pinnedInspectedEl || inspectedEl;
    if (!el) return;
    const info = describeInspectedElement(el);
    const lines = [
      `# ${info.label} (${info.tag})`,
      "",
      `Source: ${window.location.href}`,
      `- Size: ${Math.round(info.rect.width)} × ${Math.round(info.rect.height)} px`,
      info.font ? `- Typography: ${info.font} ${info.size}px / ${info.weight}` : "",
      info.bg ? `- Background: \`${info.bg}\`` : "",
      info.fg ? `- Text Color: \`${info.fg}\`` : "",
      info.radius ? `- Border Radius: ${info.radius}` : "",
      info.pad ? `- Padding: ${info.st.padding}` : "",
      info.st.boxShadow && info.st.boxShadow !== "none" ? `- Shadow: ${info.st.boxShadow}` : "",
    ].filter(Boolean);
    setInspectorMode(false);
    ipcRenderer.send(CHANNEL, {
      kind: "design-token",
      target: "canvas",
      title: `${info.label} · Tokens`,
      text: lines.join("\n"),
      pageUrl: window.location.href,
      pageTitle: document.title || window.location.hostname,
    });
  }

  ipcRenderer.on("__loom_browser_inspector_mode__", (_event, payload) => {
    setInspectorMode(Boolean(payload && payload.enabled));
  });

  function updateHoverFromPoint() {
    moveScheduled = false;
    if (inspectorMode) {
      if (pinnedInspectedEl) return;
      const el = document.elementFromPoint(lastPointerX, lastPointerY);
      if (!el || el === host || host?.contains(el) || el === document.documentElement) return;
      inspectedEl = el;
      renderInspectorHighlight(el, false);
      return;
    }
    if (isSavedState || hoverPillActive) return;
    if (
      imageBadge &&
      imageBadge.style.display !== "none" &&
      pointInRect(lastPointerX, lastPointerY, imageBadge.getBoundingClientRect(), BADGE_HOVER_PAD)
    ) {
      if (hideImageTimer !== null) {
        window.clearTimeout(hideImageTimer);
        hideImageTimer = null;
      }
      return;
    }
    const info = findHoveredImage(lastPointerX, lastPointerY);
    if (info) {
      showImageBar(info);
    } else if (!pointerWithinActiveZone()) {
      hideImageBarSoon(140);
    }
  }

  function inspectSelectionSoon() {
    if (selectionTimer !== null) window.clearTimeout(selectionTimer);
    selectionTimer = window.setTimeout(() => {
      selectionTimer = null;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        hideSelectionBar();
        return;
      }
      const text = sel.toString().trim();
      if (text.length < 4) {
        hideSelectionBar();
        return;
      }
      if (isEditableTarget(sel.anchorNode) || isEditableTarget(sel.focusNode)) {
        hideSelectionBar();
        return;
      }
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width < 4 && rect.height < 4)) {
        hideSelectionBar();
        return;
      }
      showSelectionBar({
        text: text.slice(0, 12000),
        title: text.replace(/\s+/g, " ").slice(0, 32),
        rect,
      });
    }, 60);
  }

  document.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType === "touch") return;
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      if (moveScheduled) return;
      moveScheduled = true;
      window.setTimeout(updateHoverFromPoint, 65);
    },
    { passive: true, capture: true },
  );

  const onLeaveViewport = () => {
    hoverPillActive = false;
    if (imageBadge) delete imageBadge.dataset.expanded;
    if (!isSavedState) hideImageBarSoon(80);
  };
  if (document.documentElement) {
    document.documentElement.addEventListener("pointerleave", onLeaveViewport);
  } else {
    document.addEventListener("mouseleave", onLeaveViewport);
  }

  document.addEventListener("mouseup", inspectSelectionSoon, { passive: true });
  document.addEventListener("keyup", inspectSelectionSoon, { passive: true });

  document.addEventListener(
    "click",
    (event) => {
      if (!inspectorMode) return;
      if (event.target === host || host?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      const target = inspectedEl || document.elementFromPoint(event.clientX, event.clientY);
      if (!target || target === host) return;
      pinnedInspectedEl = target;
      renderInspectorHighlight(target, true);
    },
    true,
  );

  document.addEventListener(
    "keydown",
    (event) => {
      if (!inspectorMode || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setInspectorMode(false);
      ipcRenderer.send(CHANNEL, { kind: "inspector-exit" });
    },
    true,
  );

  document.addEventListener(
    "mousedown",
    (event) => {
      if (event.target !== host) {
        hideSelectionBar();
      }
    },
    true,
  );

  function aiGestureText(gesture) {
    if (gesture === "click") return IS_ZH ? "AI 点击" : "AI Click";
    if (gesture === "type") return IS_ZH ? "AI 输入" : "AI Type";
    if (gesture === "scroll") return IS_ZH ? "AI 滚动" : "AI Scroll";
    if (gesture === "scan") return IS_ZH ? "AI 查看" : "AI Inspect";
    return IS_ZH ? "AI 移动" : "AI Move";
  }

  function renderAiCursor(payload) {
    const cur = payload?.active ? payload.cursor : null;
    if (!cur || typeof cur.x !== "number" || typeof cur.y !== "number") {
      if (aiBox) aiBox.style.display = "none";
      if (aiCursor) aiCursor.style.display = "none";
      return;
    }
    ensureMounted();
    if (!aiCursor || !aiBox || !aiTag || !aiRipple) return;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const x = clamp(Math.round(cur.x), 4, Math.max(4, vw - 4));
    const y = clamp(Math.round(cur.y), 4, Math.max(4, vh - 4));
    if (cur.targetBox && cur.targetBox.width > 0 && cur.targetBox.height > 0) {
      aiBox.style.left = `${Math.max(0, Math.round(cur.targetBox.x))}px`;
      aiBox.style.top = `${Math.max(0, Math.round(cur.targetBox.y))}px`;
      aiBox.style.width = `${Math.max(8, Math.round(cur.targetBox.width))}px`;
      aiBox.style.height = `${Math.max(8, Math.round(cur.targetBox.height))}px`;
      aiBox.style.display = "block";
    } else {
      aiBox.style.display = "none";
    }
    aiCursor.style.left = `${x}px`;
    aiCursor.style.top = `${y}px`;
    aiCursor.style.display = "block";
    aiTag.textContent =
      typeof payload.label === "string" && payload.label.trim()
        ? payload.label.trim().slice(0, 32)
        : aiGestureText(cur.gesture);
    aiTag.classList.toggle("is-flip-x", x > vw * 0.72);
    aiTag.classList.toggle("is-flip-y", y > vh * 0.8);
    if (cur.gesture === "click" && cur.seq !== lastAiRippleSeq) {
      lastAiRippleSeq = cur.seq;
      aiRipple.classList.remove("is-pulse");
      void aiRipple.offsetWidth;
      aiRipple.classList.add("is-pulse");
    }
  }

  ipcRenderer.on("__loom_browser_ai_cursor__", (_event, payload) => {
    renderAiCursor(payload);
  });

  window.addEventListener(
    "scroll",
    () => {
      hoverPillActive = false;
      if (!isSavedState && imageBadge) {
        imageBadge.style.display = "none";
        delete imageBadge.dataset.expanded;
        activeImageData = null;
        activeImageRect = null;
      }
      hideSelectionBar();
    },
    { passive: true, capture: true },
  );
})();
