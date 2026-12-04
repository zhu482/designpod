import { BotAvatarValueSchema, parseBotAvatarValue } from "@opendesignbot/contracts";
import { resolvePersonaColorDef } from "./bot-avatar-colors.js";
import {
  CROODLES_AVATAR_VIEWBOX,
  croodlesSpecFromIdentity,
  decodeCroodlesSpecCode,
  renderCroodlesSvgBody,
} from "./croodles-avatar.js";

/** A static notification portrait, matching the unified Croodles avatar or saved photo in chat. */
export function notificationAvatarSource(bot: {
  id: string;
  color: string;
  avatarSet?: string | null;
}): string {
  const parsed = BotAvatarValueSchema.safeParse(bot.color).success
    ? parseBotAvatarValue(bot.color)
    : null;
  if (parsed?.kind === "image") return parsed.imageUrl;
  const color = resolvePersonaColorDef(
    bot.id,
    parsed && "color" in parsed ? parsed.color : bot.color,
  ).hex;
  const spec =
    (parsed?.kind === "croodles" ? decodeCroodlesSpecCode(parsed.specCode) : null) ??
    croodlesSpecFromIdentity(bot.id);
  const topColor =
    color.toLowerCase() === "#ffffff" || color.toLowerCase() === "#fff" ? "#000000" : color;
  const body = `<rect width="256" height="256" rx="128" fill="#ffffff"/><g transform="translate(0 8)">${renderCroodlesSvgBody(spec, topColor)}</g>`;
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="${CROODLES_AVATAR_VIEWBOX}">${body}</svg>`)}`;
}
