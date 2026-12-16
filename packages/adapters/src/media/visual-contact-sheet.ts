import { getLogger } from "@designpod/logging";

export interface ContactSheetTileInput {
  readonly slot: number;
  readonly label: string;
  readonly bytes: Buffer;
}

export interface ComposedContactSheet {
  readonly bytes: Buffer;
  readonly mime: "image/jpeg";
  readonly width: number;
  readonly height: number;
  readonly slots: readonly number[];
}

export interface ExtractedDominantColor {
  readonly hex: string;
  readonly weight: number;
}

export interface ExtractedPaletteResult {
  readonly colors: readonly ExtractedDominantColor[];
  readonly tone: "light" | "dark";
}

const MAX_INPUT_PIXELS = 50_000_000;
const SINGLE_TILE_MAX_EDGE = 768;
const GRID_TILE_WIDTH = 640;
const GRID_TILE_HEIGHT = 480;
const GRID_GUTTER = 24;
const GRID_PAD = 24;
const JPEG_QUALITY = 80;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildCornerBadgeSvg(slot: number, label: string): Buffer {
  const cleanLabel = label.trim().slice(0, 14);
  const text = cleanLabel ? `#${slot} ${cleanLabel}` : `#${slot}`;
  const width = Math.min(220, Math.max(58, text.length * 14 + 22));
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="34">`,
    `<rect x="0" y="0" width="${width}" height="34" rx="7" fill="#111111" fill-opacity="0.92"/>`,
    `<text x="11" y="23" font-family="sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">${escapeXml(text)}</text>`,
    "</svg>",
  ].join("");
  return Buffer.from(svg, "utf8");
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

/**
 * Extracts top 4 dominant colors and light/dark polarity locally with zero LLM tokens.
 */
export async function extractDominantColors(bytes: Buffer): Promise<ExtractedPaletteResult | null> {
  if (!bytes || bytes.byteLength === 0) return null;
  try {
    const { default: sharp } = await import("sharp");
    const { data, info } = await sharp(bytes, {
      limitInputPixels: MAX_INPUT_PIXELS,
      animated: false,
    })
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize(24, 24, { fit: "cover" })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const pixels = info.width * info.height;
    if (pixels === 0) return null;

    // Quantize RGB into 5-bit buckets (32x32x32) to group visually close colors cleanly.
    const buckets = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();
    let luminanceSum = 0;
    for (let i = 0; i < data.length; i += 3) {
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      luminanceSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const prev = buckets.get(key);
      if (prev) {
        prev.count += 1;
        prev.rSum += r;
        prev.gSum += g;
        prev.bSum += b;
      } else {
        buckets.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
      }
    }

    const sorted = [...buckets.values()].sort((a, b) => b.count - a.count);
    const chosen: Array<{ r: number; g: number; b: number; count: number }> = [];
    for (const bucket of sorted) {
      const r = bucket.rSum / bucket.count;
      const g = bucket.gSum / bucket.count;
      const b = bucket.bSum / bucket.count;
      const tooClose = chosen.some((c) => {
        const dr = c.r - r;
        const dg = c.g - g;
        const db = c.b - b;
        return dr * dr + dg * dg + db * db < 32 * 32;
      });
      if (!tooClose) {
        chosen.push({ r, g, b, count: bucket.count });
        if (chosen.length >= 4) break;
      }
    }

    const totalChosen = chosen.reduce((acc, item) => acc + item.count, 0) || pixels;
    const colors: ExtractedDominantColor[] = chosen.map((c) => ({
      hex: rgbToHex(c.r, c.g, c.b),
      weight: Number((c.count / totalChosen).toFixed(2)),
    }));
    const avgLuminance = luminanceSum / pixels;
    return {
      colors,
      tone: avgLuminance < 128 ? "dark" : "light",
    };
  } catch (error) {
    getLogger().warn("visual_contact_sheet.palette_failed", { error });
    return null;
  }
}

/**
 * Combines a slide deck cover image and its second content slide side-by-side into one tile
 * so the model sees both cover aesthetics and body layout/typography in a single grid slot.
 */
export async function composeSlideDualPreview(
  coverBytes: Buffer,
  secondSlideBytes: Buffer,
): Promise<Buffer | null> {
  try {
    const { default: sharp } = await import("sharp");
    const cellW = 640;
    const cellH = 360;
    const gap = 16;
    const pad = 12;
    const totalW = pad * 2 + cellW * 2 + gap;
    const totalH = pad * 2 + cellH;

    const [left, right] = await Promise.all([
      sharp(coverBytes, { limitInputPixels: MAX_INPUT_PIXELS, animated: false })
        .rotate()
        .flatten({ background: "#ffffff" })
        .resize(cellW, cellH, { fit: "contain", background: "#f5f5f5" })
        .png()
        .toBuffer(),
      sharp(secondSlideBytes, { limitInputPixels: MAX_INPUT_PIXELS, animated: false })
        .rotate()
        .flatten({ background: "#ffffff" })
        .resize(cellW, cellH, { fit: "contain", background: "#f5f5f5" })
        .png()
        .toBuffer(),
    ]);

    return await sharp({
      create: {
        width: totalW,
        height: totalH,
        channels: 3,
        background: "#ffffff",
      },
    })
      .composite([
        { input: left, left: pad, top: pad },
        { input: right, left: pad + cellW + gap, top: pad },
      ])
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer();
  } catch (error) {
    getLogger().warn("visual_contact_sheet.slide_dual_failed", { error });
    return null;
  }
}

/**
 * Prepares 1 to 4 visual tiles for token-efficient VLM analysis:
 * - 1 tile: downscales longest edge to <= 768px JPEG.
 * - 2..4 tiles: stitches a 2x2 contact sheet with wide white gutters and bold `#1..#4` corner labels.
 */
export async function composeVisualContactSheet(
  tiles: readonly ContactSheetTileInput[],
): Promise<ComposedContactSheet | null> {
  if (tiles.length === 0) return null;
  const limited = tiles.slice(0, 4);
  try {
    const { default: sharp } = await import("sharp");

    if (limited.length === 1) {
      const only = limited[0]!;
      const result = await sharp(only.bytes, {
        limitInputPixels: MAX_INPUT_PIXELS,
        animated: false,
      })
        .rotate()
        .flatten({ background: "#ffffff" })
        .resize(SINGLE_TILE_MAX_EDGE, SINGLE_TILE_MAX_EDGE, {
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality: JPEG_QUALITY })
        .toBuffer({ resolveWithObject: true });

      return {
        bytes: result.data,
        mime: "image/jpeg",
        width: result.info.width,
        height: result.info.height,
        slots: [only.slot],
      };
    }

    const cols = 2;
    const rows = limited.length <= 2 ? 1 : 2;
    const canvasWidth = GRID_PAD * 2 + cols * GRID_TILE_WIDTH + (cols - 1) * GRID_GUTTER;
    const canvasHeight = GRID_PAD * 2 + rows * GRID_TILE_HEIGHT + (rows - 1) * GRID_GUTTER;

    const composites: Array<{ input: Buffer; left: number; top: number }> = [];
    const includedSlots: number[] = [];

    for (let i = 0; i < limited.length; i += 1) {
      const tile = limited[i]!;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = GRID_PAD + col * (GRID_TILE_WIDTH + GRID_GUTTER);
      const y = GRID_PAD + row * (GRID_TILE_HEIGHT + GRID_GUTTER);

      try {
        const rendered = await sharp(tile.bytes, {
          limitInputPixels: MAX_INPUT_PIXELS,
          animated: false,
        })
          .rotate()
          .flatten({ background: "#ffffff" })
          .resize(GRID_TILE_WIDTH, GRID_TILE_HEIGHT, {
            fit: "contain",
            background: "#f4f4f5",
          })
          .png()
          .toBuffer();

        composites.push({ input: rendered, left: x, top: y });
        composites.push({
          input: buildCornerBadgeSvg(tile.slot, tile.label),
          left: x + 10,
          top: y + 10,
        });
        includedSlots.push(tile.slot);
      } catch (error) {
        getLogger().warn("visual_contact_sheet.tile_decode_failed", {
          error,
          slot: tile.slot,
        });
      }
    }

    if (includedSlots.length === 0) return null;

    const output = await sharp({
      create: {
        width: canvasWidth,
        height: canvasHeight,
        channels: 3,
        background: "#ffffff",
      },
    })
      .composite(composites)
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer({ resolveWithObject: true });

    return {
      bytes: output.data,
      mime: "image/jpeg",
      width: output.info.width,
      height: output.info.height,
      slots: includedSlots,
    };
  } catch (error) {
    getLogger().warn("visual_contact_sheet.compose_failed", { error });
    return null;
  }
}
