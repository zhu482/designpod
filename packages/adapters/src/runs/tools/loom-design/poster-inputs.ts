import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { AgentInputImage } from "@designpod/adapter-kit";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { classifyPersonalAssetUsageRole } from "@designpod/studio-engine/reference-hub";
import { POSTER_INPUT_ROLES } from "../../../tools/builtin-loom.tool-definition.js";
import {
  extractPersonalAssetId,
  parseInspirationRef,
  stageReferenceImageToWorkspace,
} from "./design-packet.js";
import type { PosterReference } from "./poster-references.js";
import { normalizeImageBuffer } from "./poster-references.js";

export type PosterInputRole = (typeof POSTER_INPUT_ROLES)[number];
export type PosterStyleRole = Exclude<PosterInputRole, "product">;
export interface PosterProduct {
  readonly position: number;
  readonly image: AgentInputImage;
}
type Staging = Omit<Parameters<typeof stageReferenceImageToWorkspace>[0], "rawRef">;

export function parsePosterRoles(raw: unknown, count: number): PosterInputRole[] {
  if (raw == null || (Array.isArray(raw) && !raw.length)) return [];
  if (
    !Array.isArray(raw) ||
    raw.length !== count ||
    raw.some((r) => !POSTER_INPUT_ROLES.includes(r))
  ) {
    throw new Error("Provide one valid reference_roles entry per reference image.");
  }
  if (raw.includes("replicate") && raw.filter((role) => role !== "product").length !== 1) {
    throw new Error("Choose a single layout reference for replicate.");
  }
  return raw;
}

function inferRole(raw: string, store: LoomPersonalAssetStore): PosterInputRole {
  if (
    parseInspirationRef(raw) ||
    raw.startsWith("personal:") ||
    /^(?:(?:assets|inputs)\/inspiration-(?:ref-)?\d+[-.]|inputs\/references\/(?:insp-|poster-ref-))/.test(
      raw,
    )
  )
    return "style";
  const id = extractPersonalAssetId(raw);
  if (id) {
    const asset = store.read(id);
    if (["real-product", "brand-logo", "people-team"].includes(asset.taxonomy?.assetRole ?? ""))
      return "product";
    if (classifyPersonalAssetUsageRole(asset) === "style-reference") return "style";
  }
  return "product";
}

// One ordered manifest throughout the pipeline. Never renumber user attachments
// when a style reference precedes a product, or when an automatic pick fails.
export async function preparePosterInputs(
  staging: Staging,
  inputs: readonly string[],
  roles: readonly PosterInputRole[],
  asAnchor: boolean,
) {
  const products: PosterProduct[] = [];
  const styles: PosterReference[] = [];
  const paths: string[] = [];
  const seen = new Map<string, PosterInputRole>();
  for (const [i, raw] of inputs.entries()) {
    const ref = raw.trim();
    const role = asAnchor ? "product" : (roles[i] ?? inferRole(ref, staging.personalAssetStore));
    const path = await stageReferenceImageToWorkspace({ ...staging, rawRef: ref });
    if (!path) return undefined;
    if (seen.has(path)) {
      if (seen.get(path) !== role) throw new Error("The same image has conflicting roles.");
      continue;
    }
    seen.set(path, role);
    const position = paths.push(path);
    const image = await normalizeImageBuffer(
      await readFile(await staging.canvasStore.resolveSafeFilePath(staging.scopedKey, path)),
      `input-${position}.jpg`,
      role === "product" ? 640 : 1024,
      85,
    );
    if (!image) return undefined;
    if (role === "product") {
      products.push({ image, position });
    } else {
      const parsed = parseInspirationRef(ref);
      const personal = extractPersonalAssetId(ref);
      styles.push({
        id: parsed?.id ?? ref,
        title: personal ? staging.personalAssetStore.read(personal).name : `图${position}`,
        image,
        path,
        position,
        role,
        source: parsed?.kind ?? (personal ? "personal-library" : "workspace"),
        ...(personal
          ? { origin: "personal-library" as const }
          : parsed
            ? { origin: "public-inspiration" as const }
            : {}),
      });
    }
  }
  return { products, styles, paths };
}

export async function stagePosterReference(
  canvas: LoomCanvasStore,
  agentId: string,
  ref: PosterReference,
) {
  const digest = createHash("sha256").update(ref.image.data).digest("hex");
  const path = `inputs/references/poster-ref-${digest}.jpg`;
  await canvas.writeFile({ agentId, path, base64: Buffer.from(ref.image.data).toString("base64") });
  return path;
}
