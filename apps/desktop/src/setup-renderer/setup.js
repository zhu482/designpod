(() => {
  const bridge = window.rakazoSetup;
  document.documentElement.dataset.platform = bridge?.platform ?? "browser";
  const lang = bridge?.locale?.lang ?? "zh-CN";
  document.documentElement.lang = lang;
  document.documentElement.dir = bridge?.locale?.dir ?? "ltr";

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

  const STACK_POLL_MS = 1000;
  const DOCKER_RECHECK_MS = 3000;
  const dockerDesktop = bridge?.platform !== "linux";

  const PHASE_LABELS = {
    idle: "正在启动本地创意工作室…",
    "checking-docker": "正在检测本地运行环境…",
    preparing: "正在准备本地创意工作室…",
    pulling: "正在初始化本地运行组件…",
    starting: "正在启动本地创意工作室…",
    "waiting-healthy": "即将进入工作室…",
    ready: "本地工作室已就绪，正在进入…",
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
    return unsized > 0 ? `已下载 ${formatBytes(unsized)}` : "";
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
      stackProgressFill.classList.remove("is-indeterminate");
      const exact = downloadProgress(stack).total > 0;
      lastProgress = exact ? progressFor(stack) : Math.max(lastProgress, progressFor(stack));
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

  function showRecovery(message, hint = "", retryLabel = "重试启动") {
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
      stackPhase.textContent = "本地工作室启动遇到问题";
      stackPhase.setAttribute("data-tone", "error");
      showRecovery(stack.message || "本地服务未能正常启动，请点击重试。", "", "重试启动");
    } else if (phase === "docker-missing") {
      stackPhase.textContent = "需要本地运行环境";
      stackPhase.removeAttribute("data-tone");
      showRecovery(
        stack.message || "尚未检测到 Docker 运行环境。",
        dockerDesktop
          ? "安装并打开 Docker Desktop 后，Open DesignBot 会自动继续启动。"
          : "安装并启动 Docker Engine 后，Open DesignBot 会自动继续启动。",
        dockerDesktop ? "下载 Docker Desktop" : "安装 Docker",
      );
      scheduleDockerRecheck();
    } else if (phase === "docker-not-running") {
      stackPhase.textContent = "正在等待本地运行环境就绪…";
      stackPhase.removeAttribute("data-tone");
      showRecovery(stack.message || "请先启动 Docker，启动后 Open DesignBot 会自动进入工作室。", "", "");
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
        stackPhase.textContent = "无法连接到本地工作室";
        stackPhase.setAttribute("data-tone", "error");
        showRecovery(saved.error || "连接本地工作室失败，请重试。", "", "重试启动");
      }
    } catch {
      stackPhase.textContent = "无法连接到本地工作室";
      stackPhase.setAttribute("data-tone", "error");
      showRecovery("连接本地工作室失败，请重试。", "", "重试启动");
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
      stackPhase.textContent = "本地服务状态检查中断";
      stackPhase.setAttribute("data-tone", "error");
      showRecovery("无法获取本地服务状态，请点击重试。", "", "重试启动");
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
      stackPhase.textContent = "本地工作室启动遇到问题";
      stackPhase.setAttribute("data-tone", "error");
      showRecovery("无法启动本地服务，请点击重试。", "", "重试启动");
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
      showRecovery("启动桥接未就绪，请重新打开 Open DesignBot。", "", "");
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
        stackPhase.textContent = "本地工作室连接异常";
        stackPhase.setAttribute("data-tone", "error");
        showRecovery(state.error, "", "重试启动");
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
      stackPhase.textContent = "本地工作室初始化失败";
      stackPhase.setAttribute("data-tone", "error");
      showRecovery("无法初始化本地工作室，请退出后重新打开 Open DesignBot。", "", "重试启动");
    }
  }

  void init();
})();
