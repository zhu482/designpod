(() => {
  const bridge = window.odbSetup;
  document.documentElement.dataset.platform = bridge?.platform ?? "browser";
  const lang = bridge?.locale?.lang ?? "en";
  document.documentElement.lang = lang;
  document.documentElement.dir = bridge?.locale?.dir ?? "ltr";
  const messages = bridge?.locale?.messages ?? {};

  function t(message, values) {
    const template = messages[message] ?? message;
    if (!values) return template;
    return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) =>
      name in values ? String(values[name]) : match,
    );
  }

  const stackPhase = document.getElementById("stack-phase");
  const stackDetail = document.getElementById("stack-detail");
  const stackProgress = document.getElementById("stack-progress");
  const stackProgressFill = document.getElementById("stack-progress-fill");
  const recoveryPanel = document.getElementById("recovery-panel");
  const status = document.getElementById("status");
  const stackHint = document.getElementById("stack-hint");
  const retryButton = document.getElementById("retry");
  const stackDetails = document.getElementById("stack-details");
  const stackOutput = document.getElementById("stack-output");
  const quitButton = document.getElementById("quit");

  if (document.title) document.title = t(document.title);
  if (quitButton) quitButton.textContent = t(quitButton.textContent.trim());
  if (stackProgress) {
    const progressLabel = stackProgress.getAttribute("aria-label");
    if (progressLabel) stackProgress.setAttribute("aria-label", t(progressLabel));
  }
  if (stackPhase) stackPhase.textContent = t(stackPhase.textContent.trim());
  if (retryButton) retryButton.textContent = t(retryButton.textContent.trim());
  if (stackDetails) stackDetails.textContent = t(stackDetails.textContent.trim());

  const STACK_POLL_MS = 1000;
  const DOCKER_RECHECK_MS = 3000;
  const dockerDesktop = bridge?.platform !== "linux";

  const PHASE_LABELS = {
    idle: t("Starting local creative studio…"),
    "checking-docker": t("Checking local runtime…"),
    preparing: t("Preparing local creative studio…"),
    pulling: t("Initializing local runtime components…"),
    starting: t("Starting local creative studio…"),
    "waiting-healthy": t("Almost ready to enter the studio…"),
    ready: t("Local studio is ready. Launching…"),
  };

  const TERMINAL_PHASES = new Set([
    "idle",
    "docker-missing",
    "docker-not-running",
    "ready",
    "failed",
  ]);

  const PHASE_PROGRESS = {
    "checking-docker": 0.12,
    preparing: 0.24,
    pulling: 0.3,
    starting: 0.82,
    "waiting-healthy": 0.94,
    ready: 1,
  };

  const PULL_SPAN = 0.5;
  const PULL_SCALE_BYTES = 1.2e9;

  let defaultLocalUrl = "";
  let stackPolling = false;
  let saving = false;
  let lastStack = null;
  let lastProgress = 0;
  let detailsOpen = false;
  let wakePoll = null;
  let dockerRecheckTimer = null;
  let dockerRechecking = false;

  const wholeSize = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 });
  const gigabytes = new Intl.NumberFormat(lang, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

  function isDockerPhase(phase) {
    return phase === "docker-missing" || phase === "docker-not-running";
  }

  function downloadProgress(stack) {
    const totals = stack.layerTotals ?? {};
    let done = 0;
    let unsized = 0;
    for (const [name, bytes] of Object.entries(stack.layerBytes ?? {})) {
      if (name in totals) done += bytes;
      else unsized += bytes;
    }
    const total = Object.values(totals).reduce((sum, size) => sum + size, 0);
    return { done, total, unsized };
  }

  function formatBytes(bytes) {
    if (bytes >= 1e9) return `${gigabytes.format(bytes / 1e9)} GB`;
    if (bytes >= 1e6) return `${wholeSize.format(bytes / 1e6)} MB`;
    if (bytes >= 1e3) return `${wholeSize.format(bytes / 1e3)} kB`;
    return `${wholeSize.format(bytes)} B`;
  }

  function downloadDetail(stack) {
    const { done, total, unsized } = downloadProgress(stack);
    if (total > 0) return `${formatBytes(done)} / ${formatBytes(total)}`;
    return unsized > 0 ? t("{size} downloaded", { size: formatBytes(unsized) }) : "";
  }

  function progressFor(stack) {
    const base = PHASE_PROGRESS[stack.phase] ?? 0;
    if (stack.phase !== "pulling") return base;
    const { done, total, unsized } = downloadProgress(stack);
    if (total > 0) return base + PULL_SPAN * Math.min(1, done / total);
    return base + PULL_SPAN * (1 - Math.exp(-unsized / PULL_SCALE_BYTES));
  }

  function renderProgress(stack) {
    if (stack.phase === "failed" || isDockerPhase(stack.phase)) {
      stackProgress.hidden = true;
      return;
    }
    stackProgress.hidden = false;
    if (stack.phase === "pulling") {
      const { done, total, unsized } = downloadProgress(stack);
      const hasTransferProgress = total > 0 || unsized > 0 || done > 0;
      if (!hasTransferProgress) {
        stackProgressFill.style.width = "";
        stackProgressFill.classList.add("is-indeterminate");
        stackProgress.setAttribute("aria-valuenow", "0");
        return;
      }
      stackProgressFill.classList.remove("is-indeterminate");
      lastProgress = total > 0 ? progressFor(stack) : Math.max(lastProgress, progressFor(stack));
      const percent = (lastProgress * 100).toFixed(1);
      stackProgressFill.style.width = `${percent}%`;
      stackProgress.setAttribute("aria-valuenow", percent);
    } else if (stack.phase === "ready") {
      stackProgressFill.classList.remove("is-indeterminate");
      stackProgressFill.style.width = "100%";
      stackProgress.setAttribute("aria-valuenow", "100");
    } else {
      stackProgressFill.style.width = "";
      stackProgressFill.classList.add("is-indeterminate");
      stackProgress.setAttribute("aria-valuenow", "0");
    }
  }

  function renderDetails(stack) {
    const output = stack.output ?? [];
    const hasOutput = output.length > 0;
    stackDetails.hidden = !hasOutput;
    stackDetails.setAttribute("aria-expanded", String(detailsOpen && hasOutput));
    stackOutput.hidden = !(detailsOpen && hasOutput);
    if (!stackOutput.hidden) {
      stackOutput.textContent = output.join("\n");
      stackOutput.scrollTop = stackOutput.scrollHeight;
    }
  }

  function showRecovery(message, hint = "", retryLabel = t("Retry launch")) {
    recoveryPanel.hidden = false;
    status.textContent = message;
    stackHint.hidden = !hint;
    stackHint.textContent = hint;
    retryButton.hidden = retryLabel === "";
    retryButton.disabled = false;
    retryButton.textContent = retryLabel;
  }

  function hideRecovery() {
    recoveryPanel.hidden = true;
    status.textContent = "";
    stackHint.hidden = true;
    stackHint.textContent = "";
  }

  function renderStack(stack) {
    const { phase } = stack;
    if (phase === "checking-docker" && dockerRechecking) return;
    dockerRechecking = false;
    lastStack = stack;

    const detail = phase === "pulling" ? downloadDetail(stack) : "";
    stackDetail.hidden = !detail;
    stackDetail.textContent = detail;

    if (phase === "failed") {
      stackPhase.textContent = t("Could not start local studio");
      stackPhase.setAttribute("data-tone", "error");
      showRecovery(
        stack.message || t("Local services failed to start. Click retry to try again."),
        "",
        t("Retry launch"),
      );
    } else if (phase === "docker-missing") {
      stackPhase.textContent = t("Local runtime required");
      stackPhase.removeAttribute("data-tone");
      showRecovery(
        stack.message || t("Docker runtime not detected."),
        dockerDesktop
          ? t("Install and open Docker Desktop, and Open DesignBot will continue automatically.")
          : t("Install and start Docker Engine, and Open DesignBot will continue automatically."),
        dockerDesktop ? t("Download Docker Desktop") : t("Install Docker"),
      );
      scheduleDockerRecheck();
    } else if (phase === "docker-not-running") {
      stackPhase.textContent = t("Waiting for local runtime…");
      stackPhase.removeAttribute("data-tone");
      showRecovery(
        stack.message || t("Start Docker first, and Open DesignBot will enter the studio automatically."),
        "",
        "",
      );
      scheduleDockerRecheck();
    } else {
      stackPhase.textContent = PHASE_LABELS[phase] ?? PHASE_LABELS.starting;
      if (phase === "ready") stackPhase.setAttribute("data-tone", "ok");
      else stackPhase.removeAttribute("data-tone");
      hideRecovery();
    }

    renderProgress(stack);
    renderDetails(stack);
  }

  function scheduleDockerRecheck() {
    if (dockerRecheckTimer !== null) return;
    dockerRecheckTimer = setTimeout(() => {
      dockerRecheckTimer = null;
      if (!isDockerPhase(lastStack?.phase)) return;
      dockerRechecking = true;
      bridge.stack
        .start()
        .then(() => followStack())
        .catch(() => undefined)
        .finally(() => {
          if (stackPolling || !isDockerPhase(lastStack?.phase)) return;
          dockerRechecking = false;
          scheduleDockerRecheck();
        });
    }, DOCKER_RECHECK_MS);
  }

  function waitForStackChange() {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (wakePoll === finish) wakePoll = null;
        resolve();
      };
      wakePoll = finish;
      setTimeout(finish, STACK_POLL_MS);
    });
  }

  async function openLocalApp() {
    if (saving) return;
    saving = true;
    try {
      const current = await bridge.state();
      if (current?.defaultLocalUrl) defaultLocalUrl = current.defaultLocalUrl;
      const saved = await bridge.save({ mode: "new", serverUrl: defaultLocalUrl });
      if (!saved.ok) {
        stackPhase.textContent = t("Could not connect to local studio");
        stackPhase.setAttribute("data-tone", "error");
        showRecovery(
          saved.error || t("Failed to connect to local studio. Please try again."),
          "",
          t("Retry launch"),
        );
      }
    } catch {
      stackPhase.textContent = t("Could not connect to local studio");
      stackPhase.setAttribute("data-tone", "error");
      showRecovery(t("Failed to connect to local studio. Please try again."), "", t("Retry launch"));
    } finally {
      saving = false;
    }
  }

  async function followStack() {
    if (stackPolling) return;
    stackPolling = true;
    try {
      while (true) {
        const stack = await bridge.stack.state();
        if (stack === null) throw new Error("Setup is not active");
        renderStack(stack);
        if (TERMINAL_PHASES.has(stack.phase)) {
          if (stack.phase === "ready") {
            await openLocalApp();
          }
          return;
        }
        await waitForStackChange();
      }
    } catch {
      stackPhase.textContent = t("Local service status check interrupted");
      stackPhase.setAttribute("data-tone", "error");
      showRecovery(
        t("Could not check local service status. Click retry to try again."),
        "",
        t("Retry launch"),
      );
    } finally {
      stackPolling = false;
    }
  }

  async function startLocalStack() {
    hideRecovery();
    stackPhase.removeAttribute("data-tone");
    stackPhase.textContent = PHASE_LABELS.starting;
    retryButton.disabled = true;
    try {
      const started = await bridge.stack.start();
      if (started !== null && started.phase !== "idle") renderStack(started);
    } catch {
      stackPhase.textContent = t("Could not start local studio");
      stackPhase.setAttribute("data-tone", "error");
      showRecovery(
        t("Could not start local services. Click retry to try again."),
        "",
        t("Retry launch"),
      );
      return;
    }
    await followStack();
  }

  retryButton.addEventListener("click", () => {
    if (lastStack?.phase === "docker-missing") {
      void bridge.openLink("docker-download");
      return;
    }
    void startLocalStack();
  });

  stackDetails.addEventListener("click", () => {
    detailsOpen = !detailsOpen;
    if (lastStack !== null) renderDetails(lastStack);
  });

  quitButton.addEventListener("click", () => {
    if (bridge === undefined) {
      window.close();
      return;
    }
    void bridge.quit();
  });

  async function init() {
    if (bridge === undefined) {
      showRecovery(t("Startup bridge is unavailable. Please reopen Open DesignBot."), "", "");
      return;
    }

    bridge.stack.onChange(() => {
      wakePoll?.();
      if (!stackPolling) void followStack();
    });

    try {
      const state = await bridge.state();
      if (state === null) throw new Error("Setup is not active");
      defaultLocalUrl = state.defaultLocalUrl;
      if (state.error) {
        stackPhase.textContent = t("Local studio connection error");
        stackPhase.setAttribute("data-tone", "error");
        showRecovery(state.error, "", t("Retry launch"));
        return;
      }

      const stack = await bridge.stack.state();
      if (stack === null || stack.phase === "idle") {
        await startLocalStack();
        return;
      }
      renderStack(stack);
      if (stack.phase === "ready") {
        await openLocalApp();
      } else if (!TERMINAL_PHASES.has(stack.phase)) {
        await followStack();
      }
    } catch {
      stackPhase.textContent = t("Local studio initialization failed");
      stackPhase.setAttribute("data-tone", "error");
      showRecovery(
        t("Could not initialize local studio. Please quit and reopen Open DesignBot."),
        "",
        t("Retry launch"),
      );
    }
  }

  void init();
})();
