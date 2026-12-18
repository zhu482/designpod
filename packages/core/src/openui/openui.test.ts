import { expectLinearTime } from "@designpod/contracts/test-timing";
import { describe, expect, it } from "vitest";
import type { DesignPreflightPayload } from "./index.js";
import {
  buildWebpagePreflightOpenUi,
  formatPreflightSummary,
  isOpenUiAction,
  isOpenUiComponent,
  OPENUI_ALLOWED_COMPONENTS,
  parseDesignPreflightPayload,
  parseOpenUiStream,
} from "./index.js";

const SAMPLE_PAYLOAD: DesignPreflightPayload = {
  schema: "designpod.preflight.v1",
  heading: "Confirm visual direction",
  channel: "website",
  defaultDirectionId: "ds-1",
  defaultViewport: "desktop",
  defaultTone: "light",
  directions: [
    {
      id: "ds-1",
      name: "Ethereal Mist",
      source: "official",
      palette: ["#F5F5F7", "#FFFFFF", "#141518"],
      tone: "light",
      recommended: true,
    },
    {
      id: "ds-2",
      name: "Obsidian Grid",
      source: "custom",
      palette: ["#121316", "#1F2229", "#F5F5F7"],
      tone: "dark",
    },
  ],
  assets: [
    {
      id: "asset-logo",
      title: "Brand Logo",
      kind: "image",
      selectedByDefault: true,
    },
  ],
  execution: {
    agentId: "bot-1",
    projectId: "proj-1",
    outputPath: "outputs/pages/coffee-brand.html",
    prompt: "Build a specialty coffee brand landing page",
    title: "Specialty Coffee",
    channel: "website",
  },
};

describe("OpenUI streaming parser & preflight contract", () => {
  it("compiles and parses a preflight card with actions and whitelist enforcement", () => {
    const source = buildWebpagePreflightOpenUi(SAMPLE_PAYLOAD);
    const parsed = parseOpenUiStream(source, {
      allowedComponents: OPENUI_ALLOWED_COMPONENTS,
    });

    expect(parsed.streamingIncomplete).toBe(false);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.root?.name).toBe("PreflightCard");
    expect(parsed.root?.args).toHaveLength(4);

    const footer = parsed.root?.args[3];
    expect(isOpenUiComponent(footer)).toBe(true);
    if (isOpenUiComponent(footer)) {
      const confirmBtn = footer.args[0];
      expect(isOpenUiComponent(confirmBtn)).toBe(true);
      if (isOpenUiComponent(confirmBtn)) {
        expect(isOpenUiAction(confirmBtn.args[1])).toBe(true);
        if (isOpenUiAction(confirmBtn.args[1])) {
          expect(confirmBtn.args[1].name).toBe("ConfirmPreflight");
        }
      }
    }
  });

  it("handles mid-stream truncated lines without losing already parsed nodes", () => {
    const full = buildWebpagePreflightOpenUi(SAMPLE_PAYLOAD);
    const partial = full.slice(0, full.length - 18);
    const parsed = parseOpenUiStream(partial, {
      allowedComponents: OPENUI_ALLOWED_COMPONENTS,
    });

    expect(parsed.streamingIncomplete).toBe(true);
    expect(parsed.root?.name).toBe("PreflightCard");
    expect(parsed.bindings.dirs).toBeDefined();
    expect(parsed.bindings.params).toBeDefined();
  });

  it("drops disallowed components and records a diagnostic", () => {
    const parsed = parseOpenUiStream('root = EvilScript("alert(1)")', {
      allowedComponents: OPENUI_ALLOWED_COMPONENTS,
    });
    expect(parsed.root).toBeNull();
    expect(parsed.diagnostics.some((d) => d.code === "disallowed_component")).toBe(true);
  });

  it("validates hydrated preflight payloads and formats summaries", () => {
    const validated = parseDesignPreflightPayload(SAMPLE_PAYLOAD);
    expect(validated).not.toBeNull();
    expect(parseDesignPreflightPayload({ schema: "wrong" })).toBeNull();

    const summary = formatPreflightSummary(SAMPLE_PAYLOAD, {
      directionId: "ds-2",
      viewport: "mobile",
      tone: "dark",
      selectedAssetIds: ["asset-logo"],
    });
    expect(summary).toBe("Obsidian Grid · Mobile · Dark · 1 asset(s)");
  });

  it("parses large OpenUI inputs in linear time", () => {
    const lines = ["root = PreflightCard(items)"];
    const refs: string[] = [];
    for (let i = 0; i < 200; i++) {
      const id = `d${i}`;
      refs.push(id);
      lines.push(`${id} = DirectionOption("id-${i}", "Name ${i}", "official", false)`);
    }
    lines.push(`items = DirectionPicker("id-0", [${refs.join(", ")}])`);
    const largeSource = lines.join("\n");
    expectLinearTime(() => {
      const result = parseOpenUiStream(largeSource, {
        allowedComponents: OPENUI_ALLOWED_COMPONENTS,
      });
      expect(result.root?.name).toBe("PreflightCard");
    });
  });
});
