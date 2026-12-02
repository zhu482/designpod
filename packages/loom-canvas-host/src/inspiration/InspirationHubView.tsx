import React, { useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { OPENBOT_COLOR_SCHEME_ATTRIBUTE, readOpenbotColorScheme } from "../openbot-color-scheme";
import { DailyReportView } from "./DailyReportView";
import { PromptGalleryView } from "./PromptGalleryView";
import type { InspirationHubSection, LoomInspirationHubHandle, LoomInspirationHubProps } from "./types";
import "./inspiration.css";

const InspirationHubApp: React.FC<LoomInspirationHubProps> = ({
  bridge,
  theme = readOpenbotColorScheme(),
  initialSection = "gallery",
  onSectionChange,
}) => {
  const [section, setSection] = useState<InspirationHubSection>(initialSection);
  const [liveTheme, setLiveTheme] = useState<"light" | "dark">(() =>
    typeof document === "undefined" ? theme : readOpenbotColorScheme(),
  );

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const sync = () => setLiveTheme(readOpenbotColorScheme());
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [OPENBOT_COLOR_SCHEME_ATTRIBUTE],
    });
    sync();
    return () => observer.disconnect();
  }, []);

  const chooseSection = (next: InspirationHubSection) => {
    setSection(next);
    onSectionChange?.(next);
  };

  const switcher = (
    <div className="insp-switcher" role="tablist" aria-label="灵感板块">
      <button
        type="button"
        role="tab"
        aria-selected={section === "gallery"}
        data-active={section === "gallery" ? "1" : undefined}
        onClick={() => chooseSection("gallery")}
      >
        画廊
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={section === "report"}
        data-active={section === "report" ? "1" : undefined}
        onClick={() => chooseSection("report")}
      >
        日报
      </button>
    </div>
  );

  return (
    <div className="loom-insp-root" data-loom-theme={liveTheme}>
      {section === "report" ? (
        <DailyReportView bridge={bridge} theme={liveTheme} topBarLeft={switcher} />
      ) : (
        <PromptGalleryView bridge={bridge} theme={liveTheme} topBarLeft={switcher} />
      )}
    </div>
  );
};

export function mountLoomInspirationHub(
  container: HTMLElement,
  initialProps: LoomInspirationHubProps,
): LoomInspirationHubHandle {
  const root: Root = createRoot(container);
  let disposed = false;

  const renderProps = (props: LoomInspirationHubProps) => {
    if (disposed) return;
    root.render(
      <React.StrictMode>
        <InspirationHubApp {...props} />
      </React.StrictMode>,
    );
  };

  renderProps(initialProps);

  return {
    update: (nextProps) => {
      renderProps(nextProps);
    },
    unmount: () => {
      if (disposed) return;
      disposed = true;
      root.unmount();
    },
  };
}
