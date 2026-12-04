import { describe, expect, it } from "vitest";
import { helperInfo, pageAppInfo } from "./bundle-builder.js";

describe("pageAppInfo", () => {
  it("gives the app its own name, identity and icon, and drops Open DesignBot's links and asset icon", () => {
    const info = pageAppInfo(
      {
        CFBundleExecutable: "Open DesignBot",
        CFBundleName: "Open DesignBot",
        CFBundleIdentifier: "dev.odb.desktop",
        CFBundleIconName: "Icon",
        CFBundleIconFile: "icon.icns",
        CFBundleURLTypes: [{ CFBundleURLSchemes: ["odb"] }],
        CFBundleShortVersionString: "0.16.0",
        ElectronAsarIntegrity: { "Resources/app.asar": { hash: "abc" } },
      },
      "Deal Tracker",
      "dev.odb.page-app.app1",
    );
    expect(info).toEqual({
      CFBundleExecutable: "Deal Tracker",
      CFBundleName: "Deal Tracker",
      CFBundleDisplayName: "Deal Tracker",
      CFBundleIdentifier: "dev.odb.page-app.app1",
      CFBundleIconFile: "icon.icns",
      CFBundleShortVersionString: "0.16.0",
      ElectronAsarIntegrity: { "Resources/app.asar": { hash: "abc" } },
    });
  });
});

describe("helperInfo", () => {
  it("names a helper after the app and moves its identifier under the app's", () => {
    expect(
      helperInfo(
        {
          CFBundleExecutable: "Open DesignBot Helper (GPU)",
          CFBundleIdentifier: "dev.odb.desktop.helper.GPU",
        },
        "Deal Tracker Helper (GPU)",
        "dev.odb.desktop",
        "dev.odb.page-app.app1",
      ),
    ).toEqual({
      CFBundleExecutable: "Deal Tracker Helper (GPU)",
      CFBundleName: "Deal Tracker Helper (GPU)",
      CFBundleDisplayName: "Deal Tracker Helper (GPU)",
      CFBundleIdentifier: "dev.odb.page-app.app1.helper.GPU",
    });
  });
});
