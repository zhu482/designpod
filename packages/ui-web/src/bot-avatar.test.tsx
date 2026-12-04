import { WORKING_RUN_STATUSES } from "@opendesignbot/core";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  BOT_COLORS,
  BotAvatar,
  BotShapePreview,
  DEFAULT_BOT_AVATAR_COLOR,
  defaultBotAvatarValue,
  parseBotAvatar,
  resolvePersonaColorDef,
} from "./bot-avatar.js";

describe("BotAvatar", () => {
  it("renders unified Croodles avatars for explicit specs and legacy values", () => {
    const explicit = renderToString(
      <BotAvatar
        color="#0FA958::croodles_f05_t18_e02_m05_n02_b00_u00"
        identity="maya"
        status="idle"
      />,
    );
    expect(explicit).toContain('data-croodles="true"');
    expect(explicit).toContain('viewBox="0 0 256 256"');
    expect(explicit).toContain('data-working="false"');

    const legacy = renderToString(<BotAvatar color="#8B5CF6::shape_0" identity="maya" />);
    expect(legacy).toContain('data-croodles="true"');
    expect(legacy).toContain('viewBox="0 0 256 256"');
  });

  it("sizes the avatar with inline styles so button icon sizing cannot shrink it", () => {
    const html = renderToString(<BotAvatar color="#8B5CF6" identity="maya" size={26} />);
    expect(html).toMatch(/style="[^"]*width:26px;height:26px/);
  });

  it.each([...WORKING_RUN_STATUSES])("marks run status %s as working with status ring", (status) => {
    const html = renderToString(<BotAvatar color="#3B82F6" identity="maya" status={status} />);
    expect(html).toContain('data-working="true"');
    expect(html).toContain("rakazo-bot-avatar-ring-working");
  });

  it("renders distinct Croodles portraits for distinct bot identities", () => {
    const maya = renderToString(<BotAvatar color={DEFAULT_BOT_AVATAR_COLOR} identity="maya" />);
    const github = renderToString(<BotAvatar color={DEFAULT_BOT_AVATAR_COLOR} identity="github" />);
    expect(maya).not.toEqual(github);
  });

  it("parses croodles and legacy shape values cleanly", () => {
    const croodles = parseBotAvatar("#0FA958::croodles_f05_t18_e02_m05_n02_b00_u00");
    expect(croodles.color).toBe("#0FA958");
    expect(croodles.croodlesSpec?.face).toBe(5);
    expect(croodles.croodlesSpec?.top).toBe(18);
    expect(croodles.isImage).toBe(false);

    const parsed = parseBotAvatar(`${DEFAULT_BOT_AVATAR_COLOR}::shape_3`);
    expect(parsed.color).toBe(DEFAULT_BOT_AVATAR_COLOR);
    expect(parsed.shapeIndex).toBe(3);
    expect(parsed.isImage).toBe(false);
    expect(defaultBotAvatarValue(`${DEFAULT_BOT_AVATAR_COLOR}::shape_3`)).toBe(
      DEFAULT_BOT_AVATAR_COLOR,
    );
  });

  it("resolves explicit colors and falls back for invalid custom hex", () => {
    expect(resolvePersonaColorDef("bot", "#10B981").hex).toBe("#00C972");
    expect(resolvePersonaColorDef("bot", "#fff").hex).toBe("#fff");
    expect(BOT_COLORS.length).toBeGreaterThan(0);
    expect(resolvePersonaColorDef("bot", "#zzzzzz")).toEqual(resolvePersonaColorDef("bot"));
  });

  it("renders uploaded images with working ring and without Croodles svg", () => {
    const html = renderToString(
      <BotAvatar color="data:image/png;base64,abc" identity="maya" size={32} status="running" />,
    );
    expect(html).toContain("<img");
    expect(html).not.toContain('data-croodles="true"');
    expect(html).toContain("rakazo-bot-avatar-ring-working");
    expect(html).toContain('data-working="true"');
  });

  it("renders BotShapePreview compatibility wrapper as Croodles", () => {
    const html = renderToString(
      <BotShapePreview shapeIndex={0} color="#8B5CF6" selected onClick={() => undefined} />,
    );
    expect(html).toContain('data-croodles="true"');
  });
});
