/**
 * High-fidelity rendered DOM -> editable OpenXML `.pptx` exporter for Node/Chat tool execution.
 *
 * Mirrors the Canvas UI exporter (`pptx-exporter.ts`) so `loom_slides(action: "export", format: "pptx")`
 * preserves real slide backgrounds, exact 1280×720 layout coordinates, native shapes, editable text
 * boxes, `<img>` assets, 2x HiDPI rasterized `<svg>` charts/diagrams/icons (with `:root` CSS vars
 * resolved), and speaker notes — instead of degrading to white-background plain text outlines.
 */

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { strToU8, zipSync } from "fflate";
import { resolveAgentBrowserBin } from "./browser/agent-browser-service.js";
import type { PresentationAspectRatio } from "./surgical-edits.js";

const execFileAsync = promisify(execFile);
const EMU_PER_PX = 9525;

const STAGE_DIMS: Readonly<Record<PresentationAspectRatio, { w: number; h: number }>> = {
  "16:9": { w: 1280, h: 720 },
  "4:3": { w: 1024, h: 768 },
  "9:16": { w: 720, h: 1280 },
  "1:1": { w: 960, h: 960 },
};

interface RenderedBox {
  readonly kind: "box";
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly fillHex: string | null;
  readonly fillAlpha: number;
  readonly strokeHex: string | null;
  readonly strokePt: number;
  readonly radiusPx: number;
}

interface RenderedImage {
  readonly kind: "image";
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly src: string;
}

interface RenderedText {
  readonly kind: "text";
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly text: string;
  readonly fontFamily: string;
  readonly fontSizePt: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly colorHex: string;
  readonly align: "l" | "ctr" | "r" | "just";
}

type RenderedElement = RenderedBox | RenderedImage | RenderedText;

export interface RenderedSlideCapture {
  readonly index: number;
  readonly title: string;
  readonly speakerNotes: string;
  readonly bgHex: string;
  readonly elements: readonly RenderedElement[];
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function pxToEmu(px: number): number {
  return Math.max(0, Math.round(px * EMU_PER_PX));
}

function decodeDataUriImage(src: string): { bytes: Uint8Array; ext: "png" | "jpg" } | null {
  const m = src.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/i);
  if (!m?.[2]) return null;
  const ext = m[1]!.toLowerCase() === "png" ? "png" : "jpg";
  return {
    bytes: Uint8Array.from(Buffer.from(m[2], "base64")),
    ext,
  };
}

function mapPowerPointFont(rawFamily: string): { latin: string; ea: string } {
  const first =
    rawFamily
      .split(",")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
      .find(Boolean) ?? "PingFang SC";
  const lower = first.toLowerCase();
  if (/mono|code|consolas|menlo|courier/.test(lower)) {
    return { latin: "Menlo", ea: "PingFang SC" };
  }
  if (/serif|song|fangsong|mincho|garamond|playfair|newsreader|fraunces/.test(lower)) {
    return { latin: first, ea: "Songti SC" };
  }
  if (/kai|wenkai/.test(lower)) {
    return { latin: first, ea: "Kaiti SC" };
  }
  return { latin: first, ea: "PingFang SC" };
}

/**
 * Compiles browser-measured slides (boxes, editable texts, `<img>`, and rasterized `<svg>` PNGs)
 * into a genuine OpenXML `.pptx` ZIP archive.
 */
export function compileRenderedSlidesToPptxBytes(
  slides: readonly RenderedSlideCapture[],
  options?: {
    readonly aspectRatio?: PresentationAspectRatio | undefined;
    readonly resolveAssetBytes?:
      | ((src: string) => { bytes: Uint8Array; ext: "png" | "jpg" } | null)
      | undefined;
  },
): { readonly bytes: Uint8Array; readonly slideCount: number } {
  const dims = STAGE_DIMS[options?.aspectRatio ?? "16:9"] ?? STAGE_DIMS["16:9"];
  const slideW = dims.w * EMU_PER_PX;
  const slideH = dims.h * EMU_PER_PX;

  const files: Record<string, Uint8Array> = {};
  const mediaFiles: Array<{ fileName: string; ext: "png" | "jpg"; bytes: Uint8Array }> = [];
  const slideRelIds: string[] = [];
  const notesOverrides: string[] = [];
  const slideOverrides: string[] = [];

  slides.forEach((slide, idx) => {
    const slideNum = idx + 1;
    const rId = `rId${slideNum + 1}`;
    slideRelIds.push(rId);

    const slideRels: string[] = [
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`,
    ];

    if (slide.speakerNotes.trim()) {
      const notesRelId = `rId${slideRels.length + 1}`;
      slideRels.push(
        `<Relationship Id="${notesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${slideNum}.xml"/>`,
      );
      files[`ppt/notesSlides/notesSlide${slideNum}.xml`] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
          `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
          `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>` +
          `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN"/><a:t>${escapeXml(slide.speakerNotes)}</a:t></a:r></a:p></p:txBody>` +
          `</p:sp></p:spTree></p:cSld></p:notes>`,
      );
      files[`ppt/notesSlides/_rels/notesSlide${slideNum}.xml.rels`] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide${slideNum}.xml"/>` +
          `</Relationships>`,
      );
      notesOverrides.push(
        `<Override PartName="/ppt/notesSlides/notesSlide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`,
      );
    }

    const shapesXml: string[] = [];
    let shapeId = 2;

    for (const el of slide.elements) {
      const offX = pxToEmu(el.x);
      const offY = pxToEmu(el.y);
      const extX = Math.max(EMU_PER_PX, pxToEmu(el.w));
      const extY = Math.max(EMU_PER_PX, pxToEmu(el.h));

      if (el.kind === "box") {
        const isRounded = el.radiusPx >= 3;
        const adj = Math.min(
          50000,
          Math.round((el.radiusPx / Math.max(1, Math.min(el.w, el.h))) * 100000),
        );
        const geom = isRounded
          ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${adj}"/></a:avLst></a:prstGeom>`
          : `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;
        const fillXml = el.fillHex
          ? `<a:solidFill><a:srgbClr val="${el.fillHex}">${el.fillAlpha < 0.99 ? `<a:alpha val="${Math.round(el.fillAlpha * 100000)}"/>` : ""}</a:srgbClr></a:solidFill>`
          : "<a:noFill/>";
        const lineXml =
          el.strokeHex && el.strokePt > 0
            ? `<a:ln w="${Math.max(6350, Math.round(el.strokePt * 12700))}"><a:solidFill><a:srgbClr val="${el.strokeHex}"/></a:solidFill></a:ln>`
            : "<a:ln><a:noFill/></a:ln>";
        shapesXml.push(
          `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId}" name="Shape ${shapeId}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
            `<p:spPr><a:xfrm><a:off x="${offX}" y="${offY}"/><a:ext cx="${extX}" cy="${extY}"/></a:xfrm>${geom}${fillXml}${lineXml}</p:spPr></p:sp>`,
        );
        shapeId += 1;
        continue;
      }

      if (el.kind === "image") {
        const resolved = el.src.startsWith("data:image/")
          ? decodeDataUriImage(el.src)
          : (options?.resolveAssetBytes?.(el.src) ?? null);
        if (!resolved) continue;
        const mediaNum = mediaFiles.length + 1;
        const fileName = `image${mediaNum}.${resolved.ext}`;
        mediaFiles.push({ fileName, ext: resolved.ext, bytes: resolved.bytes });
        const imgRelId = `rId${slideRels.length + 1}`;
        slideRels.push(
          `<Relationship Id="${imgRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${fileName}"/>`,
        );
        shapesXml.push(
          `<p:pic><p:nvPicPr><p:cNvPr id="${shapeId}" name="Image ${shapeId}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
            `<p:blipFill><a:blip r:embed="${imgRelId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
            `<p:spPr><a:xfrm><a:off x="${offX}" y="${offY}"/><a:ext cx="${extX}" cy="${extY}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
        );
        shapeId += 1;
        continue;
      }

      if (el.kind === "text" && el.text.trim()) {
        const sz = Math.max(800, Math.round(el.fontSizePt * 100));
        const fonts = mapPowerPointFont(el.fontFamily);
        const lines = el.text.split("\n");
        const pXml = lines
          .map(
            (line) =>
              `<a:p><a:pPr algn="${el.align}"/><a:r><a:rPr lang="zh-CN" sz="${sz}" b="${el.bold ? "1" : "0"}" i="${el.italic ? "1" : "0"}"><a:solidFill><a:srgbClr val="${el.colorHex}"/></a:solidFill><a:latin typeface="${escapeXml(fonts.latin)}"/><a:ea typeface="${escapeXml(fonts.ea)}"/></a:rPr><a:t>${escapeXml(line)}</a:t></a:r></a:p>`,
          )
          .join("");
        // Add small horizontal breathing pad so PowerPoint line wrapping never clips the last glyph
        const paddedW = extX + Math.round(10 * EMU_PER_PX);
        const paddedH = extY + Math.round(6 * EMU_PER_PX);
        shapesXml.push(
          `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId}" name="Text ${shapeId}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
            `<p:spPr><a:xfrm><a:off x="${offX}" y="${offY}"/><a:ext cx="${paddedW}" cy="${paddedH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>` +
            `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"/><a:lstStyle/>${pXml}</p:txBody></p:sp>`,
        );
        shapeId += 1;
      }
    }

    const bgHex = /^[0-9A-F]{6}$/.test(slide.bgHex) ? slide.bgHex : "FFFFFF";
    files[`ppt/slides/slide${slideNum}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
        `<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bgHex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>` +
        `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
        shapesXml.join("") +
        `</p:spTree></p:cSld></p:sld>`,
    );

    files[`ppt/slides/_rels/slide${slideNum}.xml.rels`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slideRels.join("")}</Relationships>`,
    );
    slideOverrides.push(
      `<Override PartName="/ppt/slides/slide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
    );
  });

  for (const media of mediaFiles) {
    files[`ppt/media/${media.fileName}`] = media.bytes;
  }

  const hasPng = mediaFiles.some((m) => m.ext === "png");
  const hasJpg = mediaFiles.some((m) => m.ext === "jpg");

  files["[Content_Types].xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      (hasPng ? `<Default Extension="png" ContentType="image/png"/>` : "") +
      (hasJpg ? `<Default Extension="jpg" ContentType="image/jpeg"/>` : "") +
      `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>` +
      `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>` +
      `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>` +
      `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>` +
      slideOverrides.join("") +
      notesOverrides.join("") +
      `</Types>`,
  );

  files["_rels/.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>` +
      `</Relationships>`,
  );

  const presRels = [
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>`,
    ...slides.map(
      (_, i) =>
        `<Relationship Id="${slideRelIds[i]}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`,
    ),
    `<Relationship Id="rId${slides.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>`,
  ];

  files["ppt/_rels/presentation.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join("")}</Relationships>`,
  );

  files["ppt/presentation.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
      `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
      `<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="${slideRelIds[i]}"/>`).join("")}</p:sldIdLst>` +
      `<p:sldSz cx="${slideW}" cy="${slideH}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  );

  files["ppt/slideMasters/slideMaster1.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
      `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>` +
      `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
      `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
  );

  files["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>` +
      `</Relationships>`,
  );

  files["ppt/slideLayouts/slideLayout1.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">` +
      `<p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>`,
  );

  files["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>` +
      `</Relationships>`,
  );

  files["ppt/theme/theme1.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="DesignPod Theme">` +
      `<a:themeElements>` +
      `<a:clrScheme name="DesignPod"><a:dk1><a:srgbClr val="141518"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1E293B"/></a:dk2><a:lt2><a:srgbClr val="F5F5F7"/></a:lt2><a:accent1><a:srgbClr val="141518"/></a:accent1><a:accent2><a:srgbClr val="6C7078"/></a:accent2><a:accent3><a:srgbClr val="2E9E5B"/></a:accent3><a:accent4><a:srgbClr val="0B6DD3"/></a:accent4><a:accent5><a:srgbClr val="C47000"/></a:accent5><a:accent6><a:srgbClr val="BA1A1A"/></a:accent6><a:hlink><a:srgbClr val="0B6DD3"/></a:hlink><a:folHlink><a:srgbClr val="5B5E66"/></a:folHlink></a:clrScheme>` +
      `<a:fontScheme name="DesignPod Fonts"><a:majorFont><a:latin typeface="PingFang SC"/><a:ea typeface="PingFang SC"/><a:cs typeface="PingFang SC"/></a:majorFont><a:minorFont><a:latin typeface="PingFang SC"/><a:ea typeface="PingFang SC"/><a:cs typeface="PingFang SC"/></a:minorFont></a:fontScheme>` +
      `<a:fmtScheme name="DesignPod Format"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>` +
      `</a:themeElements></a:theme>`,
  );

  return { bytes: zipSync(files, { level: 6 }), slideCount: slides.length };
}

const BUILD_EXTRACTOR_SCRIPT = (stageW: number, stageH: number): string => `(async () => {
  const STAGE_W = ${stageW}, STAGE_H = ${stageH};
  const css = document.createElement("style");
  css.setAttribute("data-loom-audit", "1");
  document.documentElement.setAttribute("data-loom-audit", "1");
  css.textContent = "*{transition:none!important;animation:none!important}.loom-deck-controls{display:none!important}";
  document.head.appendChild(css);

  const slides = Array.from(new Set(Array.from(document.querySelectorAll("[data-loom-slide], .loom-slide"))));
  if (!slides.length) return JSON.stringify([]);

  const pxCanvas = document.createElement("canvas");
  pxCanvas.width = 1; pxCanvas.height = 1;
  const pxCtx = pxCanvas.getContext("2d", { willReadFrequently: true });
  const toHexByte = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0").toUpperCase();
  const parseColor = (raw) => {
    if (!pxCtx || !raw || raw === "transparent" || raw === "none") return null;
    pxCtx.clearRect(0, 0, 1, 1);
    pxCtx.fillStyle = "rgba(0,0,0,0)";
    pxCtx.fillStyle = raw;
    pxCtx.fillRect(0, 0, 1, 1);
    const d = pxCtx.getImageData(0, 0, 1, 1).data;
    const alpha = d[3] / 255;
    if (alpha <= 0.01) return null;
    return { hex: toHexByte(d[0]) + toHexByte(d[1]) + toHexByte(d[2]), alpha };
  };

  const rootVars = [];
  const rootCs = getComputedStyle(document.documentElement);
  for (let i = 0; i < rootCs.length; i++) {
    const prop = rootCs[i];
    if (prop && prop.startsWith("--")) {
      const val = rootCs.getPropertyValue(prop).trim();
      if (val) rootVars.push(prop + ":" + val + ";");
    }
  }
  const rootVarCss = rootVars.join("");

  const rasterizeSvg = async (svgEl, w, h) => {
    try {
      const clone = svgEl.cloneNode(true);
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", String(Math.max(1, Math.round(w))));
      clone.setAttribute("height", String(Math.max(1, Math.round(h))));
      const cs = getComputedStyle(svgEl);
      const st = document.createElementNS("http://www.w3.org/2000/svg", "style");
      st.textContent = ":root,svg{" + rootVarCss + "color:" + cs.color + ";font-family:" + cs.fontFamily + ";}";
      clone.insertBefore(st, clone.firstChild);
      const xml = new XMLSerializer().serializeToString(clone);
      const dataUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
      const scale = 2;
      const cw = Math.max(2, Math.min(2560, Math.round(w * scale)));
      const ch = Math.max(2, Math.min(1440, Math.round(h * scale)));
      const c = document.createElement("canvas");
      c.width = cw; c.height = ch;
      const ctx = c.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, cw, ch);
      return c.toDataURL("image/png");
    } catch { return null; }
  };

  const rasterizeImg = (imgEl, w, h) => {
    try {
      if (!imgEl.complete || imgEl.naturalWidth === 0) return null;
      const cw = Math.max(2, Math.min(2560, Math.round(w * 2)));
      const ch = Math.max(2, Math.min(1440, Math.round(h * 2)));
      const c = document.createElement("canvas");
      c.width = cw; c.height = ch;
      const ctx = c.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(imgEl, 0, 0, cw, ch);
      return c.toDataURL("image/png");
    } catch {
      return imgEl.getAttribute("src") || null;
    }
  };

  const mapAlign = (ta) => ta === "center" ? "ctr" : ta === "right" || ta === "end" ? "r" : ta === "justify" ? "just" : "l";
  const isVisible = (el) => {
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0.02;
  };

  const out = [];
  for (let i = 0; i < slides.length; i++) {
    slides.forEach((s, j) => {
      const on = i === j;
      s.classList.toggle("is-active", on);
      s.style.setProperty("display", on ? "block" : "none", "important");
      s.style.setProperty("transform", "none", "important");
    });
    const slide = slides[i];
    const root = slide.querySelector("[data-loom-slide-root]") || slide;
    const frame = root.getBoundingClientRect();
    const scale = frame.width > 0 ? frame.width / STAGE_W : 1;
    const toRel = (r) => ({
      x: Math.round(((r.left - frame.left) / scale) * 10) / 10,
      y: Math.round(((r.top - frame.top) / scale) * 10) / 10,
      w: Math.round((r.width / scale) * 10) / 10,
      h: Math.round((r.height / scale) * 10) / 10,
    });
    const rootBg = parseColor(getComputedStyle(root).backgroundColor) || parseColor(getComputedStyle(slide).backgroundColor) || { hex: "FFFFFF", alpha: 1 };
    const elements = [];
    const all = Array.from(root.querySelectorAll("*"));

    for (const el of all) {
      const tag = el.tagName.toLowerCase();
      if (tag === "script" || tag === "style" || tag === "noscript") continue;
      if (el.closest("svg") && tag !== "svg") continue;
      if (!isVisible(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      const box = toRel(rect);
      if (box.x + box.w < 0 || box.y + box.h < 0 || box.x > STAGE_W || box.y > STAGE_H) continue;

      if (tag === "svg") {
        const png = await rasterizeSvg(el, box.w, box.h);
        if (png) elements.push({ kind: "image", x: box.x, y: box.y, w: box.w, h: box.h, src: png });
        continue;
      }

      if (tag === "img") {
        const src = rasterizeImg(el, box.w, box.h);
        if (src) elements.push({ kind: "image", x: box.x, y: box.y, w: box.w, h: box.h, src });
        continue;
      }

      const cs = getComputedStyle(el);
      const fill = parseColor(cs.backgroundColor);
      const borderW = Math.max(
        parseFloat(cs.borderTopWidth) || 0,
        parseFloat(cs.borderRightWidth) || 0,
        parseFloat(cs.borderBottomWidth) || 0,
        parseFloat(cs.borderLeftWidth) || 0,
      );
      const stroke = borderW >= 0.75 ? parseColor(cs.borderTopColor || cs.borderLeftColor) : null;
      if (fill || stroke) {
        const radiusPx = parseFloat(cs.borderTopLeftRadius) || 0;
        elements.push({
          kind: "box",
          x: box.x,
          y: box.y,
          w: box.w,
          h: box.h,
          fillHex: fill ? fill.hex : null,
          fillAlpha: fill ? fill.alpha : 0,
          strokeHex: stroke ? stroke.hex : null,
          strokePt: Math.round(borderW * 0.75 * 10) / 10,
          radiusPx,
        });
      }

      const hasBlockChild = Array.from(el.children).some((ch) => {
        const ct = ch.tagName.toLowerCase();
        return ct !== "span" && ct !== "strong" && ct !== "em" && ct !== "b" && ct !== "i" && ct !== "br" && ct !== "small" && ct !== "sub" && ct !== "sup" && ct !== "a" && ct !== "code";
      });
      if (!hasBlockChild) {
        const rawText = (el.innerText || el.textContent || "").trim();
        if (rawText) {
          const textColor = parseColor(cs.color) || { hex: "141518", alpha: 1 };
          const fsPx = parseFloat(cs.fontSize) || 16;
          const fw = parseInt(cs.fontWeight, 10) || 400;
          elements.push({
            kind: "text",
            x: box.x,
            y: box.y,
            w: box.w,
            h: box.h,
            text: tag === "li" && !rawText.startsWith("•") ? "• " + rawText : rawText,
            fontFamily: cs.fontFamily || "PingFang SC",
            fontSizePt: Math.round(fsPx * 0.75 * 10) / 10,
            bold: fw >= 600,
            italic: cs.fontStyle === "italic",
            colorHex: textColor.hex,
            align: mapAlign(cs.textAlign),
          });
        }
      }
    }

    out.push({
      index: i + 1,
      title: slide.getAttribute("data-slide-title") || ("Slide " + (i + 1)),
      speakerNotes: slide.getAttribute("data-speaker-notes") || "",
      bgHex: rootBg.hex,
      elements,
    });
  }
  return JSON.stringify(out);
})()`;

function parseEvalJson<T>(stdout: string): T | undefined {
  const raw = stdout.trim();
  if (!raw) return undefined;
  try {
    let val: unknown = JSON.parse(raw);
    if (typeof val === "string") val = JSON.parse(val);
    return val as T;
  } catch {
    return undefined;
  }
}

export interface RenderedPptxExportOptions {
  readonly title?: string | undefined;
  readonly aspectRatio?: PresentationAspectRatio | undefined;
  readonly baseDir?: string | undefined;
  readonly resolveAssetBytes?:
    | ((src: string) => { bytes: Uint8Array; ext: "png" | "jpg" } | null)
    | undefined;
}

/**
 * Renders the HTML presentation in headless `agent-browser` at its exact stage viewport, extracts
 * real layout coordinates, editable text, `<img>` frames, and 2x HiDPI rasterized `<svg>` charts,
 * and compiles a high-fidelity editable `.pptx`. Returns `null` when headless browser is unavailable
 * so callers can cleanly fall back to the pure-Node compiler.
 */
export async function tryExportPresentationHtmlViaHeadlessPptx(
  html: string,
  options?: RenderedPptxExportOptions,
): Promise<{
  readonly bytes: Uint8Array;
  readonly slideCount: number;
  readonly engine: "rendered-dom";
} | null> {
  const aspectRatio = options?.aspectRatio ?? "16:9";
  const dims = STAGE_DIMS[aspectRatio] ?? STAGE_DIMS["16:9"];
  const dir = mkdtempSync(join(tmpdir(), "loom-pptx-export-"));
  const htmlPath = join(dir, "deck.html");
  const sessionId = `loom-pptx-${randomUUID().slice(0, 12)}`;

  const workspaceRoot = options?.baseDir
    ? options.baseDir.replace(/\/outputs(?:\/[^/]+)*\/?$/, "")
    : undefined;
  const rewrittenHtml = workspaceRoot
    ? html.replace(
        /\/api\/loom(?:\/spaces\/[^/]+)?\/files\/(?:agent|group)\/[^/"'\s)]+\/([^"'\s)?]+)(?:\?[^"'\s)]*)?/gi,
        (match, rawRel: string) => {
          try {
            const decodedRel = decodeURIComponent(rawRel).replace(/^\/+/, "");
            const absPath = join(workspaceRoot, decodedRel);
            if (existsSync(absPath)) {
              return pathToFileURL(absPath).href;
            }
          } catch {
            // Keep original URL on decode failure
          }
          return match;
        },
      )
    : html;
  const baseTag =
    options?.baseDir && !/<base\b/i.test(rewrittenHtml)
      ? `<base href="${pathToFileURL(`${options.baseDir.replace(/\/+$/, "")}/`).href}" />`
      : "";
  const exportHtml = /<head\b[^>]*>/i.test(rewrittenHtml)
    ? rewrittenHtml.replace(/<head\b[^>]*>/i, (m) => `${m}${baseTag}`)
    : `${baseTag}${rewrittenHtml}`;
  writeFileSync(htmlPath, exportHtml, "utf8");

  const env = { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH ?? ""}` };
  const browserBin = resolveAgentBrowserBin(env);
  const run = async (
    args: string[],
    timeout = 30_000,
  ): Promise<{ ok: boolean; stdout: string }> => {
    try {
      const { stdout } = await execFileAsync(browserBin, ["--session", sessionId, ...args], {
        encoding: "utf8",
        timeout,
        maxBuffer: 48 * 1024 * 1024,
        env,
      });
      return { ok: true, stdout: stdout ?? "" };
    } catch {
      return { ok: false, stdout: "" };
    }
  };

  try {
    await run(["set", "viewport", String(dims.w), String(dims.h)], 15_000);
    const opened = await run(["open", pathToFileURL(htmlPath).href], 25_000);
    if (!opened.ok) return null;
    await run(["wait", "600"], 15_000);
    const extracted = await run(["eval", BUILD_EXTRACTOR_SCRIPT(dims.w, dims.h)], 60_000);
    if (!extracted.ok) return null;
    const slides = parseEvalJson<RenderedSlideCapture[]>(extracted.stdout);
    if (!slides || slides.length === 0) return null;
    const compiled = compileRenderedSlidesToPptxBytes(slides, {
      aspectRatio,
      resolveAssetBytes: options?.resolveAssetBytes,
    });
    return { ...compiled, engine: "rendered-dom" };
  } finally {
    await run(["close"], 5_000).catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  }
}
