// @vitest-environment jsdom

import { deferred } from "@opendesignbot/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import type { NavigateFunction } from "react-router-dom";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let account = deferred<unknown>();

vi.mock("../../lib/query/rpc", () => ({
  selectedSpaceId: () => null,
  rpc: {
    onboarding: { firstBot: vi.fn() },
    me: vi.fn(() => {
      account = deferred();
      return account.promise;
    }),
    models: {
      list: vi.fn(async () => [
        {
          provider: "openai-compatible",
          providerName: "OpenAI-compatible",
          id: "",
          label: "Custom",
          billing: "API key",
        },
      ]),
      credentials: vi.fn(async () => []),
      role: vi.fn(async () => ({ primary: null, backups: [] })),
      setRole: vi.fn(async (input: { primary?: unknown }) => ({
        primary: input.primary ?? null,
        backups: [],
      })),
      connect: vi.fn(async () => ({ id: "cred-1" })),
      beginOAuth: vi.fn(async () => ({
        loginId: "oauth-1",
        mode: "auth-url" as const,
        verificationUri: "https://auth.example.test/authorize?state=s1",
        expiresInSeconds: 300,
      })),
      cancelOAuth: vi.fn(async () => ({ ok: true })),
      probeOpenAiCompatible: vi.fn(async () => ({
        models: Array.from({ length: 11 }, (_, index) => `found-${index}`),
      })),
    },
  },
}));
vi.mock("../../lib/loom/loom-api-client", async (importActual) => {
  const actual = await importActual<typeof import("../../lib/loom/loom-api-client")>();
  return {
    ...actual,
    loomCliProvidersApi: {
      list: vi.fn(async () => ({
        managementEnabled: true,
        providers: [
          {
            id: "claude-code",
            name: "Claude Code CLI",
            binary: "claude",
            category: "chat",
            description: "Claude Code",
            installed: true,
            enabled: false,
            runtimeSupported: true,
            adapterProviderId: "claude-cli",
            models: [{ id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" }],
            version: "2.1.0",
            loggedIn: true,
            authSummary: "已登录",
            installCommand: "npm i -g @anthropic-ai/claude-code",
            loginCommand: "claude",
            docsUrl: "https://docs.anthropic.com",
            managedInstallSupported: true,
            envVars: [],
            advanced: {},
          },
        ],
        activeJobs: [],
      })),
      saveConfig: vi.fn(async () => ({
        id: "claude-code",
        name: "Claude Code CLI",
        binary: "claude",
        category: "chat",
        description: "Claude Code",
        installed: true,
        enabled: true,
        runtimeSupported: true,
        adapterProviderId: "claude-cli",
        models: [{ id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" }],
        loggedIn: true,
        authSummary: "已登录",
        installCommand: "npm i -g @anthropic-ai/claude-code",
        loginCommand: "claude",
        docsUrl: "https://docs.anthropic.com",
        managedInstallSupported: true,
        envVars: [],
        advanced: {},
      })),
      startAction: vi.fn(),
      getJob: vi.fn(),
      cancelJob: vi.fn(),
    },
  };
});
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values);
  return {
    useLingui: () => ({ t }),
    Trans: ({ children }: { children?: ReactNode }) => children,
    Plural: ({ one, other, value }: { one: string; other: string; value: number }) =>
      value === 1 ? one : other,
  };
});

import { loomCliProvidersApi } from "../../lib/loom/loom-api-client";
import { rpc } from "../../lib/query/rpc";
import { OnboardingPage } from "./Onboarding";

const roots = new Set<Root>();

function mountRoot(host = document.body.appendChild(document.createElement("div"))) {
  const root = createRoot(host);
  roots.add(root);
  return root;
}

async function cleanup() {
  await act(async () => {
    for (const root of roots) root.unmount();
    roots.clear();
    // Session stores defer their cleanup after the last subscriber leaves. Run it
    // while jsdom still owns window, before restoring real timers and globals.
    await vi.runOnlyPendingTimersAsync();
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(null)),
  );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
});
afterEach(async () => {
  try {
    await cleanup();
  } finally {
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

it("marks onboarding as usable for the desktop only once a step shows", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  const marked = () => host.querySelector('[data-rakazo-surface="onboarding"]');
  expect(marked()).toBeNull();

  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  );
  expect(host.querySelector("h1")?.textContent).toBe("配置 AI 模型");
  expect(marked()).not.toBeNull();
});

it("recovers a failed discovery and searches a long custom endpoint list during onboarding", async () => {
  const probe = vi.mocked(rpc.models.probeOpenAiCompatible);
  probe.mockClear();
  probe.mockRejectedValueOnce(new Error("Temporary discovery failure"));
  const root = mountRoot();
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  );
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role="tab"]')]
      .find((tab) => tab.textContent?.includes("配置 API"))!
      .click(),
  );
  await act(async () => document.querySelector<HTMLElement>('[aria-label="Provider"]')!.click());
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((option) => option.textContent === "OpenAI-compatible")!
      .click(),
  );
  const change = async (label: string, value: string) => {
    const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  await change("OpenAI-compatible server URL", "https://models.example.test/v1");
  await act(async () =>
    vi.waitFor(() => expect(rpc.models.probeOpenAiCompatible).toHaveBeenCalled()),
  );
  expect(document.body.textContent).toContain("Temporary discovery failure");
  await act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "Try again")!
      .click(),
  );
  expect(probe).toHaveBeenCalledTimes(2);
  expect(probe).toHaveBeenLastCalledWith(
    expect.objectContaining({
      baseUrl: "https://models.example.test/v1",
      apiProtocol: "chat-completions",
    }),
  );
  await act(async () =>
    document.querySelector<HTMLElement>('[aria-label="Models from server"]')!.click(),
  );
  await change("Search models", "found-10");
  expect([...document.querySelectorAll("[cmdk-item]")].map((row) => row.textContent)).toEqual([
    "found-10",
    "Other model…",
  ]);
  await act(async () => document.querySelector<HTMLElement>("[cmdk-item]")!.click());
  expect(document.querySelector('[aria-label="Models from server"]')?.textContent).toBe("found-10");
});

it.each([
  [
    "arrives",
    () => account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  ],
  ["fails", () => account.reject(new Error("offline"))],
])("stays on the next page when the account read %s after leaving", async (_outcome, settle) => {
  const router = {} as { navigate: NavigateFunction; pathname: string };
  function Router() {
    router.navigate = useNavigate();
    router.pathname = useLocation().pathname;
    return null;
  }
  const root = mountRoot();
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Router />
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          <Route path="/sign-in" element={null} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () => router.navigate("/sign-in"));
  expect(router.pathname).toBe("/sign-in");

  await act(async () => settle());
  expect(router.pathname).toBe("/sign-in");
});

it.each([
  ["opens the first bot the server made", "chief-1", "/app/chief-1"],
  ["opens the Space as it is when the server made none", null, "/app"],
])("%s", async (_name, botId, path) => {
  vi.mocked(rpc.onboarding.firstBot).mockResolvedValue({ botId });
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  let pathname = "";
  function Location() {
    pathname = useLocation().pathname;
    return null;
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          <Route path="/app/*" element={null} />
        </Routes>
        <Location />
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: false, needsSignupSurvey: false, billingEnabled: false }),
  );
  await vi.waitFor(() => expect(pathname).toBe(path));
  expect(rpc.onboarding.firstBot).toHaveBeenCalledOnce();
});

it("keeps the linked pricing plan when onboarding takes a user with access to their first bot", async () => {
  const firstBot = deferred<{ botId: string }>();
  vi.mocked(rpc.onboarding.firstBot).mockReturnValueOnce(firstBot.promise);
  const root = mountRoot();
  let destination = "";
  function Location() {
    const { pathname, search } = useLocation();
    destination = pathname + search;
    return null;
  }
  const search = "?plans=pro&interval=month";
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[`/onboarding${search}`]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          <Route path="/app/*" element={null} />
        </Routes>
        <Location />
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: false, needsSignupSurvey: false, billingEnabled: true }),
  );
  expect(destination).toBe(`/onboarding${search}`);

  await act(async () => firstBot.resolve({ botId: "chief-1" }));
  expect(destination).toBe(`/app/chief-1${search}`);
});

it("unmounts cleanly before the browser globals are torn down", async () => {
  const root = mountRoot();
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  );
  expect(document.querySelector('[data-rakazo-surface="onboarding"]')).not.toBeNull();

  await cleanup();

  // Model environment teardown without relying on a race with the real clock.
  const browserWindow = window;
  vi.stubGlobal("window", undefined);
  Reflect.deleteProperty(globalThis, "window");
  try {
    await vi.runOnlyPendingTimersAsync();
  } finally {
    vi.stubGlobal("window", browserWindow);
  }
});

it("lets a new local user skip both model setup and permissions to enter the app", async () => {
  vi.mocked(rpc.onboarding.firstBot).mockResolvedValue({ botId: "chief-skip" });
  const root = mountRoot();
  let pathname = "";
  function Location() {
    pathname = useLocation().pathname;
    return null;
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Location />
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          <Route path="/app/:botId?" element={null} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  );
  expect(pathname).toBe("/onboarding/model");
  expect(document.querySelector("h1")?.textContent).toBe("配置 AI 模型");

  const skipModel = [...document.querySelectorAll("button")].find(
    (btn) => btn.textContent?.trim() === "跳过",
  )!;
  await act(async () => skipModel.click());
  expect(pathname).toBe("/onboarding/permission");
  expect(document.querySelector("h1")?.textContent).toBe("授权系统权限");

  const skipPermission = [...document.querySelectorAll("button")].find(
    (btn) => btn.textContent?.trim() === "跳过",
  )!;
  await act(async () => skipPermission.click());
  expect(rpc.onboarding.firstBot).toHaveBeenCalled();
  expect(pathname).toBe("/app/chief-skip");
});

it("wires real CLI selection (saveConfig + setRole), first-click subscription OAuth, and API connect", async () => {
  vi.mocked(rpc.models.list).mockResolvedValueOnce([
    {
      provider: "openai-codex",
      providerName: "ChatGPT",
      id: "gpt-5.4",
      label: "GPT-5.4",
      billing: "Subscription",
      auth: "oauth",
      signIn: "codex",
    },
    {
      provider: "openai",
      providerName: "OpenAI",
      id: "gpt-5.4",
      label: "GPT-5.4",
      billing: "API key",
      auth: "api-key",
    },
  ] as never);

  const root = mountRoot();
  let pathname = "";
  function Location() {
    pathname = useLocation().pathname;
    return null;
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding/model"]}>
        <Location />
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  );

  // 1. CLI tab: selecting a ready CLI enables it AND sets it as the main workspace model
  const useCliBtn = [...document.querySelectorAll("button")].find(
    (btn) => btn.textContent?.trim() === "选用",
  )!;
  await act(async () => useCliBtn.click());
  expect(loomCliProvidersApi.saveConfig).toHaveBeenCalledWith("claude-code", { enabled: true });
  expect(rpc.models.setRole).toHaveBeenCalledWith({
    role: "main",
    primary: {
      provider: "claude-cli",
      modelId: "claude-sonnet-4-5",
    },
  });

  // 2. Subscription tab: clicking 授权登录 immediately starts real beginOAuth on first click
  const subTab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) =>
    tab.textContent?.includes("订阅服务"),
  )!;
  await act(async () => subTab.click());
  const oauthBtn = [...document.querySelectorAll("button")].find(
    (btn) => btn.textContent?.trim() === "授权登录",
  )!;
  await act(async () => oauthBtn.click());
  expect(rpc.models.beginOAuth).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: "openai-codex",
      modelId: "gpt-5.4",
      makeDefault: true,
    }),
    expect.any(Object),
  );

  // 3. API tab: auto-selects OpenAI API, typing an API key + clicking 继续 calls rpc.models.connect
  const apiTab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) =>
    tab.textContent?.includes("配置 API"),
  )!;
  await act(async () => apiTab.click());
  const keyInput = document.querySelector<HTMLInputElement>('input[type="password"]')!;
  expect(keyInput).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      keyInput,
      "sk-test-real-key-12345",
    );
    keyInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const continueBtn = [...document.querySelectorAll("button")].find(
    (btn) => btn.textContent?.trim() === "继续",
  )!;
  await act(async () => continueBtn.click());
  expect(rpc.models.connect).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: "openai",
      apiKey: "sk-test-real-key-12345",
      modelId: "gpt-5.4",
    }),
  );
  expect(pathname).toBe("/onboarding/permission");
});

it("renders borderless full-bleed floating sheet in Desktop APP mode", async () => {
  window.rakazoDesktop = {
    platform: "darwin",
    nativeWindowFrame: false,
    oauth: {},
  } as unknown as NonNullable<Window["rakazoDesktop"]>;
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding/permission"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: false, needsSignupSurvey: false, billingEnabled: false }),
  );
  const surface = host.querySelector('[data-rakazo-surface="onboarding"]')!;
  expect(surface.className).toContain("bg-card");
  expect(surface.className).not.toContain("shadow-2xl");
  delete window.rakazoDesktop;
});

it("allows switching between subscription OAuth providers without locking up and triggers real desktop permissions", async () => {
  vi.mocked(rpc.models.list).mockResolvedValueOnce([
    {
      provider: "openai-codex",
      providerName: "ChatGPT",
      id: "gpt-5.4",
      label: "GPT-5.4",
      billing: "Subscription",
      auth: "oauth",
      signIn: "codex",
    },
    {
      provider: "anthropic",
      providerName: "Claude",
      id: "claude-sonnet-4-6",
      label: "Claude Sonnet 4.6",
      billing: "Subscription",
      auth: "oauth",
      signIn: "anthropic",
    },
  ] as never);

  vi.mocked(rpc.models.beginOAuth).mockImplementation(
    async (input: { provider?: string }) =>
      ({
        loginId: `login-${input.provider ?? "sub"}`,
        mode: "auth-url",
        verificationUri:
          input.provider === "anthropic" ? "https://claude.ai/oauth" : "https://chatgpt.com/oauth",
        expiresInSeconds: 300,
      }) as never,
  );

  const openScreen = vi.fn(async () => true);
  const openAcc = vi.fn(async () => true);
  let screenGranted = false;
  let accGranted = false;
  window.rakazoDesktop = {
    platform: "darwin",
    nativeWindowFrame: false,
    oauth: {
      onCallback: vi.fn(() => () => {}),
    },
    screenshot: {
      permissionStatus: vi.fn(async () => (screenGranted ? "granted" : "denied")),
      openPermissionSettings: openScreen,
      accessibilityStatus: vi.fn(async () => (accGranted ? "granted" : "denied")),
      openAccessibilitySettings: openAcc,
    },
  } as unknown as NonNullable<Window["rakazoDesktop"]>;
  vi.mocked(rpc.onboarding.firstBot).mockResolvedValue({ botId: "chief-auth" });

  const root = mountRoot();
  let pathname = "";
  function Location() {
    pathname = useLocation().pathname;
    return null;
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding/model"]}>
        <Location />
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          <Route path="/app/:botId?" element={null} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  );

  // Switch to Subscription tab
  const subTab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) =>
    tab.textContent?.includes("订阅服务"),
  )!;
  await act(async () => subTab.click());

  // Click 授权登录 on ChatGPT first
  const authButtons = () =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].filter(
      (b) => b.textContent?.trim() === "授权登录",
    );
  expect(authButtons()).toHaveLength(2);
  await act(async () => authButtons()[0]!.click());

  // While ChatGPT is authorizing, Claude's 授权登录 button must remain clickable (NOT disabled)
  const remainingAuth = authButtons();
  expect(remainingAuth).toHaveLength(1);
  expect(remainingAuth[0]!.disabled).toBe(false);
  await act(async () => remainingAuth[0]!.click());
  expect(rpc.models.beginOAuth).toHaveBeenLastCalledWith(
    expect.objectContaining({ provider: "anthropic" }),
    expect.any(Object),
  );

  // Bottom 继续 button must NOT be locked while OAuth is pending
  const continueBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === "继续",
  )!;
  expect(continueBtn.disabled).toBe(false);
  await act(async () => continueBtn.click());
  expect(pathname).toBe("/onboarding/permission");

  // Step 3: individual 去授权 buttons trigger real macOS screen & accessibility settings
  const grantBtns = () =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].filter(
      (b) => b.textContent?.trim() === "去授权",
    );
  expect(grantBtns()).toHaveLength(2);
  await act(async () => grantBtns()[0]!.click());
  expect(openScreen).toHaveBeenCalledTimes(1);
  await act(async () => grantBtns()[1]!.click());
  expect(openAcc).toHaveBeenCalledTimes(1);

  // 一键授权并开始使用 triggers both missing permissions, and once granted enters workspace
  screenGranted = true;
  accGranted = true;
  const authAllBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    b.textContent?.includes("一键授权并开始使用"),
  )!;
  await act(async () => authAllBtn.click());
  expect(openScreen).toHaveBeenCalledTimes(2);
  expect(openAcc).toHaveBeenCalledTimes(2);
  expect(pathname).toBe("/app/chief-auth");

  delete window.rakazoDesktop;
});

it("supports local CLI search and direct download with live progress bar (never copying commands)", async () => {
  let geminiInstalled = false;
  vi.mocked(loomCliProvidersApi.list).mockImplementation(async () => ({
    managementEnabled: true,
    providers: [
      {
        id: "claude-code",
        name: "Claude Code CLI",
        binary: "claude",
        category: "chat",
        description: "Anthropic CLI",
        installed: true,
        enabled: true,
        runtimeSupported: true,
        adapterProviderId: "claude-code",
        models: [{ id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" }],
        version: "2.1.0",
        loggedIn: true,
        authSummary: "已通过环境变量密钥就绪",
        installCommand: "npm install -g @anthropic-ai/claude-code@latest",
        loginCommand: "claude auth login",
        docsUrl: "https://docs.anthropic.com",
        managedInstallSupported: true,
        envVars: [],
        advanced: {},
      },
      {
        id: "gemini-cli",
        name: "Gemini CLI",
        binary: "gemini",
        category: "chat",
        description: "Google Gemini CLI",
        installed: geminiInstalled,
        enabled: false,
        runtimeSupported: true,
        adapterProviderId: "gemini-cli",
        models: [{ id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" }],
        version: geminiInstalled ? "0.64.0" : undefined,
        loggedIn: false,
        authSummary: geminiInstalled ? "尚未登录" : "尚未安装",
        installCommand: "npm install -g @google/gemini-cli@latest",
        loginCommand: "gemini",
        docsUrl: "https://github.com/google-gemini/gemini-cli",
        managedInstallSupported: true,
        envVars: [],
        advanced: {},
      },
      {
        id: "kimi",
        name: "Kimi CLI",
        binary: "kimi",
        category: "chat",
        description: "月之暗面 Kimi Code CLI",
        installed: true,
        enabled: true,
        runtimeSupported: true,
        adapterProviderId: "kimi-cli",
        models: [{ id: "kimi-code/k3", label: "K3" }],
        version: "2.0.2",
        loggedIn: true,
        authSummary: "已登录 Kimi Code 账号",
        installCommand: "curl -fsSL https://code.kimi.com/install.sh | bash",
        loginCommand: "kimi login",
        docsUrl: "https://code.kimi.com",
        managedInstallSupported: true,
        envVars: [],
        advanced: {},
      },
    ],
    activeJobs: [],
  }));

  vi.mocked(loomCliProvidersApi.startAction).mockResolvedValueOnce({
    jobId: "job-gemini-install",
    providerId: "gemini-cli",
    action: "install",
    status: "running",
    commandLabel: "npm install -g @google/gemini-cli@latest",
    logs: ["http fetch GET 200 https://registry.npmjs.org/@google/gemini-cli"],
    startedAt: new Date().toISOString(),
  });
  vi.mocked(loomCliProvidersApi.getJob).mockImplementation(async () => {
    geminiInstalled = true;
    return {
      jobId: "job-gemini-install",
      providerId: "gemini-cli",
      action: "install",
      status: "succeeded",
      commandLabel: "npm install -g @google/gemini-cli@latest",
      logs: ["added 42 packages in 4s"],
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
    };
  });

  const root = mountRoot();
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding/model"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  );
  await act(async () => {
    await Promise.resolve();
  });

  // 1. Search filters local CLI list live
  const searchInput = document.querySelector<HTMLInputElement>('input[aria-label="搜索本机 CLI"]')!;
  expect(searchInput).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      searchInput,
      "kimi",
    );
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(document.querySelector('[data-testid="onboarding-cli-card-kimi"]')).not.toBeNull();
  expect(document.querySelector('[data-testid="onboarding-cli-card-gemini-cli"]')).toBeNull();

  // Clear search to see Gemini CLI card
  const clearBtn = document.querySelector<HTMLButtonElement>('button[aria-label="清空搜索"]')!;
  await act(async () => clearBtn.click());
  const geminiCard = document.querySelector('[data-testid="onboarding-cli-card-gemini-cli"]')!;
  expect(geminiCard).not.toBeNull();

  // 2. Clicking 点击下载 directly triggers managed install and shows a live progress bar (never 已复制命令)
  const downloadBtn = [...geminiCard.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
    btn.textContent?.includes("点击下载"),
  )!;
  await act(async () => downloadBtn.click());
  expect(loomCliProvidersApi.startAction).toHaveBeenCalledWith("gemini-cli", "install");
  expect(document.body.textContent).not.toContain("已复制命令");
  const progressBar = document.querySelector('[role="progressbar"]');
  expect(progressBar).not.toBeNull();
  expect(Number(progressBar?.getAttribute("aria-valuenow"))).toBeGreaterThan(0);

  // 3. After install finishes, card automatically updates to 去登录
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1150);
  });
  const refreshedGemini = document.querySelector('[data-testid="onboarding-cli-card-gemini-cli"]')!;
  expect(refreshedGemini.textContent).toContain("去登录");
  expect(refreshedGemini.textContent).toContain("下载安装完成");
});
