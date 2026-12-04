import { describe, expect, it } from "vitest";
import { launchedPageAppId, launcherExecutable, pageAppArgument } from "./page-app-launch.js";

describe("launchedPageAppId", () => {
  it("reads the app a launcher started on Windows and Linux", () => {
    const argv = ["C:\\Open DesignBot\\Open DesignBot.exe", pageAppArgument("app_1-B")];
    expect(launchedPageAppId(argv, "win32")).toBe("app_1-B");
    expect(launchedPageAppId(argv, "linux")).toBe("app_1-B");
  });

  it("starts Open DesignBot itself on macOS and for an id that is not plain", () => {
    expect(launchedPageAppId(["Open DesignBot", "--page-app=app1"], "darwin")).toBeNull();
    expect(launchedPageAppId(["odb", "--page-app=../app1"], "linux")).toBeNull();
    expect(launchedPageAppId(["odb", "--page-app="], "linux")).toBeNull();
    expect(launchedPageAppId(["odb"], "win32")).toBeNull();
  });
});

describe("launcherExecutable", () => {
  it("runs the AppImage when there is one, otherwise Open DesignBot's own executable", () => {
    expect(launcherExecutable({ APPIMAGE: "/home/a/Open DesignBot.AppImage" }, "/tmp/.mount/odb")).toBe(
      "/home/a/Open DesignBot.AppImage",
    );
    expect(launcherExecutable({}, "/opt/odb/odb")).toBe("/opt/odb/odb");
  });
});
