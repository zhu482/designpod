import { notificationAvatarSource } from "@opendesignbot/core";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { BotAvatar } from "./bot-avatar.js";

type Attributes = Record<string, string>;

function tags(svg: string, name: string): Attributes[] {
  return Array.from(svg.matchAll(new RegExp(`<${name}\\b([^>]*)>`, "g")), (tag) =>
    Object.fromEntries(
      Array.from(tag[1]!.matchAll(/([\w-]+)="([^"]*)"/g), (attribute) => [
        attribute[1]!,
        attribute[2]!,
      ]),
    ),
  );
}

it.each<[string, { color: string; avatarSet?: "organic" | "rakazo" | "croodles" }]>([
  ["croodles explicit", { color: "#0FA958::croodles_f05_t18_e02_m05_n02_b00_u00" }],
  ["legacy hex", { color: "#14b8a6" }],
  ["legacy shipped shape", { color: "#8B5CF6::shape_3" }],
  ["legacy rakazo", { color: "#14b8a6", avatarSet: "rakazo" }],
])("draws the %s notification portrait matching the unified Croodles chat avatar", (_, avatar) => {
  const bot = { id: "agent-1", ...avatar };
  const source = notificationAvatarSource(bot);
  const portrait = decodeURIComponent(source.slice(source.indexOf(",") + 1));
  const chat = renderToString(
    <BotAvatar color={bot.color} identity={bot.id} avatarSet={bot.avatarSet} activity="idle" />,
  );

  const [svg] = tags(portrait, "svg");
  expect(svg?.viewBox).toBe("0 0 256 256");
  expect(tags(chat, "svg")).toContainEqual(expect.objectContaining({ viewBox: "0 0 256 256" }));
  const [body] = tags(portrait, "path");
  expect(body?.d).toBeTruthy();
  expect(tags(chat, "path")).toContainEqual(expect.objectContaining({ d: body!.d }));
});
