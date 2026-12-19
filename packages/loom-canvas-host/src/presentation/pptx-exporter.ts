import { strToU8, zipSync } from "fflate";
import type { LoomPresentationDeck, LoomPresentationSlide } from "./deck-codec";
import {
  buildPrintableDeckHtml,
  buildSingleSlideDocument,
  createBlankSlide,
  getPresentationAspectRatio,
} from "./deck-codec";
import { resolvePptxFonts } from "./pptx-font-map";

const EMU_PER_PX = 9525;

interface ExtractedShapeBox {
  kind: "box";
  x: number;
  y: number;
  w: number;
  h: number;
  fillHex: string | null;
  fillAlpha: number;
  strokeHex: string | null;
  strokePt: number;
  radiusPx: number;
}

interface ExtractedImageBox {
  kind: "image";
  x: number;
  y: number;
  w: number;
  h: number;
  src: string;
}

interface ExtractedTextBox {
  kind: "text";
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  fontFamily: string;
  eaFontFamily: string;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  colorHex: string;
  align: "l" | "ctr" | "r" | "just";
}

type ExtractedElement = ExtractedShapeBox | ExtractedImageBox | ExtractedTextBox;

interface ParsedColor {
  hex: string;
  alpha: number;
}

interface EncodedMediaAsset {
  fileName: string;
  ext: "png" | "jpg";
  mime: string;
  bytes: Uint8Array;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
}

function parseCssColor(raw: string): ParsedColor | null {
  const value = raw.trim().toLowerCase();
  if (!value || value === "transparent" || value === "none") return null;
  const rgbMatch = value.match(
    /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)$/,
  );
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    const a = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
    if (a <= 0.01) return null;
    return {
      hex: `${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`,
      alpha: Math.max(0, Math.min(1, a)),
    };
  }
  const hexMatch = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hexMatch?.[1]) {
    const digits = hexMatch[1];
    if (digits.length === 3) {
      const full = `${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`;
      return { hex: full.toUpperCase(), alpha: 1 };
    }
    return { hex: digits.toUpperCase(), alpha: 1 };
  }
  return null;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function blobToDataUrl(blob: Blob): Promise<string | null> {
  if (typeof FileReader === "undefined") return null;
  return await new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

async function resolveAssetUrlToDataUrl(url: string): Promise<string | null> {
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith("data:")) return trimmed || null;
  try {
    const response = await fetch(trimmed, { credentials: "include" });
    if (!response.ok) return null;
    const blob = await response.blob();
    return await blobToDataUrl(blob);
  } catch {
    return null;
  }
}

export async function inlineDeckImagesForPrint(deck: LoomPresentationDeck): Promise<string> {
  const rawHtml = buildPrintableDeckHtml(deck);
  if (typeof DOMParser === "undefined") return rawHtml;
  const doc = new DOMParser().parseFromString(rawHtml, "text/html");
  const imgs = Array.from(doc.querySelectorAll("img"));
  await Promise.all(
    imgs.map(async (img) => {
      const src = img.getAttribute("src") ?? "";
      if (/^(?:loom-file:|blob:|\/api\/loom\/|https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/api\/loom\/)/i.test(src)) {
        const dataUrl = await resolveAssetUrlToDataUrl(src);
        if (dataUrl) img.setAttribute("src", dataUrl);
      }
    }),
  );
  return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
}

function resolveCssVarsInSvg(
  svgEl: Element,
  win: Window,
  targetW: number,
  targetH: number,
): string | null {
  try {
    const clone = svgEl.cloneNode(true) as SVGElement;
    if (!clone.getAttribute("xmlns")) {
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    }
    const existingViewBox = clone.getAttribute("viewBox");
    if (!existingViewBox) {
      clone.setAttribute(
        "viewBox",
        `0 0 ${Math.max(1, Math.round(targetW))} ${Math.max(1, Math.round(targetH))}`,
      );
    }
    const scale = 2;
    clone.setAttribute("width", String(Math.max(2, Math.round(targetW * scale))));
    clone.setAttribute("height", String(Math.max(2, Math.round(targetH * scale))));

    // Capture active :root custom properties and inherited color/font so standalone SVG rasterization
    // resolves `var(--accent)`, `var(--ink)`, `currentColor`, and font families identically.
    const rootStyle = win.getComputedStyle(win.document.documentElement);
    const elStyle = win.getComputedStyle(svgEl);
    const customVars: string[] = [];
    for (let i = 0; i < rootStyle.length; i += 1) {
      const prop = rootStyle[i];
      if (prop && prop.startsWith("--")) {
        const val = rootStyle.getPropertyValue(prop).trim();
        if (val) customVars.push(`${prop}:${val};`);
      }
    }
    const inlineStyleEl = win.document.createElementNS("http://www.w3.org/2000/svg", "style");
    inlineStyleEl.textContent = `:root,svg{${customVars.join("")}color:${elStyle.color};font-family:${elStyle.fontFamily};}`;
    clone.insertBefore(inlineStyleEl, clone.firstChild);

    const serialized = new XMLSerializer().serializeToString(clone);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
  } catch {
    return null;
  }
}

async function rasterizeSvgDataUrlToPng(url: string): Promise<Uint8Array | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("svg raster load failed"));
      el.src = url;
    });
    const w = Math.max(2, img.naturalWidth || img.width || 640);
    const h = Math.max(2, img.naturalHeight || img.height || 360);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!pngBlob) return null;
    return new Uint8Array(await pngBlob.arrayBuffer());
  } catch {
    return null;
  }
}

async function fetchMediaBytes(url: string, mediaIndex: number): Promise<EncodedMediaAsset | null> {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.startsWith("data:image/svg+xml")) {
      const pngBytes = await rasterizeSvgDataUrlToPng(trimmed);
      if (pngBytes && pngBytes.byteLength > 0) {
        return {
          fileName: `image${mediaIndex}.png`,
          ext: "png",
          mime: "image/png",
          bytes: pngBytes,
        };
      }
      return null;
    }
    const response = await fetch(trimmed);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (blob.type === "image/svg+xml") {
      const svgText = await blob.text();
      const pngBytes = await rasterizeSvgDataUrlToPng(
        `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`,
      );
      if (pngBytes && pngBytes.byteLength > 0) {
        return {
          fileName: `image${mediaIndex}.png`,
          ext: "png",
          mime: "image/png",
          bytes: pngBytes,
        };
      }
      return null;
    }
    if (blob.type === "image/jpeg" || blob.type === "image/jpg") {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { fileName: `image${mediaIndex}.jpg`, ext: "jpg", mime: "image/jpeg", bytes };
    }
    if (blob.type === "image/png") {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { fileName: `image${mediaIndex}.png`, ext: "png", mime: "image/png", bytes };
    }
    if (typeof createImageBitmap === "function" && typeof document !== "undefined") {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, bitmap.width);
      canvas.height = Math.max(1, bitmap.height);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        const pngBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/png"),
        );
        bitmap.close();
        if (pngBlob) {
          const bytes = new Uint8Array(await pngBlob.arrayBuffer());
          return { fileName: `image${mediaIndex}.png`, ext: "png", mime: "image/png", bytes };
        }
      } else {
        bitmap.close();
      }
    }
    const fallbackBytes = new Uint8Array(await blob.arrayBuffer());
    return {
      fileName: `image${mediaIndex}.png`,
      ext: "png",
      mime: "image/png",
      bytes: fallbackBytes,
    };
  } catch {
    return null;
  }
}

function mapTextAlign(raw: string): "l" | "ctr" | "r" | "just" {
  const lower = raw.toLowerCase();
  if (lower === "center") return "ctr";
  if (lower === "right" || lower === "end") return "r";
  if (lower === "justify") return "just";
  return "l";
}

const INLINE_TEXT_TAGS = new Set([
  "span",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "a",
  "code",
  "small",
  "mark",
]);

function hasOnlyInlineChildren(el: Element): boolean {
  const children = Array.from(el.children);
  if (children.length === 0) return true;
  return children.every(
    (child) => INLINE_TEXT_TAGS.has(child.tagName.toLowerCase()) && hasOnlyInlineChildren(child),
  );
}

function extractDirectText(el: Element): string {
  let out = "";
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? "";
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

function pxToEmu(px: number): number {
  return Math.round(px * EMU_PER_PX);
}

function clampRect(
  rect: DOMRect,
  slideW: number,
  slideH: number,
): { x: number; y: number; w: number; h: number } | null {
  const x = Math.max(0, Math.min(slideW, rect.left));
  const y = Math.max(0, Math.min(slideH, rect.top));
  const right = Math.max(0, Math.min(slideW, rect.right));
  const bottom = Math.max(0, Math.min(slideH, rect.bottom));
  const w = right - x;
  const h = bottom - y;
  if (w < 2 || h < 1) return null;
  return { x, y, w, h };
}

function inspectRenderedSlide(
  doc: Document,
  slideW: number,
  slideH: number,
): { bgHex: string; items: ExtractedElement[] } {
  const items: ExtractedElement[] = [];
  const win = doc.defaultView;
  if (!win) return { bgHex: "FFFFFF", items };

  const slideRoot = doc.body.querySelector<HTMLElement>("[data-loom-slide-root]") ?? doc.body;
  const rootBg = parseCssColor(win.getComputedStyle(slideRoot).backgroundColor);
  const bodyBg = parseCssColor(win.getComputedStyle(doc.body).backgroundColor);
  const bgHex = rootBg?.hex ?? bodyBg?.hex ?? "FFFFFF";

  const walk = (el: Element, isRoot: boolean) => {
    const tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "noscript") return;
    if (el.hasAttribute("data-loom-speaker-notes")) return;

    const cs = win.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) <= 0.02)
      return;

    const box = clampRect(el.getBoundingClientRect(), slideW, slideH);
    if (!box) {
      for (const child of Array.from(el.children)) walk(child, false);
      return;
    }

    if (tag === "img") {
      const src = el.getAttribute("src") ?? "";
      if (src) {
        items.push({ kind: "image", x: box.x, y: box.y, w: box.w, h: box.h, src });
      }
      return;
    }

    if (tag === "svg") {
      const svgDataUrl = resolveCssVarsInSvg(el, win, box.w, box.h);
      if (svgDataUrl) {
        items.push({ kind: "image", x: box.x, y: box.y, w: box.w, h: box.h, src: svgDataUrl });
      }
      return;
    }

    if (tag === "hr") {
      const borderColor = parseCssColor(cs.borderTopColor) ?? parseCssColor(cs.backgroundColor);
      items.push({
        kind: "box",
        x: box.x,
        y: box.y,
        w: box.w,
        h: Math.max(1, box.h),
        fillHex: borderColor?.hex ?? "CBD5E1",
        fillAlpha: borderColor?.alpha ?? 1,
        strokeHex: null,
        strokePt: 0,
        radiusPx: 0,
      });
      return;
    }

    if (!isRoot) {
      const bg = parseCssColor(cs.backgroundColor);
      const topW = parseFloat(cs.borderTopWidth) || 0;
      const rightW = parseFloat(cs.borderRightWidth) || 0;
      const bottomW = parseFloat(cs.borderBottomWidth) || 0;
      const leftW = parseFloat(cs.borderLeftWidth) || 0;
      const topCol = topW > 0.25 ? parseCssColor(cs.borderTopColor) : null;
      const rightCol = rightW > 0.25 ? parseCssColor(cs.borderRightColor) : null;
      const bottomCol = bottomW > 0.25 ? parseCssColor(cs.borderBottomColor) : null;
      const leftCol = leftW > 0.25 ? parseCssColor(cs.borderLeftColor) : null;
      const isUniformFullBorder = Boolean(topCol && rightCol && bottomCol && leftCol);
      const radiusPx = parseFloat(cs.borderTopLeftRadius) || 0;

      if (bg || isUniformFullBorder) {
        items.push({
          kind: "box",
          x: box.x,
          y: box.y,
          w: box.w,
          h: box.h,
          fillHex: bg?.hex ?? null,
          fillAlpha: bg?.alpha ?? 1,
          strokeHex: isUniformFullBorder ? (topCol?.hex ?? null) : null,
          strokePt: isUniformFullBorder ? Math.max(0.75, topW * 0.75) : 0,
          radiusPx,
        });
      }

      // Export single/partial-side borders (hairline dividers, top accent stripes, left accent rails)
      // as crisp filled line bars instead of closed 4-sided rectangles.
      if (!isUniformFullBorder) {
        if (topCol) {
          items.push({
            kind: "box",
            x: box.x,
            y: box.y,
            w: box.w,
            h: Math.max(1, topW),
            fillHex: topCol.hex,
            fillAlpha: topCol.alpha,
            strokeHex: null,
            strokePt: 0,
            radiusPx: 0,
          });
        }
        if (bottomCol) {
          const lineH = Math.max(1, bottomW);
          items.push({
            kind: "box",
            x: box.x,
            y: Math.max(0, box.y + box.h - lineH),
            w: box.w,
            h: lineH,
            fillHex: bottomCol.hex,
            fillAlpha: bottomCol.alpha,
            strokeHex: null,
            strokePt: 0,
            radiusPx: 0,
          });
        }
        if (leftCol) {
          items.push({
            kind: "box",
            x: box.x,
            y: box.y,
            w: Math.max(1, leftW),
            h: box.h,
            fillHex: leftCol.hex,
            fillAlpha: leftCol.alpha,
            strokeHex: null,
            strokePt: 0,
            radiusPx: 0,
          });
        }
        if (rightCol) {
          const lineW = Math.max(1, rightW);
          items.push({
            kind: "box",
            x: Math.max(0, box.x + box.w - lineW),
            y: box.y,
            w: lineW,
            h: box.h,
            fillHex: rightCol.hex,
            fillAlpha: rightCol.alpha,
            strokeHex: null,
            strokePt: 0,
            radiusPx: 0,
          });
        }
      }
    }

    const isTextLeaf = hasOnlyInlineChildren(el);
    if (isTextLeaf) {
      const rawText = (el.textContent ?? "")
        .replace(/\s+\n/g, "\n")
        .replace(/[ \t]+/g, " ")
        .trim();
      if (rawText) {
        const text = tag === "li" ? `• ${rawText}` : rawText;
        const color = parseCssColor(cs.color);
        const fontPx = parseFloat(cs.fontSize) || 16;
        const weightNum = parseInt(cs.fontWeight, 10);
        const bold =
          cs.fontWeight === "bold" ||
          cs.fontWeight === "bolder" ||
          (Number.isFinite(weightNum) && weightNum >= 600);
        const fonts = resolvePptxFonts(cs.fontFamily);
        items.push({
          kind: "text",
          x: box.x,
          y: box.y,
          w: Math.max(box.w, 24),
          h: Math.max(box.h, fontPx * 1.4),
          text,
          fontFamily: fonts.latin,
          eaFontFamily: fonts.ea,
          fontSizePt: Math.max(8, Math.round(fontPx * 0.75 * 10) / 10),
          bold,
          italic: cs.fontStyle === "italic",
          colorHex: color?.hex ?? "0F172A",
          align: mapTextAlign(cs.textAlign),
        });
      }
      return;
    }

    const directText = extractDirectText(el);
    if (directText) {
      const color = parseCssColor(cs.color);
      const fontPx = parseFloat(cs.fontSize) || 16;
      const weightNum = parseInt(cs.fontWeight, 10);
      const bold =
        cs.fontWeight === "bold" ||
        cs.fontWeight === "bolder" ||
        (Number.isFinite(weightNum) && weightNum >= 600);
      const fonts = resolvePptxFonts(cs.fontFamily);
      items.push({
        kind: "text",
        x: box.x,
        y: box.y,
        w: Math.max(box.w, 24),
        h: Math.max(fontPx * 1.5, 22),
        text: directText,
        fontFamily: fonts.latin,
        eaFontFamily: fonts.ea,
        fontSizePt: Math.max(8, Math.round(fontPx * 0.75 * 10) / 10),
        bold,
        italic: cs.fontStyle === "italic",
        colorHex: color?.hex ?? "0F172A",
        align: mapTextAlign(cs.textAlign),
      });
    }

    for (const child of Array.from(el.children)) {
      walk(child, false);
    }
  };

  walk(slideRoot, slideRoot !== doc.body);
  return { bgHex, items };
}

async function renderSlideDom(
  deck: LoomPresentationDeck,
  slide: LoomPresentationSlide,
  slideW: number,
  slideH: number,
): Promise<{ bgHex: string; items: ExtractedElement[] }> {
  const html = buildSingleSlideDocument(deck, slide);
  if (typeof document === "undefined") {
    return { bgHex: "FFFFFF", items: [] };
  }
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.left = "-99999px";
  iframe.style.top = "-99999px";
  iframe.style.width = `${slideW}px`;
  iframe.style.height = `${slideH}px`;
  iframe.style.border = "0";
  iframe.style.opacity = "0";
  iframe.style.pointerEvents = "none";
  iframe.setAttribute("sandbox", "allow-same-origin allow-scripts");
  document.body.appendChild(iframe);

  try {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1800);
      iframe.addEventListener(
        "load",
        () => {
          clearTimeout(timer);
          setTimeout(resolve, 120);
        },
        { once: true },
      );
      iframe.srcdoc = html;
    });

    const doc = iframe.contentDocument;
    if (!doc) return { bgHex: "FFFFFF", items: [] };
    return inspectRenderedSlide(doc, slideW, slideH);
  } finally {
    iframe.remove();
  }
}

function buildShapeXml(id: number, box: ExtractedShapeBox): string {
  const x = pxToEmu(box.x);
  const y = pxToEmu(box.y);
  const cx = Math.max(EMU_PER_PX, pxToEmu(box.w));
  const cy = Math.max(EMU_PER_PX, pxToEmu(box.h));
  const minDim = Math.max(1, Math.min(box.w, box.h));
  const rounded = box.radiusPx >= 2;
  const adjVal = Math.min(50000, Math.max(0, Math.round((box.radiusPx / minDim) * 100000)));
  const prst = rounded ? "roundRect" : "rect";
  const avLst = rounded
    ? `<a:avLst><a:gd name="adj" fmla="val ${adjVal}"/></a:avLst>`
    : "<a:avLst/>";
  const fillXml = box.fillHex
    ? `<a:solidFill><a:srgbClr val="${box.fillHex}">${
        box.fillAlpha < 0.995 ? `<a:alpha val="${Math.round(box.fillAlpha * 100000)}"/>` : ""
      }</a:srgbClr></a:solidFill>`
    : "<a:noFill/>";
  const lnXml = box.strokeHex
    ? `<a:ln w="${Math.round(box.strokePt * 12700)}"><a:solidFill><a:srgbClr val="${box.strokeHex}"/></a:solidFill></a:ln>`
    : "<a:ln><a:noFill/></a:ln>";

  return `<p:sp>
  <p:nvSpPr>
    <p:cNvPr id="${id}" name="Shape ${id}"/>
    <p:cNvSpPr/>
    <p:nvPr/>
  </p:nvSpPr>
  <p:spPr>
    <a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>
    <a:prstGeom prst="${prst}">${avLst}</a:prstGeom>
    ${fillXml}
    ${lnXml}
  </p:spPr>
</p:sp>`;
}

function buildTextXml(id: number, item: ExtractedTextBox): string {
  const x = pxToEmu(item.x);
  const y = pxToEmu(item.y);
  const cx = Math.max(EMU_PER_PX * 10, pxToEmu(item.w + 8));
  const cy = Math.max(EMU_PER_PX * 10, pxToEmu(item.h + 4));
  const sz = Math.round(item.fontSizePt * 100);
  const paragraphs = item.text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const pXml = (paragraphs.length > 0 ? paragraphs : [""])
    .map(
      (line) => `<a:p>
      <a:pPr algn="${item.align}"/>
      <a:r>
        <a:rPr lang="zh-CN" sz="${sz}" b="${item.bold ? "1" : "0"}" i="${item.italic ? "1" : "0"}" dirty="0">
          <a:solidFill><a:srgbClr val="${item.colorHex}"/></a:solidFill>
          <a:latin typeface="${escapeXml(item.fontFamily)}"/>
          <a:ea typeface="${escapeXml(item.eaFontFamily)}"/>
        </a:rPr>
        <a:t>${escapeXml(line)}</a:t>
      </a:r>
    </a:p>`,
    )
    .join("");

  return `<p:sp>
  <p:nvSpPr>
    <p:cNvPr id="${id}" name="Text ${id}"/>
    <p:cNvSpPr txBox="1"/>
    <p:nvPr/>
  </p:nvSpPr>
  <p:spPr>
    <a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    <a:noFill/>
  </p:spPr>
  <p:txBody>
    <a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0"/>
    <a:lstStyle/>
    ${pXml}
  </p:txBody>
</p:sp>`;
}

function buildPicXml(id: number, rId: string, item: ExtractedImageBox): string {
  const x = pxToEmu(item.x);
  const y = pxToEmu(item.y);
  const cx = Math.max(EMU_PER_PX, pxToEmu(item.w));
  const cy = Math.max(EMU_PER_PX, pxToEmu(item.h));
  return `<p:pic>
  <p:nvPicPr>
    <p:cNvPr id="${id}" name="Image ${id}"/>
    <p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>
    <p:nvPr/>
  </p:nvPicPr>
  <p:blipFill>
    <a:blip r:embed="${rId}"/>
    <a:stretch><a:fillRect/></a:stretch>
  </p:blipFill>
  <p:spPr>
    <a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
  </p:spPr>
</p:pic>`;
}

function buildNotesSlideXml(notes: string): string {
  const paragraphs = notes
    .split(/\r?\n/)
    .map(
      (line) =>
        `<a:p><a:r><a:rPr lang="zh-CN" sz="1400"/><a:t>${escapeXml(line)}</a:t></a:r></a:p>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle/>
          ${paragraphs || "<a:p/>"}
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:notes>`;
}

export async function exportPresentationToPptxBase64(deck: LoomPresentationDeck): Promise<string> {
  const { width: slideW, height: slideH } = getPresentationAspectRatio(deck.aspectRatio);
  const slideWEmu = slideW * EMU_PER_PX;
  const slideHEmu = slideH * EMU_PER_PX;
  const slides = deck.slides.length > 0 ? deck.slides : [createBlankSlide(0)];
  const files: { [path: string]: Uint8Array } = {};
  const mediaAssets: EncodedMediaAsset[] = [];
  const slideOverrides: string[] = [];
  const notesOverrides: string[] = [];
  const presRels: string[] = [
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>',
  ];
  const sldIdEntries: string[] = [];

  for (let i = 0; i < slides.length; i += 1) {
    const slide = slides[i];
    if (!slide) continue;
    const slideNum = i + 1;
    const rendered = await renderSlideDom(deck, slide, slideW, slideH);
    const rels: string[] = [
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>',
    ];
    let nextRelId = 2;
    let nextShapeId = 2;
    const shapeNodes: string[] = [];

    for (const item of rendered.items) {
      if (item.kind === "box") {
        shapeNodes.push(buildShapeXml(nextShapeId, item));
        nextShapeId += 1;
        continue;
      }
      if (item.kind === "text") {
        shapeNodes.push(buildTextXml(nextShapeId, item));
        nextShapeId += 1;
        continue;
      }
      if (item.kind === "image") {
        const media = await fetchMediaBytes(item.src, mediaAssets.length + 1);
        if (media) {
          mediaAssets.push(media);
          files[`ppt/media/${media.fileName}`] = media.bytes;
          const rId = `rId${nextRelId}`;
          nextRelId += 1;
          rels.push(
            `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${media.fileName}"/>`,
          );
          shapeNodes.push(buildPicXml(nextShapeId, rId, item));
          nextShapeId += 1;
        }
      }
    }

    if (slide.notes.trim()) {
      const notesRId = `rId${nextRelId}`;
      nextRelId += 1;
      rels.push(
        `<Relationship Id="${notesRId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${slideNum}.xml"/>`,
      );
      files[`ppt/notesSlides/notesSlide${slideNum}.xml`] = strToU8(buildNotesSlideXml(slide.notes));
      files[`ppt/notesSlides/_rels/notesSlide${slideNum}.xml.rels`] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide${slideNum}.xml"/>
</Relationships>`,
      );
      notesOverrides.push(
        `<Override PartName="/ppt/notesSlides/notesSlide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`,
      );
    }

    files[`ppt/slides/slide${slideNum}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="${rendered.bgHex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${shapeNodes.join("\n")}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`,
    );

    files[`ppt/slides/_rels/slide${slideNum}.xml.rels`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${rels.join("\n  ")}
</Relationships>`,
    );

    const presRelId = `rId${i + 3}`;
    presRels.push(
      `<Relationship Id="${presRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${slideNum}.xml"/>`,
    );
    sldIdEntries.push(`<p:sldId id="${256 + i}" r:id="${presRelId}"/>`);
    slideOverrides.push(
      `<Override PartName="/ppt/slides/slide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
    );
  }

  files["[Content_Types].xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${slideOverrides.join("\n  ")}
  ${notesOverrides.join("\n  ")}
</Types>`,
  );

  files["_rels/.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`,
  );

  files["ppt/presentation.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>${sldIdEntries.join("")}</p:sldIdLst>
  <p:sldSz cx="${slideWEmu}" cy="${slideHEmu}"/>
  <p:notesSz cx="${slideHEmu}" cy="${slideWEmu}"/>
</p:presentation>`,
  );

  files["ppt/_rels/presentation.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${presRels.join("\n  ")}
</Relationships>`,
  );

  files["ppt/slideMasters/slideMaster1.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`,
  );

  files["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`,
  );

  files["ppt/slideLayouts/slideLayout1.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
  <p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`,
  );

  files["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`,
  );

  files["ppt/theme/theme1.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="DesignPod Theme">
  <a:themeElements>
    <a:clrScheme name="DesignPod">
      <a:dk1><a:srgbClr val="0F172A"/></a:dk1>
      <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="334155"/></a:dk2>
      <a:lt2><a:srgbClr val="F8FAFC"/></a:lt2>
      <a:accent1><a:srgbClr val="2563EB"/></a:accent1>
      <a:accent2><a:srgbClr val="0EA5E9"/></a:accent2>
      <a:accent3><a:srgbClr val="8B5CF6"/></a:accent3>
      <a:accent4><a:srgbClr val="0F766E"/></a:accent4>
      <a:accent5><a:srgbClr val="D97706"/></a:accent5>
      <a:accent6><a:srgbClr val="E11D48"/></a:accent6>
      <a:hlink><a:srgbClr val="2563EB"/></a:hlink>
      <a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="DesignPod">
      <a:majorFont><a:latin typeface="Inter"/><a:ea typeface="PingFang SC"/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Inter"/><a:ea typeface="PingFang SC"/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="DesignPod">
      <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
      <a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
      <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
      <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>`,
  );

  const zipped = zipSync(files, { level: 6 });
  return uint8ToBase64(zipped);
}
