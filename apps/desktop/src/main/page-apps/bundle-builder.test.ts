import { describe, expect, it } from "vitest";
import { helperInfo, pageAppInfo } from "./bundle-builder.js";

describe("pageAppInfo", () => {
  it("gives the app its own name, identity and icon, and drops DesignPod's links and asset icon", () => {
    const info = pageAppInfo(
      {
        CFBundleExecutable: "DesignPod",
        CFBundleName: "DesignPod",
        CFBundleIdentifier: "cc.designpod.desktop",
        CFBundleIconName: "Icon",
        CFBundleIconFile: "icon.icns",
        CFBundleURLTypes: [{ CFBundleURLSchemes: ["odb"] }],
        CFBundleShortVersionString: "0.16.0",
        ElectronAsarIntegrity: { "Resources/app.asar": { hash: "abc" } },
      },
      "Deal Tracker",
      "cc.designpod.page-app.app1",
    );
    expect(info).toEqual({
      CFBundleExecutable: "Deal Tracker",
      CFBundleName: "Deal Tracker",
      CFBundleDisplayName: "Deal Tracker",
      CFBundleIdentifier: "cc.designpod.page-app.app1",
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
          CFBundleExecutable: "DesignPod Helper (GPU)",
          CFBundleIdentifier: "cc.designpod.desktop.helper.GPU",
        },
        "Deal Tracker Helper (GPU)",
        "cc.designpod.desktop",
        "cc.designpod.page-app.app1",
      ),
    ).toEqual({
      CFBundleExecutable: "Deal Tracker Helper (GPU)",
      CFBundleName: "Deal Tracker Helper (GPU)",
      CFBundleDisplayName: "Deal Tracker Helper (GPU)",
      CFBundleIdentifier: "cc.designpod.page-app.app1.helper.GPU",
    });
  });
});
