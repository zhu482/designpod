import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { getLoomServices } from "../run-tools-loom-shared.js";
import { buildDesignDirectorProtocol, detectDesignIntent } from "./design-director-protocol.js";
import {
  parseDesignBriefArg,
  parseExistingAssetsArg,
  resolveDesignPacketForArtifact,
} from "./design-packet.js";
import {
  formatProjectConstitutionPromptBlock,
  loadProjectConstitution,
  persistProjectAnchorPreview,
  persistProjectDesignSystemIfUnset,
} from "./project-constitution.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-design-packet-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient cleanup locks.
    }
  }
});

describe("Project Constitution, Design Packet & Design Director Protocol", () => {
  it("parses design_brief and existing_assets cleanly", () => {
    expect(parseDesignBriefArg("  极简咖啡品牌官网  ")).toBe("极简咖啡品牌官网");
    expect(
      parseDesignBriefArg({
        audience: "精品咖啡爱好者",
        surface_mode: "Persuade",
      }),
    ).toContain("- audience: 精品咖啡爱好者");

    expect(
      parseExistingAssetsArg([
        "personal-asset:pa_1",
        { slot: "logo", asset_ref: "personal-asset:pa_2", usage: "导航栏左上角 Logo" },
        { slot: "ignored-empty", asset_ref: "   " },
      ]),
    ).toEqual([
      { assetRef: "personal-asset:pa_1" },
      { slot: "logo", assetRef: "personal-asset:pa_2", usage: "导航栏左上角 Logo" },
    ]);
  });

  it("persists and reloads Project Constitution DESIGN.md once without overwriting explicit locks", () => {
    const dir = makeTempDir();
    const ws = join(dir, "workspace");
    mkdirSync(ws, { recursive: true });

    const first = persistProjectDesignSystemIfUnset(ws, "proj-1", {
      id: "ds-obsidian",
      name: "Obsidian Mist",
    });
    expect(first).toBe(true);

    const second = persistProjectDesignSystemIfUnset(ws, "proj-1", {
      id: "ds-other",
      name: "Other",
    });
    expect(second).toBe(false);

    const loaded = loadProjectConstitution(ws, "proj-1");
    expect(loaded?.designSystemId).toBe("ds-obsidian");
    expect(loaded?.designSystemName).toBe("Obsidian Mist");
    // Prompt formatting MUST NOT inject hidden project-wide Design System locks or anchor screenshots
    // into unrelated cards — only explicit canvas Design System cards / edges bind style.
    expect(formatProjectConstitutionPromptBlock(loaded)).toBeUndefined();

    // Anchor preview persists for the flagship card, refreshes for the same card,
    // and is not overwritten by subsequent secondary cards in the same project.
    const anchorV1 = join(ws, "anchor-v1.png");
    const anchorV2 = join(ws, "anchor-v2.png");
    const otherShot = join(ws, "other.png");
    writeFileSync(anchorV1, Buffer.from([137, 80, 78, 71]));
    writeFileSync(anchorV2, Buffer.from([137, 80, 78, 71]));
    writeFileSync(otherShot, Buffer.from([137, 80, 78, 71]));

    expect(
      persistProjectAnchorPreview(ws, "proj-1", {
        cardId: "card-anchor",
        title: "品牌官网首页",
        kind: "webpage",
        previewPath: anchorV1,
      }),
    ).toBe(true);
    expect(
      persistProjectAnchorPreview(ws, "proj-1", {
        cardId: "card-anchor",
        title: "品牌官网首页 v2",
        kind: "webpage",
        previewPath: anchorV2,
      }),
    ).toBe(true);
    expect(
      persistProjectAnchorPreview(ws, "proj-1", {
        cardId: "card-deck",
        title: "发布会 PPT",
        kind: "presentation",
        previewPath: otherShot,
      }),
    ).toBe(false);

    const reloaded = loadProjectConstitution(ws, "proj-1");
    expect(reloaded?.anchorPreview?.cardId).toBe("card-anchor");
    expect(reloaded?.anchorPreview?.previewPath).toBe(anchorV2);
    expect(formatProjectConstitutionPromptBlock(reloaded)).toBeUndefined();
  });

  it("allows passing more than 5 reference/turn images without artificial 4-image truncation", async () => {
    const dataDir = makeTempDir();
    const services = getLoomServices(dataDir);
    const personalStore = services.getPersonalAssetStore("space-many");
    const turnImages = await Promise.all(
      Array.from({ length: 7 }, async (_, idx) => {
        const bytes = await sharp({
          create: {
            width: 16 + idx,
            height: 16,
            channels: 3,
            background: { r: 20 * idx, g: 80, b: 120 },
          },
        })
          .png()
          .toBuffer();
        return {
          name: `upload-${idx + 1}.png`,
          mimeType: "image/png" as const,
          data: new Uint8Array(bytes),
        };
      }),
    );

    const packet = await resolveDesignPacketForArtifact({
      callArgs: {},
      scopedKey: "space-many::bot-1",
      agentId: "bot-1",
      dataDir,
      canvasStore: services.canvasStore,
      personalAssetStore: personalStore,
      inspirationService: services.getInspirationService(),
      turnReferenceImages: turnImages,
    });
    expect(packet.referenceImages).toHaveLength(7);
    personalStore.close();
  });

  it("stages personal-asset existing_assets, does NOT implicitly inherit Project Constitution DESIGN.md, and honors explicit design_system_id", async () => {
    const dataDir = makeTempDir();
    const wsRoot = join(dataDir, "loom-workspaces", "space-1", "bot-1");
    mkdirSync(wsRoot, { recursive: true });

    const services = getLoomServices(dataDir);
    const canvasStore = services.canvasStore;
    const personalStore = services.getPersonalAssetStore("space-1");
    const pngBytes = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 220, g: 180, b: 140 } },
    })
      .png()
      .toBuffer();

    const asset = personalStore.create(
      { name: "品牌手冲壶主图", kind: "image", usage: "首屏产品展示" },
      { bytes: pngBytes, filename: "kettle.png", mime: "image/png" },
    );

    persistProjectDesignSystemIfUnset(wsRoot, "default", {
      id: "ds-warm-editorial",
      name: "Warm Editorial",
    });
    const constitution = loadProjectConstitution(wsRoot, "default");
    const inspirationService = services.getInspirationService();

    const turnImg = await sharp({
      create: { width: 24, height: 24, channels: 3, background: { r: 30, g: 30, b: 30 } },
    })
      .png()
      .toBuffer();

    const packet = await resolveDesignPacketForArtifact({
      callArgs: {
        design_brief: { audience: "家居精品人群", visual_direction: "暖米色纸感" },
        existing_assets: [{ slot: "hero-product", asset_ref: `personal-asset:${asset.id}` }],
      },
      scopedKey: "space-1::bot-1",
      agentId: "bot-1",
      dataDir,
      canvasStore,
      personalAssetStore: personalStore,
      inspirationService,
      projectConstitution: constitution,
      turnReferenceImages: [
        { name: "user-upload.png", mimeType: "image/png", data: new Uint8Array(turnImg) },
      ],
    });

    // Omitting design_system_id MUST stay unbound (never silently inherited from project meta)
    expect(packet.designSystemId).toBeUndefined();
    expect(packet.existingAssets).toHaveLength(1);
    expect(packet.existingAssets[0]?.url).toContain("/api/loom/files/agent/bot-1/");
    expect(packet.referenceImages).toHaveLength(2);
    expect(packet.promptBlock).toContain("[hero-product]");
    expect(packet.promptBlock).toContain("家居精品人群");

    // Passing explicit design_system_id DOES bind that exact Design System
    const explicitPacket = await resolveDesignPacketForArtifact({
      callArgs: { design_system_id: "ds-explicit-choice" },
      scopedKey: "space-1::bot-1",
      agentId: "bot-1",
      dataDir,
      canvasStore,
      personalAssetStore: personalStore,
      inspirationService,
      projectConstitution: constitution,
    });
    expect(explicitPacket.designSystemId).toBe("ds-explicit-choice");

    // When existing_assets is omitted, high-confidence personal assets are auto-recalled bilingually
    const autoAsset = personalStore.create(
      {
        name: "Specialty Coffee Roaster Hero",
        kind: "image",
        tags: ["coffee", "editorial", "minimal"],
        usage: "咖啡官网主视觉产品实拍",
      },
      { bytes: pngBytes, filename: "coffee-hero.png", mime: "image/png" },
    );
    // Style-reference-only personal assets must NOT be silently auto-embedded as product <img>
    const styleRefOnly = personalStore.create(
      {
        name: "Coffee Editorial Reference Moodboard",
        kind: "image",
        tags: ["coffee", "editorial", "minimal", "手冲咖啡"],
        usage: "竞品风格参考",
        taxonomy: {
          taxonomyVersion: 1,
          kind: "personal",
          assetRole: "style-reference-only",
          slotFit: "not-for-embed",
          cleanliness: "clean-no-text",
        },
      },
      { bytes: pngBytes, filename: "coffee-style-ref.png", mime: "image/png" },
    );
    const autoPacket = await resolveDesignPacketForArtifact({
      callArgs: {},
      scopedKey: "space-1::bot-1",
      agentId: "bot-1",
      dataDir,
      canvasStore,
      personalAssetStore: personalStore,
      inspirationService,
      queryText: "帮我做一个极简手冲咖啡官网首页",
    });
    expect(
      autoPacket.existingAssets.some((a) => a.assetRef === `personal-asset:${autoAsset.id}`),
    ).toBe(true);
    expect(
      autoPacket.existingAssets.some((a) => a.assetRef === `personal-asset:${styleRefOnly.id}`),
    ).toBe(false);
    // style-reference-only personal asset is surfaced as a visual reference image, never as `<img src>` embed!
    expect(autoPacket.personalStyleRefTitles).toContain("Coffee Editorial Reference Moodboard");
    expect(
      autoPacket.referenceImages.some((img) => img.name.startsWith("personal-styleref-")),
    ).toBe(true);

    // `off` strategy skips auto-recalling personal assets & style references cleanly.
    const offPacket = await resolveDesignPacketForArtifact({
      callArgs: { reference_strategy: "off" },
      scopedKey: "space-1::bot-1",
      agentId: "bot-1",
      dataDir,
      canvasStore,
      personalAssetStore: personalStore,
      inspirationService,
      queryText: "帮我做一个极简手冲咖啡官网首页",
    });
    expect(offPacket.existingAssets).toEqual([]);
    expect(offPacket.personalStyleRefTitles).toBeUndefined();

    personalStore.close();
  });

  it("detects design intents cleanly and skips pure debugging or Q&A", () => {
    expect(detectDesignIntent("帮我做一个精品咖啡品牌官网")).toBe("webpage");
    expect(detectDesignIntent("做一份 16:9 产品发布会 PPT")).toBe("presentation");
    expect(detectDesignIntent("出一张极简护肤品海报 KV")).toBe("visual-media");
    expect(detectDesignIntent("设计一个毛玻璃 3D 图标")).toBe("visual-media");
    expect(detectDesignIntent("画一个潮玩盲盒 IP 角色")).toBe("visual-media");
    expect(detectDesignIntent("做一组液态金属艺术字字效")).toBe("visual-media");
    expect(detectDesignIntent("帮我生成一张可爱小狗的图")).toBe("visual-media");
    expect(detectDesignIntent("写一个 6 镜头的咖啡广告分镜")).toBe("storyboard");
    expect(detectDesignIntent("做全套品牌官网、PPT 和海报主视觉")).toBe("brand-campaign");
    expect(detectDesignIntent("排查一下 vitest 单测报错")).toBeNull();

    const protocol = buildDesignDirectorProtocol("webpage");
    expect(protocol).toContain('<loom-design-director-protocol category="webpage">');
    expect(protocol).toContain("loom_library");
    expect(protocol).toContain("loom_inspiration");
    const visualProtocol = buildDesignDirectorProtocol("visual-media");
    expect(visualProtocol).toContain("视觉生图统一闭环");
    expect(visualProtocol).toContain("bypass");
    expect(buildDesignDirectorProtocol(null)).toBeUndefined();
  });
});
