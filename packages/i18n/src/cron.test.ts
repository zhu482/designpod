import type { Messages } from "@lingui/core";
import { i18n } from "@lingui/core";
import { formatCron } from "@opendesignbot/core";
import { afterEach, describe, expect, it } from "vitest";
import { messages as zhCN } from "../locales/zh-CN/messages.po";
import { cronLabels } from "./cron";

const catalogs: Record<string, Messages> = { "zh-CN": zhCN };

/** Schedule words in `locale`, with its catalog active as in either app. */
function labelsIn(locale: string) {
  i18n.load(locale, catalogs[locale] ?? {});
  i18n.activate(locale);
  return cronLabels(locale);
}

afterEach(() => i18n.activate("en"));

describe("cronLabels", () => {
  it("keeps English schedules readable, including an interval of one", () => {
    const labels = cronLabels("en");
    expect(formatCron("*/1 * * * *", labels)).toBe("Every 1 minute");
    expect(formatCron("0 8 * * 1-5", labels)).toBe("Weekdays at 8:00 AM");
    expect(formatCron("43 */2 * * *", labels)).toBe("Every 2 hours at :43");
  });

  it("writes times the way the language does, even before its words are translated", () => {
    i18n.activate("en");
    expect(formatCron("0 21 * * 1-5", cronLabels("es"))).toBe("Weekdays at 21:00");
    expect(formatCron("30 7 1 * *", cronLabels("es"))).toBe("Monthly on day 1 at 7:30");
    expect(formatCron("15 */2 * * *", cronLabels("es"))).toBe("Every 2 hours at :15");
  });

  it("localizes each clock in a list of run times", () => {
    i18n.activate("en");
    expect(formatCron("0 9,17 * * 1-5", cronLabels("es"))).toBe("Weekdays at 9:00 and 17:00");
  });

  it("translates schedules into Chinese as one interval phrase", () => {
    expect(formatCron("0 8 * * 1-5", labelsIn("zh-CN"))).toBe("工作日 8:00");
    const zh = labelsIn("zh-CN");
    expect(formatCron("*/5 * * * *", zh)).toBe("每5分钟");
    expect(formatCron("43 */2 * * *", zh)).toBe("每2小时43分");
  });

  it("lists days with the ideographic comma in Japanese", () => {
    i18n.load("ja", {});
    i18n.activate("ja");
    const labels = cronLabels("ja");
    expect(formatCron("0 8 * * 1,3,5", labels)).toContain("、");
    expect(formatCron("0 8 * * 1,3,5", labels)).not.toContain(", ");
  });
});
