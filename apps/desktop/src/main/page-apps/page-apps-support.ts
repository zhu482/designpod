import { app } from "electron";

/** The preload offers `pageApps` only to app windows started with this argument. */
export const PAGE_APPS_ARGUMENT = "--odb-page-apps";

/** Installed page apps start from Open DesignBot's own installed files, so only a packaged Open DesignBot makes them. */
export function pageAppsSupported() {
  return app.isPackaged;
}
