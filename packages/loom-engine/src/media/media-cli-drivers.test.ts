import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalCliMediaAdapter } from "./local-cli-adapter.js";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const VALID_MP4 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
]);

describe("extra official media CLI drivers", () => {
  const tempDirs: string[] = [];

  async function makeTmp(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "dp-extra-media-cli-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        try {
          await rm(dir, { recursive: true, force: true });
        } catch {
          // ignore
        }
      }
    }
  });

  it("probes all five Tier-1 official media CLIs, catches Ark platform missing defaults, and respects disable settings", async () => {
    const home = await makeTmp();
    const dataDir = await makeTmp();
    mkdirSync(path.join(dataDir, "loom-engine"), { recursive: true });
    writeFileSync(
      path.join(dataDir, "loom-engine", "loom-cli-config.json"),
      JSON.stringify({
        version: 1,
        providers: {
          "pixverse-cli": { enabled: false },
        },
      }),
    );

    const execFileImpl = vi.fn(async (file: string, args: readonly string[]) => {
      if (file === "dreamina" && args[0] === "--version")
        return {
          stdout: JSON.stringify({
            version: "1.4.22",
            commit: "abc1234",
            build_time: "2026-10-28T03:55:10Z",
          }),
          stderr: "",
        };
      if (file === "dreamina" && args[0] === "user_credit")
        return { stdout: '{"credit": 120}', stderr: "" };
      if (file === "kling" && args[0] === "--version") return { stdout: "0.5.2\n", stderr: "" };
      if (file === "kling" && args[0] === "who_am_i")
        return { stdout: '{"user":"ok"}', stderr: "" };
      if (file === "mmx" && args[0] === "--version") return { stdout: "1.0.31\n", stderr: "" };
      if (file === "mmx" && args[0] === "auth")
        return { stdout: '{"authenticated": false}', stderr: "" };
      if (file === "arkcli" && args[0] === "--version")
        return { stdout: "arkcli version 1.0.10\n", stderr: "" };
      if (file === "arkcli" && args[0] === "auth") {
        return {
          stdout: JSON.stringify({
            active_profile: { name: "platform-prof", type: "platform" },
            ark_api_key: { key: "fake****key" },
          }),
          stderr: "",
        };
      }
      if (file === "arkcli" && args[0] === "profile" && args[1] === "show") {
        return {
          stdout: JSON.stringify({
            name: "platform-prof",
            type: "platform",
          }),
          stderr: "",
        };
      }
      const err = new Error(`ENOENT ${file}`) as NodeJS.ErrnoException;
      err.code = "ENOENT";
      throw err;
    });

    const adapter = createLocalCliMediaAdapter({
      dataDir,
      deps: { execFileImpl, homedir: () => home, env: { PATH: "/usr/bin" } },
    });

    const probe = await adapter.probe(true);
    expect(probe.providers?.["dreamina-cli"]).toMatchObject({
      available: true,
      version: "1.4.22",
    });
    expect(probe.providers?.["kling-cli"]).toMatchObject({ available: true, version: "0.5.2" });
    expect(probe.providers?.["pixverse-cli"]).toMatchObject({
      available: false,
      message: "已在设置中停用",
    });
    expect(probe.providers?.["minimax-cli"]).toMatchObject({
      available: false,
      version: "1.0.31",
    });
    // Platform profile without default image/video endpoint must NOT falsely report ready.
    expect(probe.providers?.["ark-cli"]?.available).toBe(false);
    expect(probe.providers?.["ark-cli"]?.message).toContain("set-default");

    // Once ARK_VIDEO_MODEL is configured via env, Ark CLI becomes ready.
    const readyArkAdapter = createLocalCliMediaAdapter({
      resolveProviderEnv: (id): Record<string, string> =>
        id === "ark-cli" ? { ARK_VIDEO_MODEL: "ep-test-video" } : {},
      deps: { execFileImpl, homedir: () => home, env: { PATH: "/usr/bin" } },
    });
    const readyProbe = await readyArkAdapter.probe(true);
    expect(readyProbe.providers?.["ark-cli"]?.available).toBe(true);
  });

  it("renders images and videos using verified official flags across all five CLIs", async () => {
    const home = await makeTmp();
    const calls: Array<{ file: string; args: readonly string[] }> = [];

    const execFileImpl = vi.fn(
      async (file: string, args: readonly string[], opts: { cwd?: string }) => {
        calls.push({ file, args });
        if (file === "dreamina" && (args[0] === "text2image" || args[0] === "image2image")) {
          return {
            stdout: JSON.stringify({ submit_id: "sub_img_1", gen_status: "success" }),
            stderr: "",
          };
        }
        if (file === "dreamina" && args[0] === "frames2video") {
          return {
            stdout: JSON.stringify({ submit_id: "sub_vid_1", gen_status: "success" }),
            stderr: "",
          };
        }
        if (file === "dreamina" && args[0] === "query_result") {
          const dlArg = args.find((a) => a.startsWith("--download_dir="));
          const dir = dlArg ? dlArg.slice("--download_dir=".length) : opts.cwd!;
          if (args.includes("--submit_id=sub_vid_1")) {
            await writeFile(path.join(dir, "result.mp4"), VALID_MP4);
          } else {
            await writeFile(path.join(dir, "result.png"), VALID_PNG);
          }
          return { stdout: '{"gen_status":"success"}', stderr: "" };
        }
        if (file === "kling" && args[0] === "who_am_i") {
          return {
            stdout: JSON.stringify({ models: ["kling-image-v3_0", "kling-video-v4_0"] }),
            stderr: "",
          };
        }
        if (file === "kling" && args[0] === "text_to_video") {
          return {
            stdout: JSON.stringify({
              works: [{ urlWithoutWatermark: "https://example.invalid/kling.mp4" }],
            }),
            stderr: "",
          };
        }
        if (file === "pixverse" && args[0] === "create") {
          expect(args).not.toContain("--output");
          return {
            stdout: JSON.stringify({ image_url: "https://example.invalid/pixverse.png" }),
            stderr: "",
          };
        }
        if (file === "mmx" && args[0] === "image") {
          const outIdx = args.indexOf("--out-dir");
          if (outIdx >= 0 && args[outIdx + 1]) {
            await writeFile(path.join(args[outIdx + 1]!, "out.png"), VALID_PNG);
          }
          return { stdout: "", stderr: "" };
        }
        if (file === "mmx" && args[0] === "video") {
          const dlIdx = args.indexOf("--download");
          if (dlIdx >= 0 && args[dlIdx + 1]) {
            await writeFile(args[dlIdx + 1]!, VALID_MP4);
          }
          return { stdout: "", stderr: "" };
        }
        if (file === "arkcli" && args[0] === "+gen") {
          const saveIdx = args.indexOf("--save-to");
          const isVideo = args.includes("video");
          if (saveIdx >= 0 && args[saveIdx + 1]) {
            await writeFile(
              path.join(args[saveIdx + 1]!, isVideo ? "ark.mp4" : "ark.png"),
              isVideo ? VALID_MP4 : VALID_PNG,
            );
          }
          return { stdout: "", stderr: "" };
        }
        throw new Error(`unexpected call: ${file} ${args.join(" ")}`);
      },
    );

    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith(".png")) return new Response(VALID_PNG, { status: 200 });
      return new Response(VALID_MP4, { status: 200 });
    }) as unknown as typeof fetch;

    const adapter = createLocalCliMediaAdapter({
      resolveProviderEnv: (id): Record<string, string> =>
        id === "ark-cli" ? { ARK_VIDEO_MODEL: "ep-test-video" } : {},
      deps: { execFileImpl, fetchImpl, homedir: () => home, env: { PATH: "/usr/bin" } },
    });

    const dreaminaImg = await adapter.renderCliImage!("dreamina-cli", {
      prompt: "editorial poster",
      aspect: "4:5",
      resolution: "1K",
    });
    expect(dreaminaImg.suggestedExt).toBe(".png");
    expect(dreaminaImg.bytes.equals(VALID_PNG)).toBe(true);
    const dreaminaT2iCall = calls.find((c) => c.file === "dreamina" && c.args[0] === "text2image");
    expect(dreaminaT2iCall?.args).toContain("--resolution_type");
    expect(dreaminaT2iCall?.args).toContain("2k");
    expect(dreaminaT2iCall?.args).not.toContain("--ratio");

    const dreaminaI2i = await adapter.renderCliImage!("dreamina-cli", {
      prompt: "blend two frames",
      referencePaths: ["/tmp/a.png", "/tmp/b.png"],
      resolution: "4K",
    });
    expect(dreaminaI2i.suggestedExt).toBe(".png");
    const dreaminaI2iCall = calls.find((c) => c.file === "dreamina" && c.args[0] === "image2image");
    expect(dreaminaI2iCall?.args.filter((a) => a === "--images")).toHaveLength(2);
    expect(dreaminaI2iCall?.args).toContain("4k");

    const dreaminaVid = await adapter.renderCliVideo!("dreamina-cli", {
      prompt: "smooth transition",
      videoMode: "firstlast",
      referencePaths: ["/tmp/a.png", "/tmp/b.png"],
      length: 3,
    });
    expect(dreaminaVid.suggestedExt).toBe(".mp4");
    const dreaminaVidCall = calls.find(
      (c) => c.file === "dreamina" && c.args[0] === "frames2video",
    );
    expect(dreaminaVidCall?.args).toContain("--video_resolution");
    expect(dreaminaVidCall?.args).toContain("720p");
    expect(dreaminaVidCall?.args).toContain("--duration");
    expect(dreaminaVidCall?.args).toContain("4");

    const klingVid = await adapter.renderCliVideo!("kling-cli", {
      prompt: "drone over snow mountain",
      aspect: "16:9",
      length: 5,
    });
    expect(klingVid.suggestedExt).toBe(".mp4");
    expect(
      calls.some(
        (c) =>
          c.file === "kling" &&
          c.args[0] === "text_to_video" &&
          c.args.includes("--prompt") &&
          c.args.includes("--poll=300"),
      ),
    ).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://example.invalid/kling.mp4",
      expect.objectContaining({
        method: "GET",
        redirect: "manual",
        signal: expect.any(AbortSignal),
      }),
    );

    const pixverseImg = await adapter.renderCliImage!("pixverse-cli", {
      prompt: "minimal studio chair",
      aspect: "1:1",
      resolution: "2K",
    });
    expect(pixverseImg.suggestedExt).toBe(".png");
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://example.invalid/pixverse.png",
      expect.objectContaining({
        method: "GET",
        redirect: "manual",
        signal: expect.any(AbortSignal),
      }),
    );

    const mmxImg = await adapter.renderCliImage!("minimax-cli", {
      prompt: "replace subject",
      referencePaths: ["/tmp/cat.jpg"],
      resolution: "2K",
    });
    expect(mmxImg.suggestedExt).toBe(".png");
    expect(
      calls.some(
        (c) =>
          c.file === "mmx" &&
          c.args.includes("MiniMax-H3-Image") &&
          c.args.includes("--area") &&
          c.args.includes("2K"),
      ),
    ).toBe(true);

    const mmxVid = await adapter.renderCliVideo!("minimax-cli", {
      prompt: "first to last morph",
      videoMode: "firstlast",
      referencePaths: ["/tmp/start.png", "/tmp/end.png"],
    });
    expect(mmxVid.suggestedExt).toBe(".mp4");
    expect(
      calls.some(
        (c) => c.file === "mmx" && c.args[0] === "video" && c.args.includes("--last-frame"),
      ),
    ).toBe(true);

    const arkVid = await adapter.renderCliVideo!("ark-cli", {
      prompt: "camera pan",
      aspect: "16:9",
      length: 5,
    });
    expect(arkVid.suggestedExt).toBe(".mp4");
    expect(
      calls.some(
        (c) =>
          c.file === "arkcli" &&
          c.args.includes("--wait") &&
          c.args.includes("--model") &&
          c.args.includes("ep-test-video"),
      ),
    ).toBe(true);
  });
});
