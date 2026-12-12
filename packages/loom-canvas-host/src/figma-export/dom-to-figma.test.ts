// @vitest-environment jsdom
import { extractFigmaClipboardPayload } from "@designpod/canvas-contracts";
import { inflateSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convertDocumentToFigmaClipboard } from "./dom-to-figma";
import { clearBakedGlyphCacheForTests } from "./glyph-baker";

interface DecodedSchemaField {
  readonly name: string;
  readonly rawType: number;
  readonly isArray: boolean;
  readonly value: number;
}

interface DecodedSchemaDef {
  readonly name: string;
  readonly kind: "ENUM" | "STRUCT" | "MESSAGE";
  readonly fields: DecodedSchemaField[];
}

const PRIMITIVE_TYPES = [
  "bool",
  "byte",
  "int",
  "uint",
  "float",
  "string",
  "int64",
  "uint64",
] as const;
const SCHEMA_KINDS = ["ENUM", "STRUCT", "MESSAGE"] as const;

class TestKiwiReader {
  private offset = 0;
  private readonly view: DataView;
  private readonly utf8 = new TextDecoder();

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  readByte(): number {
    if (this.offset >= this.bytes.length) throw new Error("EOF");
    return this.bytes[this.offset++]!;
  }

  readVarUint(): number {
    let val = 0;
    let shift = 0;
    let b = 0;
    do {
      b = this.readByte();
      val |= (b & 127) << shift;
      shift += 7;
    } while ((b & 128) !== 0);
    return val >>> 0;
  }

  readVarInt(): number {
    const v = this.readVarUint() | 0;
    return (v & 1) !== 0 ? ~(v >>> 1) : v >>> 1;
  }

  readVarFloat(): number {
    const first = this.readByte();
    if (first === 0) return 0;
    let bits = first | (this.readByte() << 8) | (this.readByte() << 16) | (this.readByte() << 24);
    bits = (bits << 23) | (bits >>> 9);
    const buf = new ArrayBuffer(4);
    const dv = new DataView(buf);
    dv.setInt32(0, bits, true);
    return dv.getFloat32(0, true);
  }

  readString(): string {
    const start = this.offset;
    while (this.offset < this.bytes.length && this.bytes[this.offset] !== 0) this.offset += 1;
    const str = this.utf8.decode(this.bytes.subarray(start, this.offset));
    this.offset += 1;
    return str;
  }

  readByteArray(): Uint8Array {
    const len = this.readVarUint();
    const out = this.bytes.slice(this.offset, this.offset + len);
    this.offset += len;
    return out;
  }

  readUint32LE(at: number): number {
    return this.view.getUint32(at, true);
  }
}

function decodeFigKiwiPayload(html: string): {
  prelude: string;
  version: number;
  message: {
    type: string;
    nodeChanges: Array<Record<string, unknown>>;
    blobs: Array<{ bytes: Uint8Array }>;
  };
} {
  const extracted = extractFigmaClipboardPayload(html);
  expect(extracted).not.toBeNull();
  const raw = Uint8Array.from(atob(extracted!.bufferBase64), (ch) => ch.charCodeAt(0));
  const prelude = new TextDecoder().decode(raw.subarray(0, 8));
  const headerReader = new TestKiwiReader(raw);
  const version = headerReader.readUint32LE(8);
  const schemaLen = headerReader.readUint32LE(12);
  const schemaCompressed = raw.subarray(16, 16 + schemaLen);
  const dataOffset = 16 + schemaLen;
  const dataLen = headerReader.readUint32LE(dataOffset);
  const dataCompressed = raw.subarray(dataOffset + 4, dataOffset + 4 + dataLen);

  const sr = new TestKiwiReader(inflateSync(schemaCompressed));
  const defCount = sr.readVarUint();
  const defs: DecodedSchemaDef[] = [];
  for (let i = 0; i < defCount; i += 1) {
    const name = sr.readString();
    const kind = SCHEMA_KINDS[sr.readByte()]!;
    const fCount = sr.readVarUint();
    const fields: DecodedSchemaField[] = [];
    for (let j = 0; j < fCount; j += 1) {
      fields.push({
        name: sr.readString(),
        rawType: sr.readVarInt(),
        isArray: sr.readByte() !== 0,
        value: sr.readVarUint(),
      });
    }
    defs.push({ name, kind, fields });
  }

  const byName = new Map(defs.map((d) => [d.name, d]));
  const dr = new TestKiwiReader(inflateSync(dataCompressed));

  const readValue = (rawType: number): unknown => {
    if (rawType < 0) {
      const prim = PRIMITIVE_TYPES[~rawType];
      switch (prim) {
        case "bool":
          return dr.readByte() !== 0;
        case "byte":
          return dr.readByte();
        case "int":
          return dr.readVarInt();
        case "uint":
          return dr.readVarUint();
        case "float":
          return dr.readVarFloat();
        case "string":
          return dr.readString();
        default:
          return dr.readVarUint();
      }
    }
    const def = defs[rawType]!;
    if (def.kind === "ENUM") {
      const num = dr.readVarUint();
      return def.fields.find((f) => f.value === num)?.name ?? num;
    }
    return readDef(def);
  };

  const readField = (field: DecodedSchemaField): unknown => {
    if (field.isArray) {
      if (field.rawType < 0 && PRIMITIVE_TYPES[~field.rawType] === "byte") {
        return dr.readByteArray();
      }
      const len = dr.readVarUint();
      const arr: unknown[] = [];
      for (let i = 0; i < len; i += 1) arr.push(readValue(field.rawType));
      return arr;
    }
    return readValue(field.rawType);
  };

  const readDef = (def: DecodedSchemaDef): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (def.kind === "STRUCT") {
      for (const f of def.fields) out[f.name] = readField(f);
      return out;
    }
    const byId = new Map(def.fields.map((f) => [f.value, f]));
    while (true) {
      const id = dr.readVarUint();
      if (id === 0) break;
      const field = byId.get(id);
      if (!field) throw new Error(`Unknown Kiwi field id ${id} on ${def.name}`);
      out[field.name] = readField(field);
    }
    return out;
  };

  const message = readDef(byName.get("Message")!) as {
    type: string;
    nodeChanges: Array<Record<string, unknown>>;
    blobs: Array<{ bytes: Uint8Array }>;
  };
  return { prelude, version, message };
}

const VALID_1X1_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function installRectMocks(doc: Document): () => void {
  const win = doc.defaultView!;
  const parseRectAttr = (el: Element): DOMRect => {
    const raw = el.getAttribute("data-rect") ?? "0,0,100,40";
    const [x = 0, y = 0, w = 100, h = 40] = raw.split(",").map(Number);
    return new DOMRect(x, y, w, h);
  };
  vi.spyOn(win.Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ) {
    if (this === doc.body || this === doc.documentElement) {
      return new DOMRect(0, 0, 1440, 1200);
    }
    return parseRectAttr(this);
  });
  const prevRangeRect = Object.getOwnPropertyDescriptor(
    win.Range.prototype,
    "getBoundingClientRect",
  );
  const prevRangeRects = Object.getOwnPropertyDescriptor(win.Range.prototype, "getClientRects");

  Object.defineProperty(win.Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value(this: Range): DOMRect {
      const target =
        this.startContainer.nodeType === 1
          ? (this.startContainer as Element)
          : this.startContainer.parentElement;
      return target ? parseRectAttr(target) : new DOMRect(0, 0, 80, 20);
    },
  });
  Object.defineProperty(win.Range.prototype, "getClientRects", {
    configurable: true,
    value(this: Range): DOMRectList {
      const target =
        this.startContainer.nodeType === 1
          ? (this.startContainer as Element)
          : this.startContainer.parentElement;
      const rect = target ? parseRectAttr(target) : new DOMRect(0, 0, 80, 20);
      const lines = Number.parseInt(target?.getAttribute("data-lines") ?? "1", 10) || 1;
      const list: DOMRect[] = [];
      for (let i = 0; i < lines; i += 1) {
        list.push(new DOMRect(rect.left, rect.top + i * 24, rect.width, 20));
      }
      return list as unknown as DOMRectList;
    },
  });

  return () => {
    if (prevRangeRect) {
      Object.defineProperty(win.Range.prototype, "getBoundingClientRect", prevRangeRect);
    } else {
      delete (win.Range.prototype as unknown as { getBoundingClientRect?: unknown })
        .getBoundingClientRect;
    }
    if (prevRangeRects) {
      Object.defineProperty(win.Range.prototype, "getClientRects", prevRangeRects);
    } else {
      delete (win.Range.prototype as unknown as { getClientRects?: unknown }).getClientRects;
    }
  };
}

let restoreRangeMocks: (() => void) | null = null;

describe("dom-to-figma binary round-trip export", () => {
  afterEach(() => {
    restoreRangeMocks?.();
    restoreRangeMocks = null;
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("round-trips Auto Layout, CJK/Latin rich text, gradients, effects, ring borders, SVG vectors, and PNG blobs", async () => {
    document.title = "ODB Test Page";
    document.body.setAttribute("data-rect", "0,0,1440,1200");
    document.body.style.backgroundColor = "rgb(255, 255, 255)";
    document.body.innerHTML = `
      <header id="navbar" data-rect="0,0,1440,72" style="display:flex;flex-direction:row;align-items:center;justify-content:flex-start;gap:24px;padding:16px 32px;background-color:rgb(248, 250, 252);border-bottom:1px solid rgb(226, 232, 240);backdrop-filter:blur(12px);">
        <span id="cjk-title" data-rect="32,20,160,32" style="font-family:'Museo Sans', system-ui, sans-serif;font-size:20px;font-weight:600;color:rgb(15, 23, 42);">世界建筑史</span>
        <a id="latin-link" data-rect="216,24,140,24" style="font-family:Inter, sans-serif;font-size:16px;font-weight:500;color:rgb(71, 85, 105);">Explore <strong>Now</strong></a>
        <span id="abs-badge" data-rect="1340,20,68,24" style="position:absolute;background-color:rgb(15, 23, 42);border-radius:12px;padding:4px 10px;">
          <span data-rect="1350,24,48,16" style="font-size:12px;color:rgb(255, 255, 255);">NEW</span>
        </span>
      </header>
      <details id="closed-menu" data-rect="40,80,120,24">
        <summary data-rect="40,80,80,24">Menu</summary>
        <nav id="hidden-drawer" data-rect="40,104,200,120" style="background-color:rgb(255,255,255);">
          <a data-rect="48,112,180,24">ShouldNotLeak</a>
        </nav>
      </details>
      <section id="overlap-box" data-rect="40,100,400,200" style="display:flex;flex-direction:row;background-color:rgb(255, 255, 255);box-shadow:0 0 0 2px rgb(59, 130, 246), 0 12px 24px rgba(0, 0, 0, 0.15);border-radius:16px 8px 16px 8px;">
        <div id="ov-1" data-rect="40,100,200,100" style="background-color:rgb(239, 68, 68);"></div>
        <div id="ov-2" data-rect="120,100,200,100" style="background-color:rgb(16, 185, 129);"></div>
      </section>
      <h1 id="gradient-hero" data-rect="40,340,600,64" data-lines="2" style="font-size:48px;font-weight:700;color:rgba(0,0,0,0);background-image:linear-gradient(90deg, rgb(59, 130, 246) 0%, rgb(168, 85, 247) 100%);background-clip:text;-webkit-background-clip:text;">Design<br/>System</h1>
      <svg id="simple-icon" data-rect="40,440,24,24" viewBox="0 0 24 24" width="24" height="24">
        <path d="M4 12 L20 12 M12 4 L12 20" stroke="rgb(15, 23, 42)" stroke-width="2" fill="none" />
      </svg>
      <img id="hero-img" data-rect="40,500,320,180" src="${VALID_1X1_PNG_DATA_URL}" alt="Plant Hero" style="object-fit:cover;border-radius:12px;" />
    `;
    restoreRangeMocks = installRectMocks(document);

    const exported = await convertDocumentToFigmaClipboard(document, {
      title: "ODB Test Page",
      viewportWidth: 1440,
    });

    expect(exported.imageCount).toBe(1);
    expect(exported.rootWidth).toBe(1440);

    const decoded = decodeFigKiwiPayload(exported.html);
    expect(decoded.prelude).toBe("fig-kiwi");
    expect(decoded.version).toBe(106);
    expect(decoded.message.type).toBe("NODE_CHANGES");

    const nodes = decoded.message.nodeChanges;
    const blobs = decoded.message.blobs;
    const byName = (prefix: string) =>
      nodes.find((n) => typeof n.name === "string" && n.name.startsWith(prefix));

    const rootFrame = byName("ODB Test Page");
    expect(rootFrame?.type).toBe("FRAME");
    expect(rootFrame?.size).toEqual({ x: 1440, y: 1200 });

    // Navbar: Auto Layout HORIZONTAL + backdrop-filter BACKGROUND_BLUR(radius=24) + bottom-only border
    const navbar = byName("#navbar");
    expect(navbar?.stackMode).toBe("HORIZONTAL");
    expect(navbar?.stackSpacing).toBe(24);
    expect(navbar?.stackHorizontalPadding).toBe(32);
    expect(navbar?.borderStrokeWeightsIndependent).toBe(true);
    expect(navbar?.borderBottomWeight).toBe(1);
    expect(navbar?.borderTopWeight).toBe(0);
    const navEffects = navbar?.effects as Array<{ type: string; radius: number }>;
    expect(navEffects.some((e) => e.type === "BACKGROUND_BLUR" && e.radius === 24)).toBe(true);

    // Absolute badge inside flex header stays ABSOLUTE
    const absBadge = byName("NEW");
    const absParentFrame = nodes.find(
      (n) =>
        n.guid &&
        JSON.stringify(n.guid) ===
          JSON.stringify((absBadge?.parentIndex as { guid: unknown })?.guid),
    );
    expect(absParentFrame?.stackPositioning).toBe("ABSOLUTE");

    // CJK text maps to cloud-safe Noto Sans SC (snapping 600 -> Bold, avoiding missing Museo Sans) and omits derivedTextData so Figma shapes glyphs on paste
    const cjkText = byName("世界建筑史");
    expect(cjkText?.type).toBe("TEXT");
    expect(cjkText?.fontName).toEqual({ family: "Noto Sans SC", style: "Bold", postscript: "" });
    expect(cjkText?.derivedTextData).toBeUndefined();
    expect(cjkText?.textAutoResize).toBe("WIDTH_AND_HEIGHT");

    // Closed <details> skips hidden non-<summary> children
    expect(byName("ShouldNotLeak")).toBeUndefined();
    expect(byName("#hidden-drawer")).toBeUndefined();

    // Rich inline text run (`Explore ` regular + `Now` bold) produces styleOverrideTable
    const richText = byName("Explore");
    const richData = richText?.textData as {
      characters: string;
      characterStyleIDs: number[];
      styleOverrideTable: Array<Record<string, unknown>>;
    };
    expect(richData.characters).toBe("Explore Now");
    expect(richData.styleOverrideTable.length).toBeGreaterThanOrEqual(1);
    expect(richData.characterStyleIDs[0]).toBe(0);
    expect(richData.characterStyleIDs[richData.characterStyleIDs.length - 1]).toBe(1);

    // Overlapping box fails visual gate -> falls back to NONE, preserves ring shadow as OUTSIDE stroke + drop shadow + independent radii
    const overlap = byName("#overlap-box");
    expect(overlap?.stackMode).toBe("NONE");
    expect(overlap?.strokeAlign).toBe("OUTSIDE");
    expect(overlap?.strokeWeight).toBe(2);
    expect(overlap?.rectangleCornerRadiiIndependent).toBe(true);
    expect(overlap?.rectangleTopLeftCornerRadius).toBe(16);
    expect(overlap?.rectangleTopRightCornerRadius).toBe(8);
    const ovEffects = overlap?.effects as Array<{ type: string }>;
    expect(ovEffects.some((e) => e.type === "DROP_SHADOW")).toBe(true);

    // Gradient multi-line `<br/>` text -> GRADIENT_LINEAR fillPaints, 2 paragraph lines, HEIGHT resize
    const gradHero = byName("Design");
    expect(gradHero?.textAutoResize).toBe("HEIGHT");
    const gradFills = gradHero?.fillPaints as Array<{ type: string }>;
    expect(gradFills[0]?.type).toBe("GRADIENT_LINEAR");
    const gradTextData = gradHero?.textData as { lines: unknown[] };
    expect(gradTextData.lines).toHaveLength(2);

    // Simple SVG icon -> VECTOR child referencing valid binary blob
    const vectorNode = nodes.find((n) => n.type === "VECTOR");
    expect(vectorNode).toBeDefined();
    const vecBlobIdx = (vectorNode!.vectorData as { vectorNetworkBlob: number }).vectorNetworkBlob;
    expect(blobs[vecBlobIdx]?.bytes.byteLength).toBeGreaterThan(12);

    // Image -> RECTANGLE with IMAGE fill and valid PNG bytes in blobs + 20-byte SHA-1 hash
    const imgNode = byName("Plant Hero");
    expect(imgNode?.type).toBe("RECTANGLE");
    const imgPaint = (
      imgNode!.fillPaints as Array<{
        type: string;
        imageScaleMode: string;
        image: { dataBlob: number; hash: Uint8Array };
      }>
    )[0]!;
    expect(imgPaint.type).toBe("IMAGE");
    expect(imgPaint.imageScaleMode).toBe("FILL");
    expect(imgPaint.image.hash.length).toBe(20);
    const pngBlob = blobs[imgPaint.image.dataBlob]?.bytes;
    expect(pngBlob?.slice(0, 4)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
  });

  it("bakes derivedTextData with deduplicated glyph command blobs when /api/loom/figma/bake-glyphs responds", async () => {
    clearBakedGlyphCacheForTests();
    document.body.innerHTML = `
      <div id="hero" data-rect="0,0,600,200" style="width:600px;height:200px;background:#ffffff;">
        <h1 data-rect="20,20,240,40" style="font-family:'Noto Sans SC',sans-serif;font-size:32px;font-weight:700;line-height:40px;color:#111111;">世世A</h1>
      </div>
    `;
    restoreRangeMocks = installRectMocks(document);

    // Simple valid triangle command blob in EM-space: M(0,0) L(0.5,0.7) L(0.8,0) Z
    const sampleBlob = new Uint8Array(1 + 8 + 1 + 8 + 1 + 8 + 1);
    const dv = new DataView(sampleBlob.buffer);
    let o = 0;
    sampleBlob[o++] = 1;
    dv.setFloat32(o, 0, true);
    dv.setFloat32(o + 4, 0, true);
    o += 8;
    sampleBlob[o++] = 2;
    dv.setFloat32(o, 0.5, true);
    dv.setFloat32(o + 4, 0.7, true);
    o += 8;
    sampleBlob[o++] = 2;
    dv.setFloat32(o, 0.8, true);
    dv.setFloat32(o + 4, 0, true);
    o += 8;
    sampleBlob[o++] = 0;
    const sampleB64 = Buffer.from(sampleBlob).toString("base64");

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/loom/figma/bake-glyphs")) {
        return new Response(
          JSON.stringify({
            ok: true,
            ascent: 0.86,
            regular: {},
            bold: {
              世: { b64: sampleB64, adv: 1.0 },
              A: { b64: sampleB64, adv: 0.66 },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const exported = await convertDocumentToFigmaClipboard(document, {
      title: "Baked Text",
      viewportWidth: 600,
      fetcher: mockFetch,
    });
    const decoded = decodeFigKiwiPayload(exported.html);
    const textNode = decoded.message.nodeChanges.find((n) => n.type === "TEXT");
    expect(textNode).toBeDefined();
    const derived = textNode?.derivedTextData as {
      layoutSize: { x: number; y: number };
      baselines: Array<{ position: { x: number; y: number }; width: number; lineHeight: number }>;
      glyphs: Array<{ commandsBlob: number; position: { x: number; y: number }; fontSize: number }>;
      fontMetaData: Array<{ key: { family: string; style: string }; fontWeight: number }>;
      logicalIndexToCharacterOffsetMap: number[];
      derivedLines: Array<{ directionality: string }>;
    };
    expect(derived).toBeDefined();
    expect(derived.glyphs).toHaveLength(3);
    // Repeated '世' shares the exact same deduplicated blob index.
    expect(derived.glyphs[0]!.commandsBlob).toBe(derived.glyphs[1]!.commandsBlob);
    expect(derived.glyphs[1]!.position.x).toBeCloseTo(32, 1);
    expect(derived.glyphs[2]!.position.x).toBeCloseTo(64, 1);
    expect(derived.baselines).toHaveLength(1);
    expect(derived.baselines[0]!.lineHeight).toBeCloseTo(40, 1);
    expect(derived.logicalIndexToCharacterOffsetMap).toHaveLength(3);
    expect(derived.derivedLines).toEqual([{ directionality: "LTR" }]);
    expect(derived.fontMetaData[0]?.key.family).toBe("Noto Sans SC");
    expect(derived.fontMetaData[0]?.fontWeight).toBe(700);
    const blobBytes = decoded.message.blobs[derived.glyphs[0]!.commandsBlob]?.bytes;
    expect(blobBytes?.byteLength).toBe(sampleBlob.byteLength);
    clearBakedGlyphCacheForTests();
  });

  it("falls back to CSS background instead of opaque black when a WebGL canvas buffer is cleared", async () => {
    document.body.innerHTML = `
      <div id="root" data-rect="0,0,1440,900" style="width:1440px;height:900px;background:#ffffff;">
        <canvas id="optics" width="300" height="150" data-rect="0,0,1440,900" style="position:fixed;left:0;top:0;width:1440px;height:900px;background:#f8f8f8;"></canvas>
      </div>
    `;
    restoreRangeMocks = installRectMocks(document);

    const canvas = document.getElementById("optics") as HTMLCanvasElement;
    // Simulate a WebGL2 canvas (getContext("2d") returns null) whose cleared buffer reads back as solid black.
    const origCreate = document.createElement.bind(document);
    const origGetCtx = canvas.getContext.bind(canvas);
    canvas.getContext = ((kind: string) =>
      kind === "2d" ? null : origGetCtx(kind)) as typeof canvas.getContext;
    const blackPixels = new Uint8ClampedArray(16 * 16 * 4);
    for (let i = 0; i < blackPixels.length; i += 4) {
      blackPixels[i] = 0;
      blackPixels[i + 1] = 0;
      blackPixels[i + 2] = 0;
      blackPixels[i + 3] = 255;
    }
    const createSpy = vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      const el = origCreate(tag);
      if (tag.toLowerCase() === "canvas") {
        (el as HTMLCanvasElement).getContext = (() => ({
          clearRect: () => {},
          drawImage: () => {},
          getImageData: () => ({ data: blackPixels }),
        })) as unknown as HTMLCanvasElement["getContext"];
      }
      return el;
    }) as typeof document.createElement);

    try {
      const exported = await convertDocumentToFigmaClipboard(document, {
        title: "WebGL Fallback Test",
        viewportWidth: 1440,
      });
      const decoded = decodeFigKiwiPayload(exported.html);
      const canvasNode = decoded.message.nodeChanges.find((n) => n.name === "Canvas");
      expect(canvasNode).toBeDefined();
      const fills = canvasNode?.fillPaints as Array<{
        type: string;
        color?: { r: number; g: number; b: number };
      }>;
      expect(fills).toHaveLength(1);
      expect(fills[0]?.type).toBe("SOLID");
      // #f8f8f8 -> 248 / 255 ~= 0.9725
      expect(fills[0]?.color?.r).toBeCloseTo(248 / 255, 2);
      expect(fills[0]?.color?.g).toBeCloseTo(248 / 255, 2);
      expect(fills[0]?.color?.b).toBeCloseTo(248 / 255, 2);
      expect(exported.imageCount).toBe(0);
    } finally {
      createSpy.mockRestore();
    }
  });

  it("exports CSS mask-image SVG shapes as native Figma alpha mask VECTOR children", async () => {
    const strokeMaskSvg = encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><g transform="translate(2 2)"><path d="M10 10 L190 10 L190 190 L10 10" fill="none" stroke="white" stroke-width="1"/></g></svg>`,
    );
    const fillMaskSvg = encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><path d="M50 0 C80 0 100 20 100 50 C100 80 80 100 50 100 C20 100 0 80 0 50 C0 20 20 0 50 0 L50 0" fill="white"/></svg>`,
    );
    document.body.innerHTML = `
      <div id="root" data-rect="0,0,600,400" style="width:600px;height:400px;background:#ffffff;">
        <div id="sunburst-mask" data-rect="20,20,200,200" style="width:200px;height:200px;overflow:hidden;mask-image:url('data:image/svg+xml;charset=utf-8,${strokeMaskSvg}');mask-mode:alpha;">
          <div id="black-rect" data-rect="20,20,200,200" style="width:200px;height:200px;background:#000000;"></div>
        </div>
        <div id="clover-mask" data-rect="260,20,100,100" style="width:100px;height:100px;overflow:hidden;mask-image:url('data:image/svg+xml;charset=utf-8,${fillMaskSvg}');">
          <div id="avatar-box" data-rect="260,20,100,100" style="width:100px;height:100px;background:#b9ff66;"></div>
        </div>
      </div>
    `;
    restoreRangeMocks = installRectMocks(document);

    const exported = await convertDocumentToFigmaClipboard(document, {
      title: "Mask Test",
      viewportWidth: 600,
    });
    const decoded = decodeFigKiwiPayload(exported.html);
    const nodes = decoded.message.nodeChanges;
    const masks = nodes.filter((n) => n.mask === true);
    expect(masks).toHaveLength(2);

    const sunburstParent = nodes.find((n) => n.name === "#sunburst-mask");
    expect(sunburstParent?.stackMode).toBe("NONE");
    const sunburstMask = masks.find(
      (n) =>
        JSON.stringify((n.parentIndex as { guid: unknown })?.guid) ===
        JSON.stringify(sunburstParent?.guid),
    );
    expect(sunburstMask?.type).toBe("VECTOR");
    expect(sunburstMask?.maskType).toBe("ALPHA");
    expect((sunburstMask?.parentIndex as { position: string } | undefined)?.position).toBe("!0000");
    expect((sunburstMask?.strokePaints as unknown[] | undefined)?.length).toBe(1);
    expect((sunburstMask?.fillPaints as unknown[] | undefined)?.length).toBe(0);

    const cloverParent = nodes.find((n) => n.name === "#clover-mask");
    const cloverMask = masks.find(
      (n) =>
        JSON.stringify((n.parentIndex as { guid: unknown })?.guid) ===
        JSON.stringify(cloverParent?.guid),
    );
    expect(cloverMask?.type).toBe("VECTOR");
    expect(cloverMask?.maskType).toBe("ALPHA");
    expect((cloverMask?.fillPaints as unknown[] | undefined)?.length).toBe(1);
    // Implicitly closed filled path must encode at least 1 region in vectorNetworkBlob!
    const cloverBlobIdx = (cloverMask!.vectorData as { vectorNetworkBlob: number })
      .vectorNetworkBlob;
    const cloverBytes = decoded.message.blobs[cloverBlobIdx]!.bytes;
    const cloverView = new DataView(
      cloverBytes.buffer,
      cloverBytes.byteOffset,
      cloverBytes.byteLength,
    );
    const regionCount = cloverView.getUint32(8, true);
    expect(regionCount).toBeGreaterThanOrEqual(1);
  });

  it("preserves CSS 2D rotation transforms, PASS_THROUGH frame blending, and 0-height SVG arrow wrappers", async () => {
    document.body.innerHTML = `
      <div id="root" data-rect="0,0,800,400" style="width:800px;height:400px;background:#ffffff;">
        <div id="logo-bar" data-rect="20,20,300,48" style="width:300px;height:48px;">
          <div id="amazon-logo" data-rect="20,20,124,48" style="width:124px;height:48px;mix-blend-mode:luminosity;background:#ff9900;"></div>
        </div>
        <div id="isolated-box" data-rect="340,20,80,48" style="width:80px;height:48px;isolation:isolate;background:#eeeeee;"></div>
        <div id="tilted-ring" data-rect="40.46,64,553.26,377.67" style="width:566.26px;height:118.95px;transform:matrix(0.875627, 0.482989, -0.482989, 0.875627, 97.91, 64);border:1px solid #000000;border-radius:9999px;"></div>
        <div id="arrow-left" data-rect="500,200,20,0" style="width:20px;height:0px;overflow:clip;">
          <svg data-rect="500,200,20,1" width="20" height="1" style="overflow:visible;">
            <path d="M0 0 L20 0" fill="none" stroke="#ffffff" stroke-width="3"></path>
          </svg>
        </div>
      </div>
    `;
    restoreRangeMocks = installRectMocks(document);

    const exported = await convertDocumentToFigmaClipboard(document, {
      title: "Transform And Blend Test",
      viewportWidth: 800,
    });
    const decoded = decodeFigKiwiPayload(exported.html);
    const nodes = decoded.message.nodeChanges;

    // 1. Default frames use PASS_THROUGH so child mix-blend-mode: luminosity blends with backdrop; isolation: isolate uses NORMAL.
    const logoBar = nodes.find((n) => n.name === "#logo-bar");
    expect(logoBar?.blendMode).toBe("PASS_THROUGH");
    const amazonLogo = nodes.find((n) => n.name === "#amazon-logo");
    expect(amazonLogo?.blendMode).toBe("LUMINOSITY");
    const isolatedBox = nodes.find((n) => n.name === "#isolated-box");
    expect(isolatedBox?.blendMode).toBe("NORMAL");

    // 2. Rotated ellipse ring keeps exact pre-transform size (566.26 x 118.95) and exact 2D matrix!
    const ring = nodes.find((n) => n.name === "#tilted-ring");
    const ringSize = ring?.size as { x: number; y: number };
    expect(ringSize.x).toBeCloseTo(566.26, 2);
    expect(ringSize.y).toBeCloseTo(118.95, 2);
    const ringT = ring?.transform as {
      m00: number;
      m01: number;
      m02: number;
      m10: number;
      m11: number;
      m12: number;
    };
    expect(ringT.m00).toBeCloseTo(0.875627, 4);
    expect(ringT.m01).toBeCloseTo(-0.482989, 4);
    expect(ringT.m10).toBeCloseTo(0.482989, 4);
    expect(ringT.m11).toBeCloseTo(0.875627, 4);
    expect(ringT.m02).toBeCloseTo(97.91, 1);
    expect(ringT.m12).toBeCloseTo(64, 1);

    // 3. 0-height SVG arrow wrapper is preserved and unclipped (frameMaskDisabled: true).
    const arrowLeft = nodes.find((n) => n.name === "#arrow-left");
    expect(arrowLeft).toBeDefined();
    expect(arrowLeft?.frameMaskDisabled).toBe(true);
    const arrowVector = nodes.find((n) => n.type === "VECTOR");
    expect(arrowVector).toBeDefined();
  });
});
