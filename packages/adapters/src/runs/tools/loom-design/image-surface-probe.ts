import sharp from "sharp";

export type RecommendedImageComposition =
  | "floating-cutout"
  | "seamless-melt"
  | "multiply-blend"
  | "lighten-blend"
  | "full-bleed-edge";

export interface GeneratedImageSurfaceReport {
  readonly width: number;
  readonly height: number;
  readonly aspectRatio: number;
  readonly hasRealAlpha: boolean;
  readonly transparentBorderRatio: number;
  readonly edgeColorHex: string;
  readonly edgeLuminance: number;
  readonly edgeUniformity: number;
  readonly deltaToSlideBg: number;
  readonly hasCheckerboardArtifact: boolean;
  readonly recommendedComposition: RecommendedImageComposition;
}

function parseHexRgb(hex: string | undefined): readonly [number, number, number] | null {
  if (!hex) return null;
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const h = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${h(r)}${h(g)}${h(b)}`;
}

function relLuminance(r: number, g: number, b: number): number {
  const c = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}

function rgbDistance(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function medianInt(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/**
 * Deterministically inspects a generated image's actual pixels (real alpha channel, border color,
 * edge uniformity, checkerboard artifacts, and distance to slide background hex) so slide layout
 * NEVER guesses blind CSS treatments.
 */
export async function inspectGeneratedImageSurface(
  bytes: Buffer,
  targetBgHex?: string,
): Promise<GeneratedImageSurfaceReport> {
  const meta = await sharp(bytes).metadata();
  const origW = meta.width ?? 1024;
  const origH = meta.height ?? 1024;
  const { data, info } = await sharp(bytes)
    .resize({ width: 96, height: 96, fit: "inside", kernel: "nearest" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const borderThickness = Math.max(1, Math.min(3, Math.floor(Math.min(w, h) / 12)));

  let borderTotal = 0;
  let borderTransparent = 0;
  const opaqueRs: number[] = [];
  const opaqueGs: number[] = [];
  const opaqueBs: number[] = [];
  const opaquePixels: Array<readonly [number, number, number]> = [];

  // Sample border ring pixels
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const onBorder =
        y < borderThickness ||
        y >= h - borderThickness ||
        x < borderThickness ||
        x >= w - borderThickness;
      if (!onBorder) continue;
      const off = (y * w + x) * 4;
      const r = data[off]!;
      const g = data[off + 1]!;
      const b = data[off + 2]!;
      const a = data[off + 3]!;
      borderTotal += 1;
      if (a < 25) {
        borderTransparent += 1;
      } else {
        opaqueRs.push(r);
        opaqueGs.push(g);
        opaqueBs.push(b);
        opaquePixels.push([r, g, b]);
      }
    }
  }

  const transparentBorderRatio = borderTotal > 0 ? borderTransparent / borderTotal : 0;
  const hasRealAlpha = Boolean(meta.hasAlpha) && transparentBorderRatio >= 0.15;

  const medRgb: readonly [number, number, number] = [
    medianInt(opaqueRs),
    medianInt(opaqueGs),
    medianInt(opaqueBs),
  ];
  const edgeColorHex = rgbToHex(medRgb[0], medRgb[1], medRgb[2]);
  const edgeLuminance = relLuminance(medRgb[0], medRgb[1], medRgb[2]);

  let uniformHits = 0;
  let neutralBrightCount = 0;
  let lightGreyCount = 0;
  let nearWhiteCount = 0;
  for (const px of opaquePixels) {
    if (rgbDistance(px, medRgb) <= 28) uniformHits += 1;
    const maxC = Math.max(px[0], px[1], px[2]);
    const minC = Math.min(px[0], px[1], px[2]);
    if (maxC - minC <= 18 && minC >= 165) {
      neutralBrightCount += 1;
      if (maxC >= 232) nearWhiteCount += 1;
      else if (maxC >= 175 && maxC <= 224) lightGreyCount += 1;
    }
  }
  const edgeUniformity = opaquePixels.length > 0 ? uniformHits / opaquePixels.length : 0;

  // Detect fake Photoshop transparency checkerboard (bimodal neutral white + light-grey grid on border)
  let alternatingTransitions = 0;
  let totalEdgeSteps = 0;
  const checkRow = (y: number): void => {
    let prevBright: number | null = null;
    for (let x = 0; x < w; x += 1) {
      const off = (y * w + x) * 4;
      if (data[off + 3]! < 25) continue;
      const r = data[off]!;
      const g = data[off + 1]!;
      const b = data[off + 2]!;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      const lum = (r + g + b) / 3;
      if (sat <= 18 && lum >= 170) {
        if (prevBright !== null && Math.abs(lum - prevBright) >= 22) {
          alternatingTransitions += 1;
        }
        prevBright = lum;
      } else {
        prevBright = null;
      }
      totalEdgeSteps += 1;
    }
  };
  checkRow(0);
  checkRow(h - 1);
  const neutralRatio = opaquePixels.length > 0 ? neutralBrightCount / opaquePixels.length : 0;
  const hasCheckerboardArtifact =
    !hasRealAlpha &&
    neutralRatio >= 0.65 &&
    nearWhiteCount >= opaquePixels.length * 0.18 &&
    lightGreyCount >= opaquePixels.length * 0.18 &&
    totalEdgeSteps > 0 &&
    alternatingTransitions / totalEdgeSteps >= 0.08;

  const targetRgb = parseHexRgb(targetBgHex);
  const deltaToSlideBg = targetRgb ? Math.round(rgbDistance(medRgb, targetRgb)) : 999;
  const targetIsLight = targetRgb
    ? relLuminance(targetRgb[0], targetRgb[1], targetRgb[2]) >= 0.45
    : true;

  let recommendedComposition: RecommendedImageComposition;
  if (hasRealAlpha) {
    recommendedComposition = "floating-cutout";
  } else if (hasCheckerboardArtifact) {
    recommendedComposition = "full-bleed-edge";
  } else if (edgeUniformity >= 0.8 && deltaToSlideBg <= 38) {
    recommendedComposition = "seamless-melt";
  } else if (edgeUniformity >= 0.85 && targetIsLight && edgeLuminance >= 0.88) {
    recommendedComposition = "multiply-blend";
  } else if (edgeUniformity >= 0.85 && !targetIsLight && edgeLuminance <= 0.08) {
    recommendedComposition = "lighten-blend";
  } else {
    recommendedComposition = "full-bleed-edge";
  }

  return {
    width: origW,
    height: origH,
    aspectRatio: Number((origW / Math.max(1, origH)).toFixed(2)),
    hasRealAlpha,
    transparentBorderRatio: Number(transparentBorderRatio.toFixed(2)),
    edgeColorHex,
    edgeLuminance: Number(edgeLuminance.toFixed(2)),
    edgeUniformity: Number(edgeUniformity.toFixed(2)),
    deltaToSlideBg,
    hasCheckerboardArtifact,
    recommendedComposition,
  };
}

/** Converts real pixel probe measurements into an unmistakable layout & CSS contract for the slide author. */
export function formatImageSurfaceDirective(
  report: GeneratedImageSurfaceReport,
  slideBgHex?: string,
): string {
  const ground = slideBgHex || "var(--bg)";
  const summary = `实测图片像素：${report.width}×${report.height}（宽高比 ${report.aspectRatio}）｜真透明通道=${report.hasRealAlpha ? "是" : "否"}｜四边主色=${report.edgeColorHex}（纯度 ${Math.round(report.edgeUniformity * 100)}%，与页底 ${ground} 色差 Δ=${report.deltaToSlideBg}）`;
  switch (report.recommendedComposition) {
    case "floating-cutout":
      return `${summary} → **采用【真透明悬浮 / Z 轴分层压字】**：图片自带已验证的真 RGBA 透明底，去外框（\`border:none; background:transparent;\`），\`object-fit:contain;\` 并在主体底部放一层独立静态 \`radial-gradient\` 接触影（**严禁在动效层叠加耗性能的 \`filter: drop-shadow(...)\`**）。在封面或产品高潮页可大胆做 **Apple Keynote 级 Z 轴景深压字**——大号展示标题放在 \`data-loom-z-bg\`（\`z-index:1\`），透明主体图放在 \`data-loom-z-fg\`（\`z-index:2\`）让物体边缘自然压过标题边缘（确保文字核心部分仍一眼可读），打造电影海报级空间层次！`;
    case "seamless-melt":
      return `${summary} → **采用【四边全向融底】**：图片四边纯色几乎等于页底，去边框，给容器或 \`<img>\` 加**四边全向羽化遮罩**（\`mask-image: linear-gradient(90deg, transparent 0%, #000 12%, #000 88%, transparent 100%), linear-gradient(180deg, transparent 0%, #000 12%, #000 88%, transparent 100%); mask-composite: intersect; -webkit-mask-composite: source-in;\`）彻底消掉上下左右任何色差边！`;
    case "multiply-blend":
      return `${summary} → **采用【正片叠底去白底】**：图片为纯白棚拍底（浅色页），去边框，直接给 \`<img>\` 写 \`mix-blend-mode: multiply; object-fit: contain;\`（并配轻微四边羽化），白色背景会 100% 透明融进浅色纸面，零矩形方边！`;
    case "lighten-blend":
      return `${summary} → **采用【变亮去黑底】**：图片为纯黑棚拍底（暗色页），去边框，直接给 \`<img>\` 写 \`mix-blend-mode: lighten; object-fit: contain;\`（并配四边径向羽化），黑色背景自然融进深色画布，零硬切白边！`;
    default:
      return `${summary} → **采用【干净贴边满出血 / 完整画幅】**：图片为完整实拍或四边与页底存在明显色差（**严禁**强行假装透明抠图、**严禁**只羽化一边而露出难看的上下硬切色差边、**严禁**乱加 45° 斜切 \`clip-path\` 留黑角）。请做干脆利落的**半屏满出血贴边画幅**（干净贴齐右/左/顶画布边，底部严格停在 \`bottom: 64px\` 以上**绝不遮挡页脚与页码**），\`object-fit: cover\` 呈现完整画面。`;
  }
}
