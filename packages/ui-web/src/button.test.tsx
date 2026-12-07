import { describe, expect, it } from "vitest";
import { buttonVariants } from "./components/ui/button.js";
import { cn } from "./lib/utils.js";

describe("buttonVariants", () => {
  it.each(["default", "sm", "xs", "icon-sm", "icon-lg"] as const)(
    "keeps floating buttons a pill at size %s",
    (size) => {
      // Button merges its classes with cn, so later radius classes win.
      const classes = cn(buttonVariants({ variant: "floating", size })).split(" ");
      expect(classes).toContain("rounded-full");
      expect(classes.filter((name) => /^rounded-(?!full$)/.test(name))).toEqual([]);
    },
  );
  it.each(["default", "sm", "xs", "lg", "icon", "icon-sm", "icon-lg"] as const)(
    "keeps shape=pill a full capsule at size %s",
    (size) => {
      const classes = cn(buttonVariants({ shape: "pill", size })).split(" ");
      expect(classes).toContain("rounded-full");
      expect(classes.filter((name) => /^rounded-(?!full$)/.test(name))).toEqual([]);
    },
  );

  it("uses solid destructive-fill styling for destructive buttons", () => {
    const classes = cn(buttonVariants({ variant: "destructive" })).split(" ");
    expect(classes).toContain("bg-destructive-fill");
    expect(classes).toContain("text-destructive-foreground");
  });
});
