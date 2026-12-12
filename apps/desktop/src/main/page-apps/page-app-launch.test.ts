import { describe, expect, it } from "vitest";
import { launchedPageAppId, launcherExecutable, pageAppArgument } from "./page-app-launch.js";

describe("launchedPageAppId", () => {
  it("reads the app a launcher started on Windows and Linux", () => {
    const argv = ["C:\\DesignPod\\DesignPod.exe", pageAppArgument("app_1-B")];
    expect(launchedPageAppId(argv, "win32")).toBe("app_1-B");
    expect(launchedPageAppId(argv, "linux")).toBe("app_1-B");
  });

  it("starts DesignPod itself on macOS and for an id that is not plain", () => {
    expect(launchedPageAppId(["DesignPod", "--page-app=app1"], "darwin")).toBeNull();
    expect(launchedPageAppId(["odb", "--page-app=../app1"], "linux")).toBeNull();
    expect(launchedPageAppId(["odb", "--page-app="], "linux")).toBeNull();
    expect(launchedPageAppId(["odb"], "win32")).toBeNull();
  });
});

describe("launcherExecutable", () => {
  it("runs the AppImage when there is one, otherwise DesignPod's own executable", () => {
    expect(launcherExecutable({ APPIMAGE: "/home/a/DesignPod.AppImage" }, "/tmp/.mount/odb")).toBe(
      "/home/a/DesignPod.AppImage",
    );
    expect(launcherExecutable({}, "/opt/odb/odb")).toBe("/opt/odb/odb");
  });
});
