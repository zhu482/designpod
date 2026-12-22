type OpenOnce = (targetUrl: string, switching: boolean) => Promise<boolean>;

/**
 * Keeps one app open in flight. A launch or reopen joins it. A server switch
 * never adopts another open's result (that open may be for a different server
 * and accepts the web app's error screen), so it fails while one is running.
 */
export function createAppOpener(openOnce: OpenOnce) {
  let inFlight: Promise<boolean> | null = null;
  let inFlightTargetUrl: string | null = null;
  return {
    busy: () => inFlight !== null,
    current: () => inFlight,
    currentTargetUrl: () => inFlightTargetUrl,
    open(targetUrl: string, { switching = false } = {}): Promise<boolean> {
      if (inFlight !== null) return switching ? Promise.resolve(false) : inFlight;
      inFlightTargetUrl = targetUrl;
      inFlight = openOnce(targetUrl, switching).finally(() => {
        inFlight = null;
        inFlightTargetUrl = null;
      });
      return inFlight;
    },
  };
}
