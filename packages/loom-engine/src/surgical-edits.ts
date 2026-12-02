import { randomUUID } from "node:crypto";

export interface PresentationSlideSpan {
  index: number;
  id: string;
  title: string;
  bodyHtml: string;
  start: number;
  end: number;
  attrs: string;
}

export interface EditPresentationSlideInput {
  action?: "update" | "add" | "delete" | undefined;
  slideIndex?: number | undefined;
  title?: string | undefined;
  bodyHtml?: string | undefined;
  speakerNotes?: string | undefined;
}

export interface EditPresentationSlideResult {
  html: string;
  slideIndex: number;
  slideCount: number;
  action: "update" | "add" | "delete";
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function parseDeckSlides(html: string): PresentationSlideSpan[] {
  const regex = /<section\b([^>]*)>([\s\S]*?)<\/section>/gi;
  const slides: PresentationSlideSpan[] = [];
  let match = regex.exec(html);
  while (match !== null) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    if (/data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(attrs)) {
      const idx = slides.length + 1;
      const titleAttr = attrs.match(/data-slide-title=["']([^"']*)["']/i)?.[1]?.trim();
      const slideId = attrs.match(/data-slide-id=["']([^"']+)["']/i)?.[1] ?? `slide-${idx}`;
      slides.push({
        index: idx,
        id: slideId,
        title: titleAttr || `第 ${idx} 页`,
        bodyHtml: body.trim(),
        start: match.index,
        end: match.index + match[0].length,
        attrs,
      });
    }
    match = regex.exec(html);
  }
  return slides;
}

function upsertAttribute(attrs: string, name: string, value: string): string {
  const escaped = escapeHtmlAttr(value);
  const attrPattern = new RegExp(`${name}=["'][^"']*["']`, "i");
  if (attrPattern.test(attrs)) {
    return attrs.replace(attrPattern, `${name}="${escaped}"`);
  }
  return `${attrs} ${name}="${escaped}"`;
}

export function editPresentationSlide(
  html: string,
  input: EditPresentationSlideInput,
): EditPresentationSlideResult {
  const slides = parseDeckSlides(html);
  if (slides.length === 0) {
    throw new Error("No <section data-loom-slide> slides found in deck.");
  }

  const action = input.action ?? "update";
  const requestedIndex =
    typeof input.slideIndex === "number" && Number.isFinite(input.slideIndex)
      ? Math.trunc(input.slideIndex)
      : slides.length;

  if (action === "add") {
    const body = input.bodyHtml?.trim() ?? "";
    if (!body) {
      throw new Error("body_html is required when slide_action is 'add'.");
    }
    const newNumber = slides.length + 1;
    const newTitle = input.title?.trim() || `第 ${newNumber} 页`;
    const notesAttr =
      input.speakerNotes !== undefined && input.speakerNotes !== ""
        ? ` data-speaker-notes="${escapeHtmlAttr(input.speakerNotes)}"`
        : "";
    const slideTag = `<section class="loom-slide" data-loom-slide="1" data-slide-id="slide-${randomUUID().slice(0, 8)}" data-slide-title="${escapeHtmlAttr(newTitle)}"${notesAttr}>\n${body}\n</section>`;
    const clampedIndex = Math.min(Math.max(requestedIndex, 1), slides.length);
    const anchor = slides[clampedIndex - 1]!;
    const nextHtml = `${html.slice(0, anchor.end)}\n${slideTag}${html.slice(anchor.end)}`;
    return {
      html: nextHtml,
      slideIndex: clampedIndex + 1,
      slideCount: slides.length + 1,
      action: "add",
    };
  }

  if (action === "delete") {
    if (slides.length <= 1) {
      throw new Error("Cannot delete the last remaining slide.");
    }
    if (requestedIndex < 1 || requestedIndex > slides.length) {
      throw new Error(`Invalid slide_index: ${requestedIndex} (deck has ${slides.length} slides).`);
    }
    const target = slides[requestedIndex - 1]!;
    const nextHtml = `${html.slice(0, target.start)}${html.slice(target.end)}`;
    return {
      html: nextHtml,
      slideIndex: requestedIndex,
      slideCount: slides.length - 1,
      action: "delete",
    };
  }

  if (requestedIndex < 1 || requestedIndex > slides.length) {
    throw new Error(`Invalid slide_index: ${requestedIndex} (deck has ${slides.length} slides).`);
  }
  const target = slides[requestedIndex - 1]!;
  const nextBody = input.bodyHtml !== undefined ? input.bodyHtml.trim() : target.bodyHtml;
  let nextAttrs = target.attrs;
  if (input.title !== undefined) {
    nextAttrs = upsertAttribute(nextAttrs, "data-slide-title", input.title);
  }
  if (input.speakerNotes !== undefined) {
    nextAttrs = upsertAttribute(nextAttrs, "data-speaker-notes", input.speakerNotes);
  }
  const replacement = `<section${nextAttrs}>\n${nextBody}\n</section>`;
  const nextHtml = `${html.slice(0, target.start)}${replacement}${html.slice(target.end)}`;
  return {
    html: nextHtml,
    slideIndex: requestedIndex,
    slideCount: slides.length,
    action: "update",
  };
}

export interface PatchWebpageHtmlInput {
  find?: string | undefined;
  replace?: string | undefined;
  appendBody?: string | undefined;
}

export interface PatchWebpageHtmlResult {
  html: string;
  mode: "replace" | "append_body";
}

export function patchWebpageHtml(
  html: string,
  input: PatchWebpageHtmlInput,
): PatchWebpageHtmlResult {
  if (typeof input.find === "string" && input.find.length > 0) {
    if (!html.includes(input.find)) {
      throw new Error("Target snippet not found in webpage HTML.");
    }
    return {
      html: html.replace(input.find, input.replace ?? ""),
      mode: "replace",
    };
  }
  if (typeof input.appendBody === "string" && input.appendBody.trim().length > 0) {
    const snippet = input.appendBody;
    const nextHtml = html.includes("</body>")
      ? html.replace("</body>", `${snippet}\n</body>`)
      : `${html}\n${snippet}`;
    return {
      html: nextHtml,
      mode: "append_body",
    };
  }
  throw new Error("Provide either 'find' (+ optional 'replace') or 'append_body'.");
}

export interface UpdateReasoningWhiteboardInput {
  addNote?: string | undefined;
  markdown?: string | undefined;
  title?: string | undefined;
}

export interface UpdateReasoningWhiteboardResult {
  json: string;
  notesCount: number;
}

export function updateReasoningWhiteboard(
  rawJson: string,
  input: UpdateReasoningWhiteboardInput,
): UpdateReasoningWhiteboardResult {
  let doc: Record<string, unknown> = {};
  if (rawJson.trim()) {
    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        doc = { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      doc = {};
    }
  }

  const existingNotes = Array.isArray(doc.aiAddedNotes) ? [...doc.aiAddedNotes] : [];
  const existingMd = typeof doc.aiContextMarkdown === "string" ? doc.aiContextMarkdown : "";
  const noteText = input.addNote?.trim() ?? "";

  if (noteText) {
    existingNotes.push({
      id: `note-${randomUUID().slice(0, 8)}`,
      text: noteText,
      createdAt: new Date().toISOString(),
    });
    doc.aiAddedNotes = existingNotes;
    const heading = input.title?.trim() || "思考白板";
    doc.aiContextMarkdown = existingMd
      ? `${existingMd}\n- ${noteText}`
      : `# ${heading}\n\n- ${noteText}`;
  }

  if (input.markdown !== undefined) {
    doc.aiContextMarkdown = input.markdown;
  }

  doc.updatedAt = new Date().toISOString();
  return {
    json: `${JSON.stringify(doc, null, 2)}\n`,
    notesCount: existingNotes.length,
  };
}
