import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { strToU8, zipSync } from "fflate";
import { writeFileAtomicSync } from "./atomic-fs.js";
import { resolveAgentBrowserBin } from "./browser/agent-browser-service.js";
import type {
  RenderedPptxExportOptions,
  RenderedSlideCapture,
} from "./presentation-pptx-rendered.js";
import {
  compileRenderedSlidesToPptxBytes,
  tryExportPresentationHtmlViaHeadlessPptx,
} from "./presentation-pptx-rendered.js";
import type { PresentationAspectRatio } from "./surgical-edits.js";
import { parseCsvTable, parsePresentationDeckSlides, serializeCsvTable } from "./surgical-edits.js";

export type { RenderedSlideCapture };
export { compileRenderedSlidesToPptxBytes };

const execFileAsync = promisify(execFile);
const EMU_PER_PX = 9525;

const PPTX_ASPECT_PX: Readonly<Record<PresentationAspectRatio, { w: number; h: number }>> = {
  "16:9": { w: 1280, h: 720 },
  "4:3": { w: 1024, h: 768 },
  "9:16": { w: 720, h: 1280 },
  "1:1": { w: 960, h: 960 },
};

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function decodeHtmlEntities(text: string): string {
  return text
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'");
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim(),
  );
}

interface SlideExtractedContent {
  title: string;
  speakerNotes: string;
  blocks: Array<{ text: string; isHeading: boolean }>;
  imageSources: string[];
}

function extractSlideContent(
  bodyHtml: string,
  fallbackTitle: string,
  speakerNotes: string,
): SlideExtractedContent {
  const cleanedBody = bodyHtml
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

  const blocks: Array<{ text: string; isHeading: boolean }> = [];
  const blockRe = /<(h[1-6]|p|li|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match = blockRe.exec(cleanedBody);
  while (match !== null) {
    const tag = (match[1] ?? "").toLowerCase();
    const rawText = stripTags(match[2] ?? "");
    if (rawText) {
      blocks.push({
        text: tag === "li" ? `• ${rawText}` : rawText,
        isHeading: tag.startsWith("h"),
      });
    }
    match = blockRe.exec(cleanedBody);
  }

  if (blocks.length === 0) {
    const plain = stripTags(cleanedBody);
    if (plain) {
      for (const line of plain
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)) {
        blocks.push({ text: line, isHeading: false });
      }
    }
  }

  const imageSources: string[] = [];
  const imgRe = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  let imgMatch = imgRe.exec(cleanedBody);
  while (imgMatch !== null) {
    const src = imgMatch[1]?.trim();
    if (src) imageSources.push(src);
    imgMatch = imgRe.exec(cleanedBody);
  }

  const firstHeading = blocks.find((b) => b.isHeading)?.text;
  return {
    title: firstHeading || fallbackTitle,
    speakerNotes,
    blocks: blocks.slice(0, 14),
    imageSources: imageSources.slice(0, 2),
  };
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

export interface ExportPresentationToPptxOptions {
  title?: string | undefined;
  aspectRatio?: PresentationAspectRatio | undefined;
  resolveAssetBytes?:
    | ((src: string) => { bytes: Uint8Array; ext: "png" | "jpg" } | null)
    | undefined;
}

/**
 * Compiles Loom presentation HTML (`<section class="loom-slide" ...>`) into a genuine OpenXML
 * `.pptx` ZIP archive in pure Node using `fflate`.
 */
export function exportPresentationHtmlToPptxBytes(
  html: string,
  options?: ExportPresentationToPptxOptions,
): { bytes: Uint8Array; slideCount: number } {
  const parsedSlides = parsePresentationDeckSlides(html);
  const slides =
    parsedSlides.length > 0
      ? parsedSlides
      : [
          {
            index: 1,
            id: "slide-1",
            title: options?.title?.trim() || "演示文稿",
            bodyHtml: html,
            speakerNotes: "",
            start: 0,
            end: html.length,
            attrs: "",
          },
        ];

  const dims = PPTX_ASPECT_PX[options?.aspectRatio ?? "16:9"] ?? PPTX_ASPECT_PX["16:9"];
  const slideW = dims.w * EMU_PER_PX;
  const slideH = dims.h * EMU_PER_PX;

  const files: Record<string, Uint8Array> = {};
  const mediaFiles: Array<{ fileName: string; ext: "png" | "jpg"; bytes: Uint8Array }> = [];
  const slideRelIds: string[] = [];
  const notesContentTypeOverrides: string[] = [];
  const slideContentTypeOverrides: string[] = [];

  slides.forEach((slide, idx) => {
    const slideNum = idx + 1;
    const rId = `rId${slideNum + 1}`;
    slideRelIds.push(rId);

    const extracted = extractSlideContent(slide.bodyHtml, slide.title, slide.speakerNotes);
    const slideRels: string[] = [
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`,
    ];

    const resolvedImages: Array<{ rId: string; fileName: string }> = [];
    for (const src of extracted.imageSources) {
      const resolved = src.startsWith("data:image/")
        ? decodeDataUriImage(src)
        : (options?.resolveAssetBytes?.(src) ?? null);
      if (!resolved) continue;
      const mediaNum = mediaFiles.length + 1;
      const fileName = `image${mediaNum}.${resolved.ext}`;
      mediaFiles.push({ fileName, ext: resolved.ext, bytes: resolved.bytes });
      const imgRelId = `rId${slideRels.length + 1}`;
      slideRels.push(
        `<Relationship Id="${imgRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${fileName}"/>`,
      );
      resolvedImages.push({ rId: imgRelId, fileName });
    }

    const hasNotes = extracted.speakerNotes.trim().length > 0;
    if (hasNotes) {
      const notesRelId = `rId${slideRels.length + 1}`;
      slideRels.push(
        `<Relationship Id="${notesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${slideNum}.xml"/>`,
      );
      files[`ppt/notesSlides/notesSlide${slideNum}.xml`] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
          `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
          `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>` +
          `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN"/><a:t>${escapeXml(extracted.speakerNotes)}</a:t></a:r></a:p></p:txBody>` +
          `</p:sp></p:spTree></p:cSld></p:notes>`,
      );
      files[`ppt/notesSlides/_rels/notesSlide${slideNum}.xml.rels`] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide${slideNum}.xml"/>` +
          `</Relationships>`,
      );
      notesContentTypeOverrides.push(
        `<Override PartName="/ppt/notesSlides/notesSlide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`,
      );
    }

    const titleText = extracted.title || `Slide ${slideNum}`;
    const bodyParagraphs = extracted.blocks
      .filter((b, bi) => !(bi === 0 && b.isHeading && b.text === titleText))
      .map(
        (b) =>
          `<a:p><a:r><a:rPr lang="zh-CN" sz="${b.isHeading ? 2200 : 1600}" b="${b.isHeading ? "1" : "0"}"><a:solidFill><a:srgbClr val="1E293B"/></a:solidFill></a:rPr><a:t>${escapeXml(b.text)}</a:t></a:r></a:p>`,
      )
      .join("");

    const bodyBoxW =
      resolvedImages.length > 0 ? Math.round(slideW * 0.52) : Math.round(slideW * 0.86);
    const titleMarginX = Math.round(slideW * 0.06);
    const titleY = Math.round(slideH * 0.08);
    const titleW = Math.round(slideW * 0.88);
    const titleH = Math.round(slideH * 0.14);
    const bodyY = Math.round(slideH * 0.24);
    const bodyH = Math.round(slideH * 0.66);

    const picXml = resolvedImages
      .map((img, i) => {
        const picX = Math.round(slideW * 0.61);
        const picY = Math.round(slideH * (0.24 + i * 0.34));
        const picW = Math.round(slideW * 0.33);
        const picH = Math.round(slideH * 0.31);
        return (
          `<p:pic><p:nvPicPr><p:cNvPr id="${20 + i}" name="Image ${i + 1}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
          `<p:blipFill><a:blip r:embed="${img.rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
          `<p:spPr><a:xfrm><a:off x="${picX}" y="${picY}"/><a:ext cx="${picW}" cy="${picH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
        );
      })
      .join("");

    files[`ppt/slides/slide${slideNum}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
        `<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>` +
        `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
        `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr><a:xfrm><a:off x="${titleMarginX}" y="${titleY}"/><a:ext cx="${titleW}" cy="${titleH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
        `<p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="2800" b="1"><a:solidFill><a:srgbClr val="141518"/></a:solidFill></a:rPr><a:t>${escapeXml(titleText)}</a:t></a:r></a:p></p:txBody></p:sp>` +
        (bodyParagraphs
          ? `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
            `<p:spPr><a:xfrm><a:off x="${titleMarginX}" y="${bodyY}"/><a:ext cx="${bodyBoxW}" cy="${bodyH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
            `<p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${bodyParagraphs}</p:txBody></p:sp>`
          : "") +
        picXml +
        `</p:spTree></p:cSld></p:sld>`,
    );

    files[`ppt/slides/_rels/slide${slideNum}.xml.rels`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slideRels.join("")}</Relationships>`,
    );

    slideContentTypeOverrides.push(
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
      slideContentTypeOverrides.join("") +
      notesContentTypeOverrides.join("") +
      `</Types>`,
  );

  files["_rels/.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>` +
      `</Relationships>`,
  );

  const presentationRels = [
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>`,
    ...slides.map(
      (_, i) =>
        `<Relationship Id="${slideRelIds[i]}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`,
    ),
    `<Relationship Id="rId${slides.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>`,
  ];

  files["ppt/_rels/presentation.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presentationRels.join("")}</Relationships>`,
  );

  files["ppt/presentation.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
      `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
      `<p:sldIdLst>${slides
        .map((_, i) => `<p:sldId id="${256 + i}" r:id="${slideRelIds[i]}"/>`)
        .join("")}</p:sldIdLst>` +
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

  const bytes = zipSync(files, { level: 6 });
  return { bytes, slideCount: slides.length };
}

/**
 * High-fidelity async PPTX exporter for backend/chat execution: renders the 1280×720 stage in
 * headless browser to preserve real backgrounds, coordinates, native shapes, editable text boxes,
 * and 2x HiDPI rasterized `<svg>` charts, falling back to `exportPresentationHtmlToPptxBytes` only
 * if headless browser is unavailable.
 */
export async function exportPresentationHtmlToPptxRenderedBytes(
  html: string,
  options?: ExportPresentationToPptxOptions & RenderedPptxExportOptions,
): Promise<{
  readonly bytes: Uint8Array;
  readonly slideCount: number;
  readonly engine: "rendered-dom" | "static-fallback";
}> {
  const rendered = await tryExportPresentationHtmlViaHeadlessPptx(html, options).catch(() => null);
  if (rendered) return rendered;
  const fallback = exportPresentationHtmlToPptxBytes(html, options);
  return { ...fallback, engine: "static-fallback" };
}

/** Converts CSV text into clean normalized CSV, TSV, or structured JSON array rows. */
export function exportTableToFormat(csv: string, format: "csv" | "tsv" | "json"): string {
  const parsed = parseCsvTable(csv);
  if (format === "csv") {
    return serializeCsvTable(parsed);
  }
  if (format === "tsv") {
    const sanitizeTsv = (cell: string) => cell.replaceAll("\t", " ").replaceAll("\n", " ");
    const lines = [
      parsed.columns.map(sanitizeTsv).join("\t"),
      ...parsed.rows.map((row) => row.map(sanitizeTsv).join("\t")),
    ];
    return `${lines.join("\n")}\n`;
  }
  const objects = parsed.rows.map((row) => {
    const record: Record<string, string> = {};
    parsed.columns.forEach((col, i) => {
      record[col || `col_${i + 1}`] = row[i] ?? "";
    });
    return record;
  });
  return `${JSON.stringify(objects, null, 2)}\n`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function markdownToPrintableHtml(markdown: string, title: string): string {
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  const htmlParts: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (/^###\s+(.+)$/.test(line)) {
      htmlParts.push(`<h3>${escapeHtml(line.replace(/^###\s+/, ""))}</h3>`);
    } else if (/^##\s+(.+)$/.test(line)) {
      htmlParts.push(`<h2>${escapeHtml(line.replace(/^##\s+/, ""))}</h2>`);
    } else if (/^#\s+(.+)$/.test(line)) {
      htmlParts.push(`<h1>${escapeHtml(line.replace(/^#\s+/, ""))}</h1>`);
    } else if (/^[-*]\s+(.+)$/.test(line)) {
      htmlParts.push(`<p class="li">• ${escapeHtml(line.replace(/^[-*]\s+/, ""))}</p>`);
    } else if (!line.trim()) {
      htmlParts.push('<div class="spacer"></div>');
    } else {
      htmlParts.push(`<p>${escapeHtml(line)}</p>`);
    }
  }
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(
    title,
  )}</title><style>
@page { size: A4; margin: 18mm 16mm; }
body { font-family: "PingFang SC", "Noto Sans SC", -apple-system, sans-serif; color: #141518; line-height: 1.7; font-size: 13.5px; max-width: 740px; margin: 0 auto; }
h1 { font-size: 24px; margin: 0 0 14px; font-weight: 600; }
h2 { font-size: 18px; margin: 22px 0 8px; font-weight: 600; border-bottom: 1px solid #e6e7eb; padding-bottom: 4px; }
h3 { font-size: 15px; margin: 16px 0 6px; font-weight: 600; }
p { margin: 6px 0; }
.li { padding-left: 12px; }
.spacer { height: 6px; }
</style></head><body>${htmlParts.join("\n")}</body></html>`;
}

function verifyPdfWritten(outputPath: string): number {
  if (!existsSync(outputPath)) return 0;
  const buf = readFileSync(outputPath);
  if (buf.length < 8 || !buf.subarray(0, 5).equals(Buffer.from("%PDF-"))) return 0;
  return buf.length;
}

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter((p): p is string => Boolean(p));

/**
 * Renders HTML or Markdown into a real PDF on disk via `agent-browser pdf` or headless Chromium.
 */
export async function exportHtmlOrMarkdownToPdf(
  content: string,
  options: {
    format: "html" | "markdown";
    outputPath: string;
    title?: string | undefined;
    landscape?: boolean | undefined;
    baseDir?: string | undefined;
  },
): Promise<{ ok: true; path: string; bytes: number; engine: string }> {
  const html =
    options.format === "markdown"
      ? markdownToPrintableHtml(content, options.title?.trim() || "DesignPod Document")
      : options.baseDir && !/<base\b/i.test(content)
        ? content.replace(
            /<head\b[^>]*>/i,
            (m) => `${m}<base href="file://${options.baseDir!.replace(/\/+$/, "")}/" />`,
          )
        : content;

  mkdirSync(dirname(options.outputPath), { recursive: true });
  const tempDir = mkdtempSync(join(tmpdir(), "loom-pdf-export-"));
  const htmlPath = join(tempDir, "document.html");
  const tempPdfPath = join(tempDir, "output.pdf");
  const sessionId = `loom-pdf-${randomUUID().slice(0, 12)}`;
  writeFileSync(htmlPath, html, "utf8");

  try {
    // 1. Try agent-browser pdf first (using the bundled or configured binary)
    const env = { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH ?? ""}` };
    const browserBin = resolveAgentBrowserBin(env);
    try {
      await execFileAsync(browserBin, ["--session", sessionId, "open", `file://${htmlPath}`], {
        encoding: "utf8",
        timeout: 18_000,
        env,
      });
      await execFileAsync(browserBin, ["--session", sessionId, "wait", "400"], {
        encoding: "utf8",
        timeout: 10_000,
        env,
      });
      await execFileAsync(browserBin, ["--session", sessionId, "pdf", tempPdfPath], {
        encoding: "utf8",
        timeout: 20_000,
        env,
      });
      await execFileAsync(browserBin, ["--session", sessionId, "close"], {
        encoding: "utf8",
        timeout: 5_000,
        env,
      }).catch(() => undefined);
      const bytes = verifyPdfWritten(tempPdfPath);
      if (bytes > 0) {
        writeFileAtomicSync(options.outputPath, readFileSync(tempPdfPath));
        return { ok: true, path: options.outputPath, bytes, engine: "agent-browser" };
      }
    } catch {
      await execFileAsync(browserBin, ["--session", sessionId, "close"], {
        encoding: "utf8",
        timeout: 4_000,
        env,
      }).catch(() => undefined);
    }

    // 2. Fallback to system headless Chrome/Chromium
    for (const chromeBin of CHROME_CANDIDATES) {
      if (!existsSync(chromeBin)) continue;
      try {
        await execFileAsync(
          chromeBin,
          [
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--print-to-pdf-no-header",
            `--print-to-pdf=${tempPdfPath}`,
            `file://${htmlPath}`,
          ],
          { encoding: "utf8", timeout: 20_000 },
        );
        const bytes = verifyPdfWritten(tempPdfPath);
        if (bytes > 0) {
          writeFileAtomicSync(options.outputPath, readFileSync(tempPdfPath));
          return { ok: true, path: options.outputPath, bytes, engine: "chromium-headless" };
        }
      } catch {
        // Try next candidate
      }
    }

    throw new Error(
      "PDF export requires `agent-browser` or a local Chrome/Chromium installation, neither of which produced a valid PDF.",
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}
