import { app } from "electron";

/** The preload offers `pageApps` only to app windows started with this argument. */
export const PAGE_APPS_ARGUMENT = "--odb-page-apps";

/** Installed page apps start from DesignPod's own installed files, so only a packaged DesignPod makes them. */
export function pageAppsSupported() {
  return app.isPackaged;
}
