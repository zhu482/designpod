// @vitest-environment jsdom

import { deferred, flush } from "@designpod/core/test-async";
import type * as UiWeb from "@designpod/ui-web";
import { i18n } from "@lingui/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type UiWebModule = typeof UiWeb;

/** Provider rows end with their "Connect" action; models show their name alone. */
const optionName = (entry: Element) => entry.textContent?.replace(/Connect$/, "");
const models = vi.hoisted(() => ({
  list: vi.fn(),
  refreshCatalog: vi.fn(),
  role: vi.fn(),
  forRole: vi.fn(),
  setRole: vi.fn(),
  media: vi.fn(),
  setMedia: vi.fn(),
  credentials: vi.fn(),
  organizationConnections: {
    available: vi.fn(async () => ({ connections: [], canManage: false, selectedId: null })),
  },
  connect: vi.fn(),
  disconnect: vi.fn(),
  disconnectPreview: vi.fn(),
  rename: vi.fn(),
  saveModelSettings: vi.fn(),
  setDefault: vi.fn(),
  probeOpenAiCompatible: vi.fn(),
  beginOAuth: vi.fn(),
  cancelOAuth: vi.fn(),
  completeOAuth: vi.fn(),
  finishOAuth: vi.fn(),
  submitOAuthCode: vi.fn(),
}));

const autoReview = vi.hoisted(() => ({ get: vi.fn() }));
const loomApiMocks = vi.hoisted(() => ({
  cliList: vi.fn(),
  cliSaveConfig: vi.fn(),
  cliSetCredentialEnabled: vi.fn(),
  mediaModels: vi.fn(),
  mediaConfig: vi.fn(),
  mediaSaveConfig: vi.fn(),
  probeLocal: vi.fn(),
}));

vi.mock("../../lib/loom/loom-api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/loom/loom-api-client")>();
  return {
    ...actual,
    loomCliProvidersApi: {
      ...actual.loomCliProvidersApi,
      list: loomApiMocks.cliList,
      saveConfig: loomApiMocks.cliSaveConfig,
      setCredentialEnabled: loomApiMocks.cliSetCredentialEnabled,
    },
    loomMediaApi: {
      ...actual.loomMediaApi,
      getModels: loomApiMocks.mediaModels,
      getConfig: loomApiMocks.mediaConfig,
      saveConfig: loomApiMocks.mediaSaveConfig,
    },
    loomLocalModelsApi: {
      ...actual.loomLocalModelsApi,
      probe: loomApiMocks.probeLocal,
    },
  };
});

vi.mock("../../lib/query/rpc", () => {
  const rpc = {
    models,
    autoReview,
    bots: { list: vi.fn(async () => []), update: vi.fn() },
    me: vi.fn(),
    spaceSettings: { overrides: vi.fn(async () => []) },
  };
  return {
    selectedSpaceId: () => "space-1",
    rpc,
    rpcForSpace: () => rpc,
    createSpaceRpc: () => rpc,
  };
});
vi.mock("../../lib/models/localized-provider-hint", () => ({
  localizedProviderHint: () => "API key",
  providerRowHint: () => null,
}));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce(
      (text, part, index) => `${text}${index > 0 ? String(values[index - 1]) : ""}${part}`,
      "",
    );
  const i18n = {
    locale: "en",
    _: (d: { message?: string; id?: string } | string) =>
      typeof d === "string" ? d : (d.message ?? d.id ?? ""),
  };
  return {
    useLingui: () => ({ t, i18n }),
    Trans: ({ children }: { children?: ReactNode }) => children,
    Plural: ({ one, other, value }: { one: string; other: string; value: number }) =>
      (value === 1 ? one : other).replace("#", String(value)),
  };
});
vi.mock("@designpod/ui-web", async (importOriginal) => {
  const actual = await importOriginal<UiWebModule>();
  const Pass = ({
    children,
    "data-testid": testId,
  }: {
    children?: ReactNode;
    "data-testid"?: string;
  }) => <div data-testid={testId}>{children}</div>;
  return {
    ...actual,
    AlertDialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
      open ? <div>{children}</div> : null,
    AlertDialogAction: ({
      children,
      onClick,
      disabled,
    }: {
      children?: ReactNode;
      onClick?: () => void;
      disabled?: boolean;
    }) => (
      <button type="button" disabled={disabled} onClick={onClick}>
        {children}
      </button>
    ),
    AlertDialogCancel: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => (
      <button type="button" onClick={onClick}>
        {children}
      </button>
    ),
    AlertDialogContent: Pass,
    AlertDialogDescription: Pass,
    AlertDialogFooter: Pass,
    AlertDialogHeader: Pass,
    AlertDialogTitle: Pass,
    Button: ({
      children,
      onClick,
      disabled,
      variant: _variant,
      size: _size,
      ...props
    }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
      <button type="button" disabled={disabled} onClick={onClick} {...props}>
        {children}
      </button>
    ),
    // Dialogs render inline, and only while open.
    Dialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
      open ? <div>{children}</div> : null,
    DialogClose: Pass,
    DialogContent: Pass,
    DialogDescription: ({ children }: { children?: ReactNode }) => (
      <p data-testid="model-description">{children}</p>
    ),
    DialogHeader: Pass,
    DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
    Input: (props: ComponentProps<"input">) => <input {...props} />,
  };
});

import { rpc } from "../../lib/query/rpc";
import { ModelSettingsOverlay } from "./ModelSettingsOverlay";

const STORED_PLACEHOLDER = "Paste a replacement key";
const deepseekEntry = {
  provider: "deepseek",
  providerName: "DeepSeek",
  id: "deepseek-chat",
  label: "DeepSeek Chat",
  billing: "API key",
  auth: "api-key" as const,
  authHint: "API key",
};
const openrouterEntry = {
  provider: "openrouter",
  providerName: "OpenRouter",
  id: "fixture/router-model",
  label: "Router model",
  billing: "API key",
  auth: "api-key" as const,
  authHint: "API key",
};
const compatibleEntry = {
  provider: "openai-compatible",
  providerName: "OpenAI-compatible",
  id: "custom",
  label: "Custom model",
  billing: "Your server",
  auth: "api-key" as const,
  authHint: "Custom server",
  placeholder: true,
  endpointPresets: [{ name: "Ollama Cloud", baseUrl: "https://ollama.com/v1" }],
};
const deepseekCredential = {
  id: "cred-deepseek",
  provider: "deepseek",
  label: "DeepSeek",
  hasKey: true,
  isDefault: true,
  modelId: "deepseek-chat",
};

function account(provider: string, modelId: string) {
  return {
    userId: "user-1",
    email: "ada@example.test",
    name: "Ada",
    spaceId: "space-1",
    isDeploymentOwner: false,
    isAdmin: false,
    needsModel: false,
    defaultProvider: provider,
    defaultModel: modelId,
    hostCredentialProvider: null,
    hostCredentialSource: null,
    computerHost: null,
    canChooseHostComputer: false,
    sandboxProvider: "docker",
    mcpStdioEnabled: false,
    avatarStyle: "organic" as const,
    billingEnabled: false,
    labs: [],
    ticketBoardEnabled: false,
    labsAvailable: [],
    navLinks: [],
    phoneCallsEnabled: false,
  };
}

function buttons(container: HTMLElement, text: string) {
  const found = [...container.querySelectorAll("button")].filter((entry) =>
    entry.textContent?.includes(text),
  );
  if (found.length === 0) throw new Error(`Missing button: ${text}`);
  return found;
}

function keyField(container: HTMLElement) {
  const input = container.querySelector("#model-api-key");
  if (!(input instanceof HTMLInputElement)) throw new Error("Missing API key field");
  return input;
}

function compatibleKeyField(container: HTMLElement) {
  const input = [...container.querySelectorAll("input")].find(
    (entry) => entry.getAttribute("aria-label") === "API key",
  );
  if (!(input instanceof HTMLInputElement)) throw new Error("Missing compatible API key field");
  return input;
}

async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(element: Element | null | undefined) {
  if (!(element instanceof HTMLElement)) throw new Error("Missing element");
  await act(async () => element.click());
  await act(async () => {
    await Promise.resolve();
  });
}

/** Opens the disconnect question and answers it once its preview has been read. */
async function confirmDisconnect(container: HTMLElement) {
  await click(buttons(container, "Disconnect")[0]);
  const answer = () => buttons(container, "Disconnect").at(-1) as HTMLButtonElement;
  await act(async () => {
    await vi.waitFor(() => expect(answer().disabled).toBe(false));
  });
  await click(answer());
}

function section(role: "main" | "approval") {
  const found = document.querySelector(`[data-testid="model-role-${role}"]`);
  if (!found) throw new Error(`Missing ${role} model list`);
  return found;
}

/** Visible names of the open picker's options. */
function pickerOptions() {
  return [...document.querySelectorAll<HTMLElement>('[role="option"]')].map(optionName);
}

async function openPicker(label: string, role: "main" = "main") {
  await click(section(role).querySelector(`button[aria-label="${label}"]`));
}

async function choose(option: string) {
  await click(
    [...document.querySelectorAll('[role="option"]')].find((entry) => optionName(entry) === option),
  );
}

/** Picks a model or a not-connected provider from one of the list's pickers. */
async function pick(label: string, option: string, role: "main" = "main") {
  await openPicker(label, role);
  await choose(option);
}

/** Picks one item from the options menu of the main model's first row. */
async function rowMenu(item: string) {
  await click(
    section("main").querySelector(
      '[data-testid="model-role-row-1"] button[aria-label$=" options"]',
    ),
  );
  await click(
    [...document.querySelectorAll('[role="menuitem"]')].find((entry) => entry.textContent === item),
  );
}

/** Opens a connection's name field from its Rename button. */
async function renameField(container: HTMLElement) {
  await click(buttons(container, "Rename")[0]);
  const input = container.querySelector<HTMLInputElement>("input[maxlength]");
  if (!input) throw new Error("Missing name field");
  return input;
}

/** Opens the connection dialog for the main model's first row. */
const manage = () => rowMenu("Manage provider");

/** The open connection form's title, or the title of the page that replaced the lists. */
function titles(container: HTMLElement) {
  return [
    ...container.querySelectorAll(
      '[data-testid="model-connection-title"], [data-testid="settings-page-title"]',
    ),
  ].map((entry) => entry.textContent);
}

function testQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

async function renderSettings(
  embedded = true,
  queryClient = testQueryClient(),
  scope: "account" | "space" = "space",
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <ModelSettingsOverlay embedded={embedded} scope={scope} onClose={() => undefined} />
      </QueryClientProvider>,
    );
  await act(async () => {
    render();
  });
  await act(async () => {
    await Promise.resolve();
  });
  return {
    container,
    async rerender() {
      await act(async () => {
        render();
      });
    },
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function renderAccountHub(embedded = true, queryClient = testQueryClient()) {
  return renderSettings(embedded, queryClient, "account");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => undefined;
  i18n.loadAndActivate({ locale: "en", messages: {} });
  vi.mocked(rpc.me).mockResolvedValue(account("deepseek", "deepseek-chat"));
  loomApiMocks.cliList.mockResolvedValue({
    managementEnabled: true,
    providers: [],
    activeJobs: [],
  });
  loomApiMocks.cliSetCredentialEnabled.mockResolvedValue({
    ok: true,
    credentialId: deepseekCredential.id,
    enabled: false,
    disabledCredentialIds: [deepseekCredential.id],
  });
  loomApiMocks.mediaModels.mockResolvedValue({
    providers: [],
    image: [],
    video: [],
  });
  loomApiMocks.mediaConfig.mockResolvedValue({
    providers: {},
    cliStatus: {
      codex: { available: false, message: "not installed" },
      grok: { available: false, message: "not installed" },
    },
  });
  loomApiMocks.probeLocal.mockResolvedValue({ servers: [] });
  models.list.mockResolvedValue([deepseekEntry]);
  models.credentials.mockResolvedValue([]);
  const noMedia = { options: [], selected: null };
  models.media.mockResolvedValue({ image: noMedia, video: noMedia });
  autoReview.get.mockResolvedValue({
    mode: "ask",
    enabled: false,
    skipApprovals: false,
    checkerAvailable: true,
  });
  models.connect.mockResolvedValue({});
  models.disconnect.mockResolvedValue(undefined);
  models.disconnectPreview.mockResolvedValue({
    mainModel: false,
    otherChoice: false,
    usedBy: [],
    usedByTotal: 0,
  });
  models.forRole.mockImplementation(() => models.list());
  models.setRole.mockImplementation(
    async ({ role: _role, expectedUserId: _user, ...patch }: Record<string, unknown>) => ({
      primary: null,
      backups: [],
      ...patch,
    }),
  );
  // The main role's first slot is the space default once its provider is connected.
  models.role.mockImplementation(async ({ role }: { role: string }) => {
    if (role !== "main") return { primary: null, backups: [] };
    const [me, credentials] = await Promise.all([rpc.me(), models.credentials()]);
    const connected =
      !me.needsModel &&
      (credentials as { provider: string }[]).some(
        (entry) => entry.provider === me.defaultProvider,
      );
    return {
      primary: connected ? { provider: me.defaultProvider, modelId: me.defaultModel } : null,
      backups: [],
      ...(connected ? { seesImages: true } : {}),
    };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  vi.clearAllMocks();
});

it("reopens on cached models without a spinner and refreshes them behind it", async () => {
  models.credentials.mockResolvedValue([deepseekCredential]);
  const queryClient = testQueryClient();
  const first = await renderSettings(true, queryClient);
  expect(first.container.querySelector('[data-testid="model-role-row-1"]')).not.toBeNull();
  await first.unmount();

  const hold = new Promise<never>(() => undefined);
  models.list.mockReturnValue(hold);
  models.role.mockReturnValue(hold);
  models.forRole.mockReturnValue(hold);
  const listCalls = models.list.mock.calls.length;
  const roleCalls = models.role.mock.calls.length;
  const view = await renderSettings(true, queryClient);
  try {
    expect(view.container.querySelector('[aria-label="Loading model catalog…"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="model-role-row-1"]')).not.toBeNull();
    expect(models.list.mock.calls.length).toBeGreaterThan(listCalls);
    expect(models.role.mock.calls.length).toBeGreaterThan(roleCalls);
  } finally {
    await view.unmount();
  }
});

it("shows a stored BYOK key when provider settings reopen", async () => {
  models.credentials.mockResolvedValue([deepseekCredential]);

  const view = await renderSettings();
  try {
    expect(view.container.querySelector("#model-api-key")).toBeNull();
    await manage();
    expect(titles(view.container)).toEqual(["DeepSeek"]);
    const input = keyField(view.container);
    expect(input.value).toBe("");
    expect(input.placeholder).toBe(STORED_PLACEHOLDER);
    expect(input.type).toBe("password");
    expect(view.container.textContent).not.toContain("sk-");
    expect(buttons(view.container, "Replace API key")[0]?.disabled).toBe(true);

    await typeInto(input, "sk-replacement-key");
    expect(keyField(view.container).value).toBe("sk-replacement-key");

    await typeInto(keyField(view.container), "");
    expect(keyField(view.container).value).toBe("");
    expect(keyField(view.container).placeholder).toBe(STORED_PLACEHOLDER);

    await typeInto(keyField(view.container), "sk-replacement-key");
    await click(buttons(view.container, "Replace API key")[0]);
    expect(models.connect).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "deepseek", apiKey: "sk-replacement-key" }),
    );
    // The connection's page stays open and shows the stored key again.
    expect(titles(view.container)).toEqual(["DeepSeek"]);
    expect(keyField(view.container).value).toBe("");
    expect(keyField(view.container).placeholder).toBe(STORED_PLACEHOLDER);

    models.credentials.mockResolvedValue([]);
    await confirmDisconnect(view.container);
    expect(models.disconnect).toHaveBeenCalledWith({
      provider: "deepseek",
      credentialId: "cred-deepseek",
    });
    expect(view.container.querySelector("#model-api-key")).toBeNull();

    await pick("Change Main model", "DeepSeek");
    expect(titles(view.container)).toEqual(["Connect DeepSeek"]);
    expect(keyField(view.container).value).toBe("");
    expect(keyField(view.container).placeholder).toBe("sk-…");
  } finally {
    await view.unmount();
  }
});

/** The field a visible label names, as the shared settings fields label their inputs. */
function labeled(container: HTMLElement, text: string) {
  const label = [...container.querySelectorAll("label")].find(
    (entry) => entry.textContent === text,
  );
  const field = label?.htmlFor ? container.ownerDocument.getElementById(label.htmlFor) : null;
  return (field ?? label?.querySelector('[role="checkbox"]') ?? null) as HTMLInputElement | null;
}

it("offers no model settings for a model the catalog describes", async () => {
  models.list.mockResolvedValue([{ ...deepseekEntry, contextWindow: 128_000, maxTokens: 8_000 }]);
  models.credentials.mockResolvedValue([deepseekCredential]);

  const view = await renderSettings();
  try {
    await rowMenu("Manage provider");
    expect(view.container.querySelector('[data-testid="model-provider-models"]')).toBeNull();
    await click(view.container.querySelector('button[aria-label="Back"]'));
    await click(
      section("main").querySelector(
        '[data-testid="model-role-row-1"] button[aria-label$=" options"]',
      ),
    );
    const items = [...document.querySelectorAll('[role="menuitem"]')].map(
      (entry) => entry.textContent,
    );
    expect(items).toContain("Manage provider");
    expect(items).not.toContain("Manage model");
  } finally {
    await view.unmount();
  }
});

it("returns to the provider list when a refresh removes the open model", async () => {
  vi.mocked(rpc.me).mockResolvedValue(account("openai-compatible", "model-a"));
  models.list.mockResolvedValue([compatibleEntry]);
  models.credentials.mockResolvedValue([compatibleCredential]);
  models.saveModelSettings.mockResolvedValue({ ok: true });
  const view = await renderSettings();
  try {
    await rowMenu("Manage model");
    expect(view.container.querySelector('[data-testid="model-settings-page"]')).not.toBeNull();
    models.credentials.mockResolvedValue([
      { ...compatibleCredential, modelId: "model-b", enabledModelIds: ["model-b"] },
    ]);
    await typeInto(labeled(view.container, "Maximum output tokens")!, "2000");
    await click(buttons(view.container, "Save").find((entry) => entry.textContent === "Save"));
    // The save, the refresh after it and the return to the list each take their own turn.
    await vi.waitFor(() =>
      expect(view.container.querySelector('[data-testid="model-settings-page"]')).toBeNull(),
    );
    expect(view.container.textContent).toContain("model-b");
    expect(labeled(view.container, "Maximum output tokens")).toBeNull();
  } finally {
    await view.unmount();
  }
});

it("resets a customized model to its defaults", async () => {
  models.list.mockResolvedValue([deepseekEntry]);
  models.credentials.mockResolvedValue([
    { ...deepseekCredential, modelSettings: { "deepseek-chat": { maxTokens: 4096 } } },
  ]);
  models.saveModelSettings
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ ok: true });

  const view = await renderSettings();
  try {
    await rowMenu("Manage model");
    expect(labeled(view.container, "Maximum output tokens")?.value).toBe("4096");
    const reset = () =>
      click(
        buttons(view.container, "Reset to defaults").find(
          (entry) => entry.textContent === "Reset to defaults",
        ),
      );
    await reset();
    expect(view.container.querySelector('[role="alert"]')).not.toBeNull();
    await reset();
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    expect(models.saveModelSettings).toHaveBeenCalledWith({
      credentialId: "cred-deepseek",
      modelId: "deepseek-chat",
      settings: {},
    });
  } finally {
    await view.unmount();
  }
});

it("lets a model the catalog cannot describe read images and think", async () => {
  vi.mocked(rpc.me).mockResolvedValue(account("openai-compatible", "model-a"));
  models.list.mockResolvedValue([compatibleEntry]);
  models.credentials.mockResolvedValue([compatibleCredential]);
  models.saveModelSettings.mockResolvedValue({ ok: true });

  const view = await renderSettings();
  try {
    await rowMenu("Manage model");
    expect(labeled(view.container, "Maximum output tokens")?.placeholder).toBe("4096");
    expect(labeled(view.container, "Maximum images per request")).toBeNull();
    await click(labeled(view.container, "Supports images"));
    expect(labeled(view.container, "Maximum images per request")).not.toBeNull();
    await click(buttons(view.container, "Save").find((entry) => entry.textContent === "Save"));
    expect(models.saveModelSettings).toHaveBeenCalledWith({
      credentialId: "cred-compatible",
      modelId: "model-a",
      settings: { images: true, reasoning: false },
    });
  } finally {
    await view.unmount();
  }
});

it("renaming a connection keeps unsaved form fields", async () => {
  models.credentials.mockResolvedValue([deepseekCredential]);
  models.rename.mockResolvedValue(undefined);

  const view = await renderSettings();
  try {
    await manage();
    await typeInto(keyField(view.container), "sk-half-typed");
    const nameInput = await renameField(view.container);
    await typeInto(nameInput, "Renamed");
    models.credentials.mockResolvedValue([{ ...deepseekCredential, label: "Renamed" }]);
    const nameForm = nameInput.closest("form");
    const nameSave = nameForm?.querySelector('button[type="submit"]');
    if (!(nameSave instanceof HTMLButtonElement)) throw new Error("Missing name save button");
    await click(nameSave);
    await act(async () => {
      for (let index = 0; index < 5; index += 1) await flush();
    });
    expect(models.rename).toHaveBeenCalledWith({
      credentialId: "cred-deepseek",
      label: "Renamed",
    });
    expect(titles(view.container)).toEqual(["DeepSeek (Renamed)"]);
    expect(keyField(view.container).value).toBe("sk-half-typed");
  } finally {
    await view.unmount();
  }
});

it("leaves the key field empty until a key is saved", async () => {
  const view = await renderSettings();
  try {
    await pick("Change Main model", "DeepSeek");
    const input = keyField(view.container);
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("sk-…");
    expect(view.container.textContent).not.toContain(STORED_PLACEHOLDER);
  } finally {
    await view.unmount();
  }
});

it("shows just the connection action when no model is available", async () => {
  vi.mocked(rpc.me).mockResolvedValue({
    ...account("deepseek", "deepseek-chat"),
    needsModel: true,
  });
  const view = await renderSettings();
  try {
    expect(section("main").querySelector('[data-testid="model-role-default"]')?.textContent).toBe(
      "Choose a model",
    );
    expect(view.container.querySelector('[data-testid="model-role-approval"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="model-role-computer"]')).toBeNull();
    expect(
      view.container.querySelector('[data-testid="provider-section-subscriptions"]'),
    ).toBeNull();
    expect(view.container.querySelector('[data-testid="provider-section-apis"]')).toBeNull();
  } finally {
    await view.unmount();
  }

  vi.mocked(rpc.me).mockResolvedValue(account("deepseek", "deepseek-chat"));
  models.credentials.mockResolvedValue([deepseekCredential]);
  const connected = await renderSettings();
  try {
    expect(section("main").querySelector('[data-testid="model-role-default"]')).toBeNull();
    expect(
      section("main").querySelector('[data-testid="model-role-row-1"]')?.textContent,
    ).toContain("DeepSeek Chat");
  } finally {
    await connected.unmount();
  }
});

it("shows the approval model only in Auto", async () => {
  const asking = await renderSettings();
  try {
    expect(asking.container.querySelector('[data-testid="model-role-approval"]')).toBeNull();
  } finally {
    await asking.unmount();
  }
  autoReview.get.mockResolvedValue({
    mode: "auto",
    enabled: true,
    skipApprovals: false,
    checkerAvailable: false,
  });
  const auto = await renderSettings();
  try {
    await vi.waitFor(() =>
      expect(
        section("approval").querySelector('[data-testid="model-role-default"]')?.textContent,
      ).toBe("Choose a model"),
    );
  } finally {
    await auto.unmount();
  }
});

it("never renders a separate computer-use model list even when main cannot read images or legacy computer choices exist", async () => {
  models.credentials.mockResolvedValue([deepseekCredential]);
  const role = models.role.getMockImplementation()!;
  models.role.mockImplementation(async (input: { role: string }) => {
    if (input.role === "computer") {
      return {
        primary: { provider: "deepseek", modelId: "deepseek-chat" },
        backups: [{ provider: "openrouter", modelId: "anthropic/claude-sonnet-4" }],
        deploymentPrimary: null,
      };
    }
    if (input.role === "main") {
      return {
        ...(await role(input)),
        seesImages: false,
      };
    }
    return role(input);
  });
  const view = await renderSettings();
  try {
    await vi.waitFor(() => expect(section("main").textContent).toContain("DeepSeek Chat"));
    expect(view.container.querySelector('[data-testid="model-role-computer"]')).toBeNull();
    const menuTrigger = section("main").querySelector(
      '[data-testid="model-role-row-1"] button[aria-label$=" options"]',
    );
    if (menuTrigger) {
      await click(menuTrigger);
      expect(
        [...document.querySelectorAll('[role="menuitem"]')].some((entry) =>
          entry.textContent?.includes("Computer-use model"),
        ),
      ).toBe(false);
    }
  } finally {
    await view.unmount();
  }
});

it("connects a provider from Add fallback without replacing the main model, then picks its model", async () => {
  models.list.mockResolvedValue([deepseekEntry, openrouterEntry]);
  models.credentials.mockResolvedValue([deepseekCredential]);
  const view = await renderSettings();
  try {
    await openPicker("Add fallback");
    expect(pickerOptions()).toContain("OpenRouter");
    await choose("OpenRouter");
    expect(titles(view.container)).toEqual(["Connect OpenRouter"]);
    await typeInto(keyField(view.container), "sk-fixture-router");
    models.credentials.mockResolvedValue([
      deepseekCredential,
      {
        id: "cred-openrouter",
        provider: "openrouter",
        label: "OpenRouter",
        hasKey: true,
        isDefault: false,
        modelId: openrouterEntry.id,
      },
    ]);
    await click(buttons(view.container, "Connect API key")[0]);
    expect(models.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "openrouter",
        apiKey: "sk-fixture-router",
        modelId: openrouterEntry.id,
        makeDefault: false,
      }),
    );
    // The key belongs to the provider; its models are then chosen in the reopened picker.
    expect(titles(view.container)).toEqual([]);
    expect(models.setRole).not.toHaveBeenCalled();
    expect(pickerOptions()).toEqual([openrouterEntry.label]);
    await choose(openrouterEntry.label);
    expect(models.setRole).toHaveBeenCalledTimes(1);
    // The unchanged main model is left out, so the save cannot rewrite it.
    const [saved] = vi.mocked(models.setRole).mock.calls[0]!;
    expect(saved).toMatchObject({
      role: "main",
      backups: [
        { provider: "openrouter", modelId: openrouterEntry.id, credentialId: "cred-openrouter" },
      ],
    });
    expect(saved).not.toHaveProperty("primary");
  } finally {
    await view.unmount();
  }
});

it("connects the first account provider from the Add Provider modal and makes it default", async () => {
  vi.mocked(rpc.me).mockResolvedValue({
    ...account("deepseek", "deepseek-chat"),
    needsModel: true,
  });
  const view = await renderAccountHub();
  try {
    await click(view.container.querySelector('[data-testid="add-provider-button"]'));
    await click(document.querySelector('[data-testid="add-provider-tab-api"]'));
    await click(document.querySelector('[data-testid="add-provider-option-deepseek"]'));
    expect(document.querySelector('[data-testid="add-provider-modal"]')?.textContent).toContain(
      "Connect DeepSeek",
    );
    await typeInto(keyField(document.body), "sk-fixture-deepseek");
    await click(buttons(document.body, "Connect API key")[0]);
    expect(models.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "deepseek",
        apiKey: "sk-fixture-deepseek",
        makeDefault: true,
        scope: "account",
      }),
    );
    expect(models.setRole).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="add-provider-modal"]')).toBeNull();
  } finally {
    await view.unmount();
  }
});

it("shows a Space only its own role lists and makes a new connection its main model there", async () => {
  vi.mocked(rpc.me).mockResolvedValue({
    ...account("deepseek", "deepseek-chat"),
    needsModel: true,
  });
  const view = await renderSettings(true, testQueryClient(), "space");
  try {
    expect(view.container.querySelector('[data-testid="model-role-main"]')).not.toBeNull();
    // Connections are the account's, so a Space does not list or add them.
    expect(view.container.querySelector('[data-testid="model-providers"]')).toBeNull();
    expect(models.role).toHaveBeenCalledWith(
      expect.objectContaining({ role: "main", scope: "space" }),
      expect.anything(),
    );
    await pick("Change Main model", "DeepSeek");
    await typeInto(keyField(view.container), "sk-fixture-deepseek");
    await click(buttons(view.container, "Connect API key")[0]);
    expect(models.connect).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "deepseek", makeDefault: true, scope: "space" }),
    );
  } finally {
    await view.unmount();
  }
});

it("shows Cloudflare account and gateway fields for a new and a saved connection", async () => {
  const entry = {
    provider: "cloudflare-ai-gateway",
    providerName: "Cloudflare AI Gateway",
    id: "workers-ai/@cf/meta/llama-3.1-8b-instruct",
    label: "Llama",
    billing: "API key",
    auth: "api-key" as const,
    authHint: "API key",
    routingFields: ["accountId" as const, "gatewayId" as const],
  };
  vi.mocked(rpc.me).mockResolvedValue(account(entry.provider, entry.id));
  models.list.mockResolvedValue([entry]);
  models.credentials.mockResolvedValue([]);

  const fresh = await renderSettings();
  try {
    await pick("Change Main model", "Cloudflare AI Gateway");
    const accountId = fresh.container.querySelector("#model-account-id");
    const gatewayId = fresh.container.querySelector("#model-gateway-id");
    expect(accountId).toBeInstanceOf(HTMLInputElement);
    expect(gatewayId).toBeInstanceOf(HTMLInputElement);
    expect((accountId as HTMLInputElement).value).toBe("");
    expect((gatewayId as HTMLInputElement).value).toBe("");
    expect(fresh.container.textContent).toContain("Account ID");
    expect(fresh.container.textContent).toContain("Gateway ID");
  } finally {
    await fresh.unmount();
  }

  models.credentials.mockResolvedValue([
    {
      id: "cred-cf",
      provider: entry.provider,
      label: "Cloudflare AI Gateway",
      hasKey: true,
      isDefault: true,
      accountId: "acct1234",
      gatewayId: "gateway-1",
      modelId: entry.id,
    },
  ]);
  const saved = await renderSettings();
  try {
    await manage();
    expect((saved.container.querySelector("#model-account-id") as HTMLInputElement).value).toBe(
      "acct1234",
    );
    expect((saved.container.querySelector("#model-gateway-id") as HTMLInputElement).value).toBe(
      "gateway-1",
    );
  } finally {
    await saved.unmount();
  }
});

it("offers zero data retention only where the provider supports it and saves it explicitly", async () => {
  const entry = {
    provider: "example-gateway",
    providerName: "Example Gateway",
    id: "example/model",
    label: "Example",
    billing: "API key",
    auth: "api-key" as const,
    authHint: "API key",
    dataRetentionControl: true as const,
  };
  const { dataRetentionControl: _control, ...withoutControl } = entry;
  const plain = { ...withoutControl, provider: "example-plain", providerName: "Example Plain" };
  const credential = {
    id: "cred-gw",
    provider: entry.provider,
    label: "Example Gateway",
    hasKey: true,
    isDefault: true,
    modelId: entry.id,
  };
  vi.mocked(rpc.me).mockResolvedValue(account(entry.provider, entry.id));
  models.list.mockResolvedValue([entry, plain]);
  models.credentials.mockResolvedValue([credential]);
  models.connect.mockResolvedValue({ ...credential, zeroDataRetention: true });

  const view = await renderSettings();
  try {
    await manage();
    const toggle = () => view.container.querySelector("[role='switch']");
    expect(toggle()?.getAttribute("aria-checked")).toBe("false");
    expect(() => buttons(view.container, "Save")).toThrow("Missing button");
    await click(toggle());
    expect(toggle()?.getAttribute("aria-checked")).toBe("true");
    await click(buttons(view.container, "Save")[0]);
    expect(models.connect).toHaveBeenLastCalledWith(
      expect.objectContaining({
        provider: entry.provider,
        zeroDataRetention: true,
        credentialId: credential.id,
      }),
    );
    expect(models.connect.mock.lastCall?.[0]).not.toHaveProperty("apiKey");
  } finally {
    await view.unmount();
  }

  models.credentials.mockResolvedValue([{ ...credential, zeroDataRetention: true }]);
  const saved = await renderSettings();
  try {
    await manage();
    const toggle = saved.container.querySelector("[role='switch']");
    expect(toggle?.getAttribute("aria-checked")).toBe("true");
    await click(toggle);
    await click(buttons(saved.container, "Save")[0]);
    expect(models.connect).toHaveBeenLastCalledWith(
      expect.objectContaining({ zeroDataRetention: false }),
    );
  } finally {
    await saved.unmount();
  }

  vi.mocked(rpc.me).mockResolvedValue(account(plain.provider, plain.id));
  models.credentials.mockResolvedValue([{ ...credential, provider: plain.provider }]);
  const unsupported = await renderSettings();
  try {
    await manage();
    expect(unsupported.container.querySelector("[role='switch']")).toBeNull();
  } finally {
    await unsupported.unmount();
  }
});

it("shows a stored OpenAI-compatible key and stays empty when none is saved", async () => {
  vi.mocked(rpc.me).mockResolvedValue(account("openai-compatible", "deepseek-chat"));
  models.list.mockResolvedValue([compatibleEntry]);
  models.credentials.mockResolvedValue([
    {
      id: "cred-compatible",
      provider: "openai-compatible",
      label: "DeepSeek",
      hasKey: true,
      isDefault: true,
      baseUrl: "https://api.deepseek.com/v1",
      modelId: "deepseek-chat",
    },
  ]);

  const stored = await renderSettings();
  try {
    await manage();
    const input = compatibleKeyField(stored.container);
    expect(input.value).toBe("");
    expect(input.placeholder).toBe(STORED_PLACEHOLDER);
  } finally {
    await stored.unmount();
  }

  models.credentials.mockResolvedValue([
    {
      id: "cred-compatible",
      provider: "openai-compatible",
      label: "Local",
      hasKey: false,
      isDefault: true,
      baseUrl: "http://127.0.0.1:8000/v1",
      modelId: "local-model",
    },
  ]);
  const empty = await renderSettings();
  try {
    await manage();
    const input = compatibleKeyField(empty.container);
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("Optional");
  } finally {
    await empty.unmount();
  }
});

/**
 * Accessible name per accname: aria-labelledby wins, and a labelling element's
 * text includes the control's own aria-label when the control sits inside it.
 */
function accessibleName(element: Element) {
  const ids = element.getAttribute("aria-labelledby")?.split(/\s+/) ?? [];
  if (!ids.length) return element.getAttribute("aria-label") ?? "";
  return ids
    .map((id) => {
      const label = document.getElementById(id);
      if (!label) return "";
      const own = label.contains(element) ? element.getAttribute("aria-label") : null;
      return [label.textContent, own].filter(Boolean).join(" ");
    })
    .join(" ");
}

/** The checkbox whose accessible name is exactly `id`. */
function modelCheckbox(container: HTMLElement, id: string) {
  const found = [...container.querySelectorAll("[role='checkbox']")].find(
    (entry) => accessibleName(entry) === id,
  );
  if (!(found instanceof HTMLElement)) throw new Error(`Missing model checkbox: ${id}`);
  return {
    element: found,
    get checked() {
      return found.getAttribute("aria-checked") === "true";
    },
    get disabled() {
      return found.getAttribute("aria-disabled") === "true" || found.hasAttribute("data-disabled");
    },
    click: () => found.click(),
  };
}

const compatibleCredential = {
  id: "cred-compatible",
  provider: "openai-compatible",
  label: "Local",
  hasKey: false,
  isDefault: true,
  baseUrl: "http://127.0.0.1:8000/v1",
  modelId: "model-a",
  enabledModelIds: ["model-a"],
};

/** Renders a saved compatible connection as the main model and opens its dialog. */
async function renderCompatible(credential: object = compatibleCredential) {
  vi.mocked(rpc.me).mockResolvedValue(account("openai-compatible", "model-a"));
  models.list.mockResolvedValue([compatibleEntry]);
  models.credentials.mockResolvedValue([credential]);
  const view = await renderSettings();
  await manage();
  return view;
}

async function renderCompatibleWithProbe(probed: string[]) {
  models.probeOpenAiCompatible.mockResolvedValue({ models: probed });
  const view = await renderCompatible();
  await act(async () => vi.waitFor(() => expect(models.probeOpenAiCompatible).toHaveBeenCalled()));
  return view;
}

it("sends the ticked models other than the default when an OpenAI-compatible endpoint saves", async () => {
  const view = await renderCompatibleWithProbe(["model-a", "model-b", "model-c"]);
  try {
    expect(modelCheckbox(view.container, "model-b").checked).toBe(false);
    await act(async () => {
      modelCheckbox(view.container, "model-b").click();
    });
    expect(modelCheckbox(view.container, "model-b").checked).toBe(true);
    await click(buttons(view.container, "Save")[0]);
    expect(models.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "openai-compatible",
        modelId: "model-a",
        enabledModelIds: ["model-b"],
      }),
    );
  } finally {
    await view.unmount();
  }
});

it("keeps the default model checked and disabled", async () => {
  const view = await renderCompatibleWithProbe(["model-a", "model-b"]);
  try {
    const defaultBox = modelCheckbox(view.container, "model-a");
    expect(defaultBox.checked).toBe(true);
    expect(defaultBox.disabled).toBe(true);
    await act(async () => {
      defaultBox.click();
    });
    expect(modelCheckbox(view.container, "model-a").checked).toBe(true);
    expect(modelCheckbox(view.container, "model-b").disabled).toBe(false);
  } finally {
    await view.unmount();
  }
});

it("filters the models a probe found and keeps a hidden tick", async () => {
  const probed = Array.from({ length: 12 }, (_, index) => `model-${index + 1}`);
  const view = await renderCompatibleWithProbe(probed);
  try {
    const rowNames = () =>
      [
        ...(view.container
          .querySelector('[data-testid="compatible-model-rows"]')
          ?.querySelectorAll("[role='checkbox']") ?? []),
      ].map(accessibleName);
    const search = view.container.querySelector("input[aria-label='Search models']");
    if (!(search instanceof HTMLInputElement)) throw new Error("Missing model search");
    expect(rowNames()).toHaveLength(13);
    await act(async () => {
      modelCheckbox(view.container, "model-7").click();
    });
    await typeInto(search, "model-1");
    expect(rowNames()).toEqual(["model-1", "model-10", "model-11", "model-12"]);
    await typeInto(search, "");
    expect(modelCheckbox(view.container, "model-7").checked).toBe(true);
  } finally {
    await view.unmount();
  }
});

it("lists saved models as checked rows before the server is probed", async () => {
  const view = await renderCompatible({
    ...compatibleCredential,
    enabledModelIds: ["model-a", "model-b"],
  });
  try {
    expect(modelCheckbox(view.container, "model-b").checked).toBe(true);
    await click(view.container.querySelector('[role="combobox"][aria-label="Models from server"]'));
    expect(pickerOptions()).toEqual(["model-a", "model-b", "Other model…"]);
  } finally {
    await view.unmount();
  }
});

it("offers a saved compatible model in the main picker and uses it", async () => {
  vi.mocked(rpc.me).mockResolvedValue(account("openai-compatible", "model-a"));
  models.list.mockResolvedValue([compatibleEntry]);
  models.credentials.mockResolvedValue([
    { ...compatibleCredential, enabledModelIds: ["model-a", "model-b"] },
  ]);
  const view = await renderSettings();
  try {
    await openPicker("Change model-a");
    expect(pickerOptions()).toEqual(expect.arrayContaining(["model-a", "model-b"]));
    await choose("model-b");
    expect(models.setRole).toHaveBeenCalledWith(
      expect.objectContaining({
        role: "main",
        primary: {
          provider: "openai-compatible",
          modelId: "model-b",
          credentialId: "cred-compatible",
        },
        backups: [],
      }),
      expect.anything(),
    );
  } finally {
    await view.unmount();
  }
});

it("names each model checkbox by its id alone", async () => {
  const view = await renderCompatibleWithProbe(["model-a", "model-b"]);
  try {
    const names = [...view.container.querySelectorAll("[role='checkbox']")].map(accessibleName);
    expect(names).toEqual(["model-a", "model-b"]);
  } finally {
    await view.unmount();
  }
});

it("lists not-connected providers by name alone", async () => {
  models.list.mockResolvedValue([deepseekEntry, compatibleEntry]);
  const view = await renderSettings();
  try {
    await openPicker("Change Main model");
    expect(pickerOptions()).toEqual(["DeepSeek", "Ollama Cloud", "OpenAI-compatible"]);
    expect(document.querySelectorAll("[cmdk-group-heading]")).toHaveLength(0);
  } finally {
    await view.unmount();
  }
});

it("keeps a saved model listed, unticked, after a refused save", async () => {
  models.connect.mockRejectedValue(new Error("In use by Helper"));
  const view = await renderCompatible({
    ...compatibleCredential,
    enabledModelIds: ["model-a", "model-b"],
  });
  try {
    await act(async () => {
      modelCheckbox(view.container, "model-b").click();
    });
    await click(buttons(view.container, "Save")[0]);
    expect(models.connect).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: "model-a", enabledModelIds: [] }),
    );
    expect(view.container.textContent).toContain("In use by Helper");
    expect(modelCheckbox(view.container, "model-b").checked).toBe(false);
  } finally {
    await view.unmount();
  }
});

it("hides a credential in a refused save's message", async () => {
  models.connect.mockRejectedValue(
    new Error("Incorrect API key provided: example-1234. Check the key."),
  );
  const view = await renderCompatible({
    ...compatibleCredential,
    enabledModelIds: ["model-a", "model-b"],
  });
  try {
    await act(async () => {
      modelCheckbox(view.container, "model-b").click();
    });
    await click(buttons(view.container, "Save")[0]);
    expect(view.container.textContent).toContain("Incorrect API key provided: •••. Check the key.");
    expect(view.container.textContent).not.toContain("example-1234");
  } finally {
    await view.unmount();
  }
});

function baseUrlField(container: HTMLElement) {
  const input = container.querySelector("#model-base-url");
  if (!(input instanceof HTMLInputElement)) throw new Error("Missing server URL field");
  return input;
}

it("drops the saved ticks and rows when the server URL changes, and restores them on the saved URL", async () => {
  const view = await renderCompatible({
    ...compatibleCredential,
    enabledModelIds: ["model-a", "model-b"],
  });
  try {
    await typeInto(baseUrlField(view.container), "http://other.test/v1");
    expect(() => modelCheckbox(view.container, "model-b")).toThrow();
    await typeInto(baseUrlField(view.container), compatibleCredential.baseUrl);
    expect(modelCheckbox(view.container, "model-b").checked).toBe(true);
    await typeInto(baseUrlField(view.container), "http://other.test/v1");
    await click(buttons(view.container, "Save")[0]);
    expect(models.connect).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: "http://other.test/v1", enabledModelIds: [] }),
    );
  } finally {
    await view.unmount();
  }
});

it("probes with the editing credential id without sending saved header values", async () => {
  const view = await renderCompatibleWithProbe(["model-a"]);
  try {
    expect(models.probeOpenAiCompatible).toHaveBeenCalledWith({
      baseUrl: compatibleCredential.baseUrl,
      apiKey: undefined,
      headers: undefined,
      apiProtocol: "chat-completions",
      credentialId: compatibleCredential.id,
    });
  } finally {
    await view.unmount();
  }
});

function protocolField(container: HTMLElement) {
  const trigger = container.querySelector<HTMLElement>('[role="combobox"][aria-label="Protocol"]');
  if (!trigger) throw new Error("Missing protocol select");
  return trigger;
}

it("offers the three wire protocols only on a custom endpoint, keeping the saved choice", async () => {
  const view = await renderCompatible({
    ...compatibleCredential,
    apiProtocol: "anthropic-messages",
  });
  try {
    expect(protocolField(view.container).textContent).toBe("Anthropic Messages");
    await click(protocolField(view.container));
    expect(pickerOptions()).toEqual(["Chat Completions", "Responses", "Anthropic Messages"]);
    await choose("Responses");
    await click(buttons(view.container, "Save")[0]);
    expect(models.connect).toHaveBeenLastCalledWith(
      expect.objectContaining({ apiProtocol: "responses" }),
    );
  } finally {
    await view.unmount();
  }

  // A catalog provider's connection has no protocol choice.
  vi.mocked(rpc.me).mockResolvedValue(account("deepseek", "deepseek-chat"));
  loomApiMocks.cliList.mockResolvedValue({
    managementEnabled: true,
    providers: [],
    activeJobs: [],
  });
  loomApiMocks.cliSetCredentialEnabled.mockResolvedValue({
    ok: true,
    credentialId: deepseekCredential.id,
    enabled: false,
    disabledCredentialIds: [deepseekCredential.id],
  });
  loomApiMocks.mediaModels.mockResolvedValue({
    providers: [],
    image: [],
    video: [],
  });
  loomApiMocks.mediaConfig.mockResolvedValue({
    providers: {},
    cliStatus: {
      codex: { available: false, message: "not installed" },
      grok: { available: false, message: "not installed" },
    },
  });
  loomApiMocks.probeLocal.mockResolvedValue({ servers: [] });
  models.list.mockResolvedValue([deepseekEntry]);
  models.credentials.mockResolvedValue([deepseekCredential]);
  const catalog = await renderSettings();
  try {
    await manage();
    expect(catalog.container.querySelector('[aria-label="Protocol"]')).toBeNull();
  } finally {
    await catalog.unmount();
  }
});

it("keeps the chosen protocol when the endpoint changes and probes with it", async () => {
  models.probeOpenAiCompatible.mockResolvedValue({ models: ["model-a"] });
  const view = await renderCompatible({
    ...compatibleCredential,
    apiProtocol: "anthropic-messages",
  });
  try {
    await typeInto(baseUrlField(view.container), "http://127.0.0.1:9000/v1");
    expect(protocolField(view.container).textContent).toBe("Anthropic Messages");
    await act(async () =>
      vi.waitFor(() => expect(models.probeOpenAiCompatible).toHaveBeenCalled()),
    );
    expect(models.probeOpenAiCompatible).toHaveBeenLastCalledWith(
      expect.objectContaining({ apiProtocol: "anthropic-messages" }),
    );
  } finally {
    await view.unmount();
  }
});

it("shows saved header names only, preserves untouched headers and explicitly clears removed headers", async () => {
  const view = await renderCompatible({ ...compatibleCredential, headerNames: ["x-session"] });
  try {
    const name = view.container.querySelector(
      'input[aria-label="Header name"]',
    ) as HTMLInputElement;
    const value = view.container.querySelector(
      'input[aria-label="Header value"]',
    ) as HTMLInputElement;
    expect(name.value).toBe("x-session");
    expect(value.type).toBe("password");
    expect(value.placeholder).toBe("••••••••");
    expect(value.value).toBe("");
    await click(buttons(view.container, "Save")[0]);
    expect(models.connect).toHaveBeenLastCalledWith(
      expect.objectContaining({ headers: undefined }),
    );
    await click(view.container.querySelector('button[aria-label="Remove header"]'));
    await click(buttons(view.container, "Save")[0]);
    expect(models.connect).toHaveBeenLastCalledWith(expect.objectContaining({ headers: {} }));
  } finally {
    await view.unmount();
  }
});

it.each([" http://127.0.0.1:8000/v1 ", "http://127.0.0.1:8000/v1/", "http://127.0.0.1:8000"])(
  "preserves saved header rows at the equivalent endpoint %s",
  async (endpoint) => {
    const view = await renderCompatible({
      ...compatibleCredential,
      headerNames: ["x-session", "x-route"],
    });
    try {
      await typeInto(baseUrlField(view.container), endpoint);
      const names = view.container.querySelectorAll<HTMLInputElement>(
        'input[aria-label="Header name"]',
      );
      const values = view.container.querySelectorAll<HTMLInputElement>(
        'input[aria-label="Header value"]',
      );
      expect([...names].map((input) => input.value)).toEqual(["x-session", "x-route"]);
      expect([...values].map((input) => input.placeholder)).toEqual(["••••••••", "••••••••"]);
      expect([...values].map((input) => input.value)).toEqual(["", ""]);
      await typeInto(values[0]!, "fake-session-secret");
      // Editing one saved header must retain the other row and require its value too.
      expect(buttons(view.container, "Save")[0]?.disabled).toBe(true);
      await typeInto(values[1]!, "fake-routing-secret");
      await click(buttons(view.container, "Save")[0]);
      expect(models.connect).toHaveBeenLastCalledWith(
        expect.objectContaining({
          headers: { "x-session": "fake-session-secret", "x-route": "fake-routing-secret" },
        }),
      );
    } finally {
      await view.unmount();
    }
  },
);

it("does not inherit saved header rows or placeholders at another origin", async () => {
  const view = await renderCompatible({ ...compatibleCredential, headerNames: ["x-session"] });
  try {
    await typeInto(baseUrlField(view.container), "http://other.test/v1");
    expect(view.container.querySelector('input[aria-label="Header name"]')).toBeNull();
    await click(buttons(view.container, "Add header")[0]);
    await typeInto(
      view.container.querySelector<HTMLInputElement>('input[aria-label="Header name"]')!,
      "x-session",
    );
    const value = view.container.querySelector<HTMLInputElement>(
      'input[aria-label="Header value"]',
    )!;
    expect(value.placeholder).toBe("");
  } finally {
    await view.unmount();
  }
});

it("disables Save for invalid custom header names", async () => {
  const view = await renderCompatibleWithProbe(["model-a"]);
  try {
    await click(buttons(view.container, "Add header")[0]);
    const name = view.container.querySelector(
      'input[aria-label="Header name"]',
    ) as HTMLInputElement;
    const value = view.container.querySelector(
      'input[aria-label="Header value"]',
    ) as HTMLInputElement;
    await typeInto(name, "Authorization");
    await typeInto(value, "long-session-secret");
    expect(buttons(view.container, "Save")[0]?.disabled).toBe(true);
    await typeInto(name, "bad name");
    expect(buttons(view.container, "Save")[0]?.disabled).toBe(true);
  } finally {
    await view.unmount();
  }
});

it("opens the Ollama preset with a required key and saves a compatible connection", async () => {
  HTMLElement.prototype.scrollTo = vi.fn();
  models.list.mockResolvedValue([compatibleEntry]);
  models.credentials.mockResolvedValue([]);
  models.probeOpenAiCompatible.mockResolvedValue({ models: ["fixture-model"] });
  const view = await renderSettings(false);
  try {
    await pick("Change Main model", "Ollama Cloud");
    expect(titles(view.container)).toContain("Connect Ollama Cloud");
    expect(
      view.container.querySelector('input[aria-label="OpenAI-compatible server URL"]'),
    ).toBeNull();
    expect(
      [...view.container.querySelectorAll("button")].filter(
        (row) => row.textContent === "Setup help",
      ),
    ).toHaveLength(0);
    expect(
      [...view.container.querySelectorAll("button")].filter((row) => row.textContent === "API key"),
    ).toHaveLength(0);
    const key = view.container.querySelector('input[aria-label="API key"]') as HTMLInputElement;
    expect(key.required).toBe(true);
    await typeInto(key, "fake-fixture-key");
    await act(async () =>
      vi.waitFor(() => expect(models.probeOpenAiCompatible).toHaveBeenCalled()),
    );
    expect(models.probeOpenAiCompatible).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: "https://ollama.com/v1", apiKey: "fake-fixture-key" }),
    );
    await click(buttons(view.container, "Save")[0]);
    expect(models.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "openai-compatible",
        baseUrl: "https://ollama.com/v1",
        apiKey: "fake-fixture-key",
        modelId: "fixture-model",
        makeDefault: true,
      }),
    );
  } finally {
    await view.unmount();
  }
});

it("offers a saved Ollama connection's models without the Ollama preset", async () => {
  models.list.mockResolvedValue([compatibleEntry]);
  models.credentials.mockResolvedValue([
    {
      id: "fixture",
      label: "OpenAI-compatible",
      provider: "openai-compatible",
      modelId: "fixture-model",
      baseUrl: "https://ollama.com/",
      endpointName: "Ollama Cloud",
      hasKey: true,
    },
  ]);
  const view = await renderSettings(false);
  try {
    await openPicker("Change Main model");
    expect(pickerOptions()).toEqual(["fixture-model"]);
  } finally {
    await view.unmount();
  }
});

it("keeps the Ollama preset to connect beside a saved local connection", async () => {
  models.list.mockResolvedValue([compatibleEntry]);
  models.credentials.mockResolvedValue([
    {
      id: "fixture",
      label: "OpenAI-compatible",
      provider: "openai-compatible",
      modelId: "fixture-model",
      baseUrl: "http://127.0.0.1:8000/v1",
      hasKey: false,
    },
  ]);
  const view = await renderSettings(false);
  try {
    await openPicker("Change Main model");
    expect(pickerOptions()).toEqual(["fixture-model", "Ollama Cloud"]);
    await choose("Ollama Cloud");
    expect(
      view.container.querySelector('input[aria-label="OpenAI-compatible server URL"]'),
    ).toBeNull();
  } finally {
    await view.unmount();
  }
});

it("keeps the optional API key collapsible for generic compatible servers", async () => {
  models.list.mockResolvedValue([compatibleEntry]);
  models.credentials.mockResolvedValue([]);
  const view = await renderSettings(false);
  try {
    await pick("Change Main model", "OpenAI-compatible");
    const row = buttons(view.container, "API key")[0]!;
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(row.querySelector("svg")).not.toBeNull();
    await act(async () => row.click());
    expect(row.getAttribute("aria-expanded")).toBe("true");
  } finally {
    await view.unmount();
  }
});

it("requires a key for a hosted URL pasted into a custom connection", async () => {
  models.list.mockResolvedValue([compatibleEntry]);
  models.credentials.mockResolvedValue([]);
  const view = await renderSettings(false);
  try {
    await pick("Change Main model", "OpenAI-compatible");
    await typeInto(baseUrlField(view.container), "https://ollama.com");
    const model = view.container.querySelector<HTMLInputElement>('input[aria-label="Model id"]')!;
    await typeInto(model, "fixture-model");
    expect(baseUrlField(view.container).value).toBe("https://ollama.com");
    const key = view.container.querySelector<HTMLInputElement>('input[aria-label="API key"]')!;
    expect(key.required).toBe(true);
    expect(buttons(view.container, "Save")[0]?.disabled).toBe(true);
    await typeInto(key, "fake-fixture-key");
    expect(buttons(view.container, "Save")[0]?.disabled).toBe(false);
  } finally {
    await view.unmount();
  }
});

it("keeps Save enabled with a saved Ollama key and keeps the endpoint fixed", async () => {
  vi.mocked(rpc.me).mockResolvedValue(account("openai-compatible", "fixture-model"));
  models.list.mockResolvedValue([compatibleEntry]);
  models.credentials.mockResolvedValue([
    {
      id: "fixture",
      label: "OpenAI-compatible",
      provider: "openai-compatible",
      modelId: "fixture-model",
      baseUrl: "https://ollama.com/v1",
      endpointName: "Ollama Cloud",
      hasKey: true,
    },
  ]);
  const view = await renderSettings(false);
  try {
    await manage();
    expect(titles(view.container)).toContain("Ollama Cloud");
    expect(
      view.container.querySelector('input[aria-label="OpenAI-compatible server URL"]'),
    ).toBeNull();
    expect(buttons(view.container, "Save")[0]?.disabled).toBe(false);
  } finally {
    await view.unmount();
  }
});

it.each([
  [undefined, false],
  ["oauth", false],
  ["oauth", true],
] as const)(
  "offers sign-in only until a subscription is signed in, or after it expires (%s, %s)",
  async (authKind, reconnectRequired) => {
    vi.mocked(rpc.me).mockResolvedValue(account("openai-codex", "fixture-model"));
    models.list.mockResolvedValue([
      {
        provider: "openai-codex",
        providerName: "ChatGPT",
        id: "fixture-model",
        label: "Fixture model",
        billing: "Subscription",
        auth: "oauth",
        signIn: "device-code",
        oauthLabel: "Sign in with ChatGPT",
      },
    ]);
    models.credentials.mockResolvedValue(
      authKind
        ? [
            {
              id: "fixture",
              label: "ChatGPT",
              provider: "openai-codex",
              modelId: "fixture-model",
              authKind,
              reconnectRequired,
            },
          ]
        : [],
    );
    const view = await renderSettings();
    try {
      if (authKind) await manage();
      else await pick("Change Main model", "ChatGPT");
      const signIn = [...view.container.querySelectorAll("button")].filter((entry) =>
        ["Sign in with ChatGPT", "Sign in again"].includes(entry.textContent ?? ""),
      );
      expect(signIn.length > 0).toBe(!authKind || reconnectRequired);
      expect(view.container.textContent).not.toContain("Test connection");
    } finally {
      await view.unmount();
    }
  },
);

it("folds the key form behind Or paste an API key once a subscription is signed in", async () => {
  vi.mocked(rpc.me).mockResolvedValue(account("anthropic", "claude-fixture"));
  models.list.mockResolvedValue([
    {
      provider: "anthropic",
      providerName: "Anthropic",
      id: "claude-fixture",
      label: "Claude fixture",
      billing: "",
      signIn: "auth-url",
    },
  ]);
  models.credentials.mockResolvedValue([
    {
      id: "fixture",
      label: "Anthropic",
      provider: "anthropic",
      modelId: "claude-fixture",
      hasKey: false,
      authKind: "oauth",
    },
  ]);
  const view = await renderSettings();
  try {
    await manage();
    expect(view.container.querySelector("#model-api-key")).toBeNull();
    await click(buttons(view.container, "Or paste an API key")[0]);
    expect(keyField(view.container)).toBeTruthy();
    expect(buttons(view.container, "Connect API key")).toHaveLength(1);
    expect(view.container.textContent).not.toContain("Replace API key");
  } finally {
    await view.unmount();
  }
});

function providerSections() {
  const subs = document.querySelector('[data-testid="provider-section-subscriptions"]');
  const apis = document.querySelector('[data-testid="provider-section-apis"]');
  const found = [subs, apis].filter((entry): entry is HTMLElement => entry !== null);
  if (found.length === 0) throw new Error("Missing Providers sections");
  return found;
}

function apisSection() {
  const found = document.querySelector('[data-testid="provider-section-apis"]');
  if (!found) throw new Error("Missing APIs section");
  return found as HTMLElement;
}

/** The connection names across Subscription & API provider lists, in order. */
function providerNames() {
  return providerSections().flatMap((sec) =>
    [...sec.querySelectorAll('[data-testid="provider-row-name"]')].map(
      (entry) => entry.textContent,
    ),
  );
}

/** Opens a connection's page from the Providers lists. */
async function openProvider(name: string) {
  const target = providerSections()
    .flatMap((sec) => [...sec.querySelectorAll('[data-testid="provider-row-name"]')])
    .find((entry) => entry.textContent === name)
    ?.closest("button");
  await click(target);
}

const workCredential = {
  ...deepseekCredential,
  id: "cred-deepseek-work",
  label: "Work",
  isDefault: false,
};

it("lists every connection under Providers and adds another for a connected provider", async () => {
  models.credentials.mockResolvedValue([deepseekCredential, workCredential]);
  const view = await renderAccountHub();
  try {
    expect(providerNames()).toEqual(["DeepSeek", "DeepSeek (Work)"]);
    await click(view.container.querySelector('[data-testid="add-provider-button"]'));
    await click(document.querySelector('[data-testid="add-provider-tab-api"]'));
    const deepseekOption = document.querySelector('[data-testid="add-provider-option-deepseek"]');
    expect(deepseekOption?.textContent).toContain("DeepSeek");
    await click(deepseekOption);
    expect(document.querySelector('[data-testid="add-provider-modal"]')?.textContent).toContain(
      "Connect DeepSeek",
    );
    expect(keyField(document.body).placeholder).toBe("sk-…");
    await typeInto(keyField(document.body), "sk-fixture-personal");
    await click(buttons(document.body, "Connect API key")[0]);
    expect(models.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "deepseek",
        apiKey: "sk-fixture-personal",
        credentialId: null,
        makeDefault: false,
      }),
    );
    expect(models.setRole).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="add-provider-modal"]')).toBeNull();
  } finally {
    await view.unmount();
  }
});

it("opens a connection's page with its models, then a model's page, and goes back to each", async () => {
  models.list.mockResolvedValue([
    deepseekEntry,
    { ...deepseekEntry, id: "deepseek-reasoner", label: "DeepSeek Reasoner" },
  ]);
  models.credentials.mockResolvedValue([
    { ...deepseekCredential, modelSettings: { "deepseek-reasoner": { maxTokens: 2048 } } },
  ]);
  const view = await renderAccountHub();
  try {
    expect(apisSection().textContent).not.toContain("models");
    await openProvider("DeepSeek");
    expect(titles(view.container)).toEqual(["DeepSeek"]);
    const rows = [
      ...view.container.querySelectorAll('[data-testid="model-provider-models"] button'),
    ].map((entry) => entry.textContent);
    // A catalog model is listed only once it has settings of its own, so they can be reset.
    expect(rows).toEqual(["DeepSeek Reasoner"]);
    await click(buttons(view.container, "DeepSeek Reasoner")[0]);
    expect(titles(view.container)).toEqual(["DeepSeek Reasoner"]);
    expect(labeled(view.container, "Maximum output tokens")?.value).toBe("2048");
    await click(view.container.querySelector('button[aria-label="Back"]'));
    expect(titles(view.container)).toEqual(["DeepSeek"]);
    await click(view.container.querySelector('button[aria-label="Back"]'));
    expect(providerNames()).toEqual(["DeepSeek"]);
  } finally {
    await view.unmount();
  }
});

it("saves a connection opened from Providers without making it the main model", async () => {
  vi.mocked(rpc.me).mockResolvedValue(account("deepseek", "deepseek-chat"));
  models.probeOpenAiCompatible.mockResolvedValue({ models: ["model-a", "model-b"] });
  models.list.mockResolvedValue([deepseekEntry, compatibleEntry]);
  models.credentials.mockResolvedValue([
    deepseekCredential,
    { ...compatibleCredential, isDefault: false },
  ]);
  const view = await renderAccountHub();
  try {
    const row = [...apisSection().querySelectorAll('[data-testid="provider-row-name"]')]
      .map((entry) => entry.textContent)
      .find((name) => name?.includes("Local"));
    await openProvider(row ?? "");
    await act(async () =>
      vi.waitFor(() => expect(models.probeOpenAiCompatible).toHaveBeenCalled()),
    );
    await act(async () => {
      modelCheckbox(view.container, "model-b").click();
    });
    await click(buttons(view.container, "Save")[0]);
    expect(models.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "openai-compatible",
        credentialId: "cred-compatible",
        enabledModelIds: ["model-b"],
        makeDefault: false,
      }),
    );
  } finally {
    await view.unmount();
  }
});

it("replaces one connection's key and disconnects only that connection", async () => {
  models.credentials.mockResolvedValue([deepseekCredential, workCredential]);
  const view = await renderAccountHub();
  try {
    await openProvider("DeepSeek (Work)");
    expect(titles(view.container)).toEqual(["DeepSeek (Work)"]);
    await typeInto(keyField(view.container), "sk-fixture-rotated");
    await click(buttons(view.container, "Replace API key")[0]);
    expect(models.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "deepseek",
        apiKey: "sk-fixture-rotated",
        credentialId: "cred-deepseek-work",
      }),
    );

    await confirmDisconnect(view.container);
    expect(models.disconnect).toHaveBeenCalledWith({
      provider: "deepseek",
      credentialId: "cred-deepseek-work",
    });
  } finally {
    await view.unmount();
  }
});

it("keeps another connection's form when an earlier save finishes", async () => {
  models.list.mockResolvedValue([deepseekEntry, openrouterEntry]);
  models.credentials.mockResolvedValue([deepseekCredential]);
  const finishSave = deferred<unknown>();
  models.connect.mockImplementationOnce(() => finishSave.promise);
  const view = await renderSettings();
  try {
    await openPicker("Add fallback");
    await choose("OpenRouter");
    await typeInto(keyField(view.container), "sk-fixture-router");
    await click(buttons(view.container, "Connect API key")[0]);
    // Fields wait for the save, so it cannot overwrite edits made meanwhile.
    expect(keyField(view.container).closest("fieldset")?.disabled).toBe(true);
    // The main model's connection opens while the first key still saves.
    await manage();
    expect(titles(view.container)).toEqual(["DeepSeek"]);
    await act(async () => {
      finishSave.resolve({ ...deepseekCredential, id: "cred-openrouter", provider: "openrouter" });
    });
    expect(titles(view.container)).toEqual(["DeepSeek"]);
    // The finished save's slot picker does not take over.
    expect(pickerOptions()).toEqual([]);
  } finally {
    await view.unmount();
  }
});

it("renames a connection", async () => {
  models.rename.mockResolvedValue({ ok: true });
  models.credentials.mockResolvedValue([deepseekCredential, workCredential]);
  const view = await renderAccountHub();
  try {
    await openProvider("DeepSeek (Work)");
    const input = await renameField(view.container);
    expect(input.value).toBe("Work");
    await typeInto(input, "Client work");
    await act(async () => {
      input.form?.requestSubmit();
    });
    expect(models.rename).toHaveBeenCalledWith({
      credentialId: "cred-deepseek-work",
      label: "Client work",
    });
  } finally {
    await view.unmount();
  }
});

it("renames once, holds Save meanwhile, then reads the connections again", async () => {
  const renaming = deferred<{ ok: true }>();
  models.rename.mockReturnValue(renaming.promise);
  models.credentials.mockResolvedValue([deepseekCredential, workCredential]);
  const view = await renderAccountHub();
  try {
    await openProvider("DeepSeek (Work)");
    const input = await renameField(view.container);
    await typeInto(input, "Client work");
    const save = () => input.form?.querySelector<HTMLButtonElement>('button[type="submit"]');
    await act(async () => {
      input.form?.requestSubmit();
      input.form?.requestSubmit();
    });
    expect(models.rename).toHaveBeenCalledTimes(1);
    expect(save()?.disabled).toBe(true);
    expect(save()?.textContent).toBe("Saving…");

    const reads = models.credentials.mock.calls.length;
    models.credentials.mockResolvedValue([
      deepseekCredential,
      { ...workCredential, label: "Client work" },
    ]);
    await act(async () => renaming.resolve({ ok: true }));
    // A saved name closes its field.
    await vi.waitFor(() => expect(input.isConnected).toBe(false));
    expect(models.credentials.mock.calls.length).toBeGreaterThan(reads);
  } finally {
    await view.unmount();
  }
});

it("says why a rename failed and offers Save again", async () => {
  models.rename.mockRejectedValue({ code: "INTERNAL_SERVER_ERROR" });
  models.credentials.mockResolvedValue([deepseekCredential, workCredential]);
  const view = await renderAccountHub();
  try {
    await openProvider("DeepSeek (Work)");
    const input = await renameField(view.container);
    await typeInto(input, "Client work");
    await act(async () => {
      input.form?.requestSubmit();
    });
    await vi.waitFor(() =>
      expect(input.form?.textContent).toContain("Could not rename connection"),
    );
    const save = input.form?.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(save?.disabled).toBe(false);
    expect(save?.textContent).toBe("Save");
  } finally {
    await view.unmount();
  }
});

it("shows what a disconnect left, not a read sent before it", async () => {
  models.credentials.mockResolvedValue([deepseekCredential, workCredential]);
  const queryClient = testQueryClient();
  const first = await renderAccountHub(true, queryClient);
  await first.unmount();

  // The revisit's background read still lists Work when the disconnect lands.
  let releaseStale: () => void = () => undefined;
  models.credentials
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseStale = () => resolve([deepseekCredential, workCredential]);
        }),
    )
    .mockResolvedValue([deepseekCredential]);
  const view = await renderAccountHub(true, queryClient);
  try {
    expect(providerNames()).toContain("DeepSeek (Work)");
    await openProvider("DeepSeek (Work)");
    await confirmDisconnect(view.container);
    await act(async () => releaseStale());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(providerNames()).not.toContain("DeepSeek (Work)");
  } finally {
    await view.unmount();
  }
});

it.each([false, true])(
  "names mixed-auth connections independently (API first: %s)",
  async (apiFirst) => {
    models.list.mockResolvedValue([
      { ...deepseekEntry, auth: "both", subscriptionName: "Example subscription" },
    ]);
    const signedIn = { ...deepseekCredential, authKind: "oauth" };
    const apiKey = { ...deepseekCredential, id: "api-key", authKind: "api_key", isDefault: false };
    models.credentials.mockResolvedValue(apiFirst ? [apiKey, signedIn] : [signedIn, apiKey]);
    i18n.load("de", { "Example subscription": "Example Abonnement" });
    i18n.activate("de");
    const view = await renderAccountHub();
    try {
      expect(providerNames().sort()).toEqual(["DeepSeek", "Example Abonnement"]);
      for (const name of ["DeepSeek", "Example Abonnement"]) {
        await openProvider(name);
        expect(titles(view.container)).toEqual([name]);
        await click(view.container.querySelector('button[aria-label="Back"]'));
      }
    } finally {
      await view.unmount();
      i18n.activate("en");
    }
  },
);

it("updates subscription group names when the language changes with the same catalog", async () => {
  models.list.mockResolvedValue([
    { ...deepseekEntry, auth: "oauth", subscriptionName: "Example subscription" },
  ]);
  models.credentials.mockResolvedValue([{ ...deepseekCredential, authKind: "oauth" }]);
  i18n.load("en", { "Example subscription": "Example subscription" });
  i18n.load("de", { "Example subscription": "Example Abonnement" });
  const view = await renderAccountHub();
  try {
    expect(view.container.textContent).toContain("Example subscription");
    await act(async () => {
      i18n.activate("de");
    });
    await view.rerender();
    expect(view.container.textContent).toContain("Example Abonnement");
    expect(view.container.textContent).not.toContain("Example subscription");
  } finally {
    await view.unmount();
    i18n.activate("en");
  }
});

it("counts a sign-in as replaced when another connection opens over it", async () => {
  models.list.mockResolvedValue([
    deepseekEntry,
    {
      provider: "openai-codex",
      providerName: "ChatGPT",
      id: "fixture-model",
      label: "Fixture model",
      auth: "oauth",
      signIn: "device-code",
      oauthLabel: "Sign in with ChatGPT",
    },
  ]);
  models.credentials.mockResolvedValue([deepseekCredential]);
  models.beginOAuth.mockResolvedValue({
    mode: "device-code",
    loginId: "login-1",
    verificationUri: "https://auth.example.test/device",
    userCode: "ABCD-1234",
    expiresInSeconds: 300,
  });
  models.completeOAuth.mockResolvedValue({ status: "pending" });
  models.cancelOAuth.mockResolvedValue({ ok: true });
  const view = await renderSettings();
  try {
    await openPicker("Add fallback");
    await choose("ChatGPT");
    await click(buttons(view.container, "Sign in with ChatGPT")[0]);
    expect(models.beginOAuth).toHaveBeenCalledOnce();
    await manage();
    expect(models.cancelOAuth).toHaveBeenCalledWith({ loginId: "login-1", reason: "replaced" });
  } finally {
    await view.unmount();
  }
});

it("shows localized errorText guidance instead of raw error.message when saving a media model fails", async () => {
  models.credentials.mockResolvedValue([deepseekCredential]);
  loomApiMocks.mediaModels.mockResolvedValue({
    aspects: ["1:1"],
    resolutions: ["1K"],
    providers: [
      {
        id: "openai",
        label: "OpenAI",
        hint: "GPT Image",
        transport: "api",
        integrated: true,
        capabilities: ["image"],
        credentialsRequired: true,
      },
    ],
    image: [
      {
        id: "gpt-image-2",
        label: "GPT Image 2",
        provider: "openai",
        transport: "api",
        caps: ["t2i"],
      },
    ],
    video: [],
  });
  loomApiMocks.mediaConfig.mockResolvedValue({
    providers: {
      openai: { configured: true, source: "vault", maskedKey: "sk-***1" },
    },
    cliStatus: {
      codex: { available: false, message: "not installed" },
      grok: { available: false, message: "not installed" },
    },
  });
  loomApiMocks.mediaSaveConfig.mockRejectedValueOnce(new TypeError("Failed to fetch"));

  const view = await renderAccountHub();
  try {
    const imageTab = view.container.querySelector('[data-testid="provider-hub-tab-image"]');
    expect(imageTab).not.toBeNull();
    await click(imageTab);
    await act(flush);

    const mediaSection = view.container.querySelector('[data-testid="loom-media-config-section"]');
    expect(mediaSection).not.toBeNull();
    expect(view.container.querySelector('[data-testid="model-role-image"]')).toBeNull();
    const defaultTrigger = mediaSection!.querySelector<HTMLButtonElement>(
      '[data-testid="loom-media-default-trigger-image"]',
    );
    expect(defaultTrigger).not.toBeNull();
    await click(defaultTrigger);
    await act(flush);

    const gptImageOption = document.querySelector<HTMLElement>(
      '[data-testid="loom-media-option-gpt-image-2"]',
    );
    expect(gptImageOption).not.toBeNull();
    await click(gptImageOption);
    await act(flush);

    const alert = mediaSection!.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("服务连接暂时中断");
    expect(alert?.textContent).not.toContain("Failed to fetch");
  } finally {
    await view.unmount();
  }
});

it("splits account providers into subscriptions, APIs, and unified local CLI tiers without main model", async () => {
  const virtualClaudeCred = {
    id: "cli:claude-code",
    provider: "claude-code",
    label: "Claude Code CLI",
    hasKey: false,
    isDefault: false,
    modelId: "claude-sonnet-4-6",
    enabledModelIds: ["claude-sonnet-4-6"],
  };
  const oauthCredential = {
    id: "cred-codex-oauth",
    provider: "openai-codex",
    label: "",
    authKind: "oauth",
    hasKey: true,
    isDefault: false,
    modelId: "gpt-5",
  };
  models.list.mockResolvedValue([
    deepseekEntry,
    {
      provider: "openai-codex",
      providerName: "ChatGPT",
      subscriptionName: "ChatGPT Plus / Pro",
      id: "gpt-5",
      label: "GPT-5",
      auth: "oauth",
      signIn: "device-code",
    },
  ]);
  models.credentials.mockResolvedValue([
    oauthCredential,
    { ...deepseekCredential, authKind: "api_key" },
    virtualClaudeCred,
  ]);
  models.media.mockResolvedValue({
    image: {
      options: [
        {
          provider: "deepseek",
          connectionLabel: "DeepSeek",
          credentialId: deepseekCredential.id,
          modelId: "image-1",
          label: "Image One",
        },
      ],
      selected: null,
    },
    video: { options: [], selected: null },
  });
  const claudeCliStatus = {
    id: "claude-code" as const,
    name: "Claude Code CLI",
    binary: "claude",
    category: "chat" as const,
    description: "Anthropic CLI",
    installed: true,
    enabled: true,
    runtimeSupported: true,
    adapterProviderId: "claude-code",
    models: [{ id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", images: true }],
    version: "1.0.10",
    loggedIn: true,
    authSummary: "已登录 Claude 订阅账号",
    installCommand: "npm install -g @anthropic-ai/claude-code",
    loginCommand: "claude auth login",
    docsUrl: "https://docs.anthropic.com",
    managedInstallSupported: true,
    envVars: [],
    advanced: {},
  };
  loomApiMocks.cliList.mockResolvedValue({
    managementEnabled: true,
    activeJobs: [],
    providers: [
      {
        id: "devin",
        name: "Devin CLI",
        binary: "devin",
        category: "chat",
        description: "Cognition CLI",
        installed: false,
        enabled: false,
        runtimeSupported: true,
        adapterProviderId: "devin-cli",
        models: [{ id: "default", label: "Devin CLI 默认模型" }],
        loggedIn: false,
        authSummary: "未检测到命令",
        installCommand: "curl devin",
        loginCommand: "devin auth login",
        docsUrl: "https://docs.devin.ai",
        managedInstallSupported: false,
        envVars: [],
        advanced: {},
      },
      {
        id: "codex",
        name: "Codex CLI",
        binary: "codex",
        category: "both",
        description: "OpenAI CLI",
        installed: true,
        enabled: true,
        runtimeSupported: false,
        models: [],
        version: "0.98.0",
        loggedIn: false,
        authSummary: "尚未登录 OpenAI",
        installCommand: "npm install -g @openai/codex",
        loginCommand: "codex login",
        docsUrl: "https://platform.openai.com",
        managedInstallSupported: true,
        envVars: [],
        advanced: {},
      },
      claudeCliStatus,
    ],
  });
  loomApiMocks.cliSaveConfig.mockResolvedValue({
    ...claudeCliStatus,
    enabled: false,
  });
  loomApiMocks.mediaModels.mockResolvedValue({
    providers: [
      {
        id: "codex",
        label: "Codex CLI",
        hint: "本机免 Key",
        transport: "cli",
        capabilities: ["image"],
        caps: ["t2i"],
      },
      {
        id: "runway",
        label: "Runway",
        hint: "视频生成",
        transport: "api",
        capabilities: ["video"],
        caps: ["t2v"],
      },
      {
        id: "elevenlabs",
        label: "ElevenLabs",
        hint: "音乐与音效",
        transport: "api",
        capabilities: ["music"],
        caps: ["t2m"],
      },
    ],
    image: [
      {
        id: "codex-gpt-image-2",
        label: "GPT Image 2",
        provider: "codex",
        transport: "cli",
        caps: ["t2i"],
      },
    ],
    video: [
      {
        id: "runway/gen4-turbo",
        label: "Runway Gen-4 Turbo",
        provider: "runway",
        transport: "api",
        caps: ["t2v"],
      },
    ],
    music: [
      {
        id: "elevenlabs/music-v1",
        label: "Eleven Music",
        provider: "elevenlabs",
        transport: "api",
        caps: ["t2m"],
      },
    ],
  });
  loomApiMocks.mediaConfig.mockResolvedValue({
    providers: {
      codex: { configured: true, source: "cli", cliVersion: "0.98.0" },
      runway: { configured: false, source: "none" },
      elevenlabs: { configured: true, source: "vault", maskedKey: "el-***1" },
    },
    cliStatus: {
      codex: { available: true, version: "0.98.0", message: "ready" },
      grok: { available: false, message: "not ready" },
    },
  });

  const view = await renderAccountHub();
  try {
    await act(flush);

    expect(view.container.querySelector('[data-testid="model-role-main"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="add-provider-button"]')).not.toBeNull();

    const chatTab = view.container.querySelector('[data-testid="provider-hub-tab-chat"]');
    const imageTab = view.container.querySelector('[data-testid="provider-hub-tab-image"]');
    const videoTab = view.container.querySelector('[data-testid="provider-hub-tab-video"]');
    const musicTab = view.container.querySelector('[data-testid="provider-hub-tab-music"]');
    expect(chatTab?.getAttribute("aria-selected")).toBe("true");
    expect(imageTab?.getAttribute("aria-selected")).toBe("false");
    expect(videoTab?.getAttribute("aria-selected")).toBe("false");
    expect(musicTab?.getAttribute("aria-selected")).toBe("false");
    expect(imageTab?.textContent).toContain("1");
    expect(musicTab?.textContent).toContain("1");

    const subsBox = view.container.querySelector('[data-testid="provider-section-subscriptions"]');
    const apisBox = view.container.querySelector('[data-testid="provider-section-apis"]');
    expect(subsBox).not.toBeNull();
    expect(apisBox).not.toBeNull();

    expect(
      subsBox?.querySelector(`[data-testid="model-provider-${oauthCredential.id}"]`),
    ).not.toBeNull();
    expect(subsBox?.textContent).toContain("Subscription");
    expect(
      subsBox?.querySelector(`[data-testid="model-provider-${deepseekCredential.id}"]`),
    ).toBeNull();

    expect(
      apisBox?.querySelector(`[data-testid="model-provider-${deepseekCredential.id}"]`),
    ).not.toBeNull();
    expect(apisBox?.textContent).toContain("API");
    expect(
      apisBox?.querySelector(`[data-testid="model-provider-${oauthCredential.id}"]`),
    ).toBeNull();
    expect(apisBox?.querySelector('[data-testid="model-provider-cli:claude-code"]')).toBeNull();

    // All local CLIs live together in one unified section, sorted by tier with uninstalled collapsed.
    const cliSection = view.container.querySelector('[data-testid="loom-cli-providers-section"]');
    expect(cliSection).not.toBeNull();
    const visibleCliIds = [
      ...(cliSection?.querySelectorAll<HTMLElement>('[data-testid^="loom-cli-provider-"]') ?? []),
    ].map((el) => el.getAttribute("data-testid"));
    expect(visibleCliIds).toEqual(["loom-cli-provider-claude-code", "loom-cli-provider-codex"]);
    expect(cliSection?.querySelector('[data-testid="loom-cli-provider-devin"]')).toBeNull();

    const uninstalledToggle = cliSection?.querySelector('[data-testid="cli-uninstalled-toggle"]');
    expect(uninstalledToggle).not.toBeNull();
    await click(uninstalledToggle);
    expect(cliSection?.querySelector('[data-testid="loom-cli-provider-devin"]')).not.toBeNull();

    const claudeRow = cliSection?.querySelector('[data-testid="loom-cli-provider-claude-code"]');
    const claudeToggle = claudeRow?.querySelector('[data-testid="cli-toggle-claude-code"]');
    expect(claudeToggle).not.toBeNull();
    await click(claudeToggle);
    await act(flush);

    expect(loomApiMocks.cliSaveConfig).toHaveBeenCalledWith("claude-code", { enabled: false });
    expect(
      cliSection
        ?.querySelector('[data-testid="cli-toggle-claude-code"]')
        ?.getAttribute("aria-checked"),
    ).toBe("false");

    const deepseekRow = apisBox?.querySelector(
      `[data-testid="model-provider-${deepseekCredential.id}"]`,
    );
    const credentialToggle = deepseekRow?.querySelector(
      `[data-testid="credential-toggle-${deepseekCredential.id}"]`,
    );
    expect(credentialToggle).not.toBeNull();
    expect(credentialToggle?.getAttribute("aria-checked")).toBe("true");
    models.credentials.mockResolvedValue([
      oauthCredential,
      { ...deepseekCredential, authKind: "api_key", disabled: true },
    ]);
    await click(credentialToggle);
    await act(flush);
    expect(loomApiMocks.cliSetCredentialEnabled).toHaveBeenCalledWith(deepseekCredential.id, false);
    expect(
      view.container
        .querySelector(`[data-testid="credential-toggle-${deepseekCredential.id}"]`)
        ?.getAttribute("aria-checked"),
    ).toBe("false");

    await click(imageTab);
    await act(flush);

    expect(imageTab?.getAttribute("aria-selected")).toBe("true");
    expect(view.container.querySelector('[data-testid="provider-section-apis"]')).toBeNull();
    expect(
      view.container
        .querySelector('[data-testid="loom-media-config-section"]')
        ?.getAttribute("data-modality"),
    ).toBe("image");
    expect(
      view.container.querySelector('[data-testid="loom-media-provider-codex"]'),
    ).not.toBeNull();
    expect(view.container.querySelector('[data-testid="loom-media-provider-runway"]')).toBeNull();

    await click(videoTab);
    await act(flush);
    expect(videoTab?.getAttribute("aria-selected")).toBe("true");
    expect(
      view.container
        .querySelector('[data-testid="loom-media-config-section"]')
        ?.getAttribute("data-modality"),
    ).toBe("video");
    expect(
      view.container.querySelector('[data-testid="loom-media-provider-runway"]'),
    ).not.toBeNull();
    expect(view.container.querySelector('[data-testid="loom-media-provider-codex"]')).toBeNull();

    await click(musicTab);
    await act(flush);
    expect(musicTab?.getAttribute("aria-selected")).toBe("true");
    expect(
      view.container
        .querySelector('[data-testid="loom-media-config-section"]')
        ?.getAttribute("data-modality"),
    ).toBe("music");
    expect(
      view.container.querySelector('[data-testid="loom-media-provider-elevenlabs"]'),
    ).not.toBeNull();
    expect(view.container.querySelector('[data-testid="loom-media-provider-runway"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="model-role-image"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="model-role-video"]')).toBeNull();
  } finally {
    await view.unmount();
  }
});

it("opens Add Provider modal with subscription & API tabs, inline 自定义 API button, and preset deduplication", async () => {
  models.credentials.mockResolvedValue([{ ...deepseekCredential, authKind: "api_key" }]);
  models.list.mockResolvedValue([
    deepseekEntry,
    {
      provider: "openai-codex",
      providerName: "ChatGPT",
      subscriptionName: "ChatGPT Plus / Pro",
      id: "gpt-5",
      label: "GPT-5",
      auth: "oauth",
      signIn: "device-code",
    },
    {
      provider: "claude-code",
      providerName: "Claude Code CLI",
      id: "claude-sonnet-4-6",
      label: "Claude Sonnet 4.6",
      billing: "本机 CLI",
    },
    {
      ...compatibleEntry,
      endpointPresets: [
        {
          id: "deepseek-compat",
          category: "cloud",
          name: "DeepSeek API (兼容)",
          baseUrl: "https://api.deepseek.com/v1",
        },
        {
          id: "volcengine-ark",
          category: "cloud",
          name: "火山方舟 Ark",
          baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
        },
      ],
    },
  ]);

  const view = await renderAccountHub();
  try {
    await click(view.container.querySelector('[data-testid="add-provider-button"]'));
    expect(document.querySelector('[data-testid="add-provider-modal"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="add-provider-tabs"]')).not.toBeNull();

    // Tab 1 defaults to Official Subscriptions and never lists CLI-only runtimes.
    const subsList = document.querySelector('[data-testid="add-provider-subscription-list"]');
    expect(subsList?.textContent).toContain("ChatGPT Subscription");
    expect(subsList?.textContent).not.toContain("Claude Code CLI");

    await click(document.querySelector('[data-testid="add-provider-tab-api"]'));
    const apiList = document.querySelector('[data-testid="add-provider-api-list"]');
    expect(apiList).not.toBeNull();
    expect(document.querySelector('[data-testid="add-provider-api-filters"]')).not.toBeNull();

    const apiOptions = [
      ...(apiList?.querySelectorAll<HTMLElement>('[data-testid^="add-provider-option-"]') ?? []),
    ].map((entry) => entry.textContent ?? "");

    expect(apiOptions[0]).toContain("Custom API");
    expect(apiOptions.some((text) => text.includes("火山方舟 Ark"))).toBe(true);
    expect(apiOptions.some((text) => text.includes("DeepSeek API (兼容)"))).toBe(false);
    expect(apiOptions.some((text) => text.includes("Claude Code CLI"))).toBe(false);

    await click(document.querySelector('[data-testid="add-provider-option-custom-api"]'));
    expect(document.querySelector('[data-testid="add-provider-back"]')).not.toBeNull();
    const modalText =
      document.querySelector('[data-testid="add-provider-modal"]')?.textContent ?? "";
    expect(modalText).toContain("OpenAI / Anthropic Compatible");
    expect(modalText).not.toContain("Custom API");
    expect(modalText).not.toContain("OpenAI-compatible");
    expect(document.querySelector('[aria-label="Protocol"]')).not.toBeNull();
    expect(
      document.querySelector('input[aria-label="OpenAI-compatible server URL"]'),
    ).not.toBeNull();
  } finally {
    await view.unmount();
  }
});

it("hides modal switcher tabs when opened from section buttons and auto-scans on 本地服务 tab", async () => {
  models.credentials.mockResolvedValue([]);
  models.list.mockResolvedValue([deepseekEntry, compatibleEntry]);
  loomApiMocks.probeLocal.mockResolvedValueOnce({
    servers: [
      {
        id: "ollama",
        name: "Ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
        reachable: false,
        models: [],
      },
    ],
  });

  const view = await renderAccountHub();
  try {
    await click(buttons(view.container, "Add subscription")[0]);
    expect(document.querySelector('[data-testid="add-provider-modal"]')?.textContent).toContain(
      "Add official subscription",
    );
    expect(document.querySelector('[data-testid="add-provider-tabs"]')).toBeNull();
    await click(document.querySelector('button[aria-label="Close add provider dialog"]'));

    await click(buttons(view.container, "Add API")[0]);
    expect(document.querySelector('[data-testid="add-provider-modal"]')?.textContent).toContain(
      "Add API & Plans",
    );
    expect(document.querySelector('[data-testid="add-provider-tabs"]')).toBeNull();

    await click(document.querySelector('[data-testid="add-provider-filter-local"]'));
    await act(flush);
    expect(loomApiMocks.probeLocal).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="local-model-empty"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="local-model-server-ollama"]')).toBeNull();

    loomApiMocks.probeLocal.mockResolvedValueOnce({
      servers: [
        {
          id: "lmstudio",
          name: "LM Studio",
          baseUrl: "http://127.0.0.1:1234/v1",
          reachable: true,
          models: ["qwen2.5-coder"],
        },
      ],
    });
    await click(document.querySelector('[data-testid="local-model-probe-button"]'));
    await act(flush);
    expect(document.querySelector('[data-testid="local-model-empty"]')).toBeNull();
    expect(
      document.querySelector('[data-testid="local-model-server-lmstudio"]')?.textContent,
    ).toContain("LM Studio");
  } finally {
    await view.unmount();
  }
});

it("localizes compatible endpoint preset name, badge, and description in English mode", async () => {
  models.credentials.mockResolvedValue([]);
  models.list.mockResolvedValue([
    {
      ...compatibleEntry,
      endpointPresets: [
        {
          id: "volcengine-ark",
          category: "cloud",
          name: "火山方舟 Ark",
          nameEn: "Volcengine Ark",
          badge: "本地",
          badgeEn: "Local",
          description: "火山引擎豆包与多模型推理平台",
          descriptionEn: "Volcengine Doubao & multi-model inference platform",
          baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
        },
      ],
    },
  ]);

  const view = await renderAccountHub();
  try {
    await click(view.container.querySelector('[data-testid="add-provider-button"]'));
    await click(document.querySelector('[data-testid="add-provider-tab-api"]'));
    const apiList = document.querySelector('[data-testid="add-provider-api-list"]');
    expect(apiList?.textContent).toContain("Volcengine Ark");
    expect(apiList?.textContent).toContain("Local");
    expect(apiList?.textContent).not.toContain("火山方舟 Ark");

    const presetBtn = apiList?.querySelector<HTMLElement>(
      '[data-testid="add-provider-option-openai-compatible:preset"]',
    );
    await click(presetBtn);
    const infoText =
      document.querySelector('[data-testid="compatible-preset-info"]')?.textContent ?? "";
    expect(infoText).toContain("Volcengine Doubao & multi-model inference platform");
    expect(infoText).not.toContain("火山引擎豆包");
  } finally {
    await view.unmount();
  }
});

it("triggers models.refreshCatalog from the hub and provider page and saves hide-list disabledModelIds", async () => {
  models.refreshCatalog.mockResolvedValue({ ok: true, modelCount: 2 });
  models.connect.mockResolvedValue({
    ...deepseekCredential,
    disabledModelIds: ["deepseek-reasoner"],
  });
  models.credentials.mockResolvedValue([{ ...deepseekCredential, authKind: "api_key" }]);
  models.list.mockResolvedValue([
    deepseekEntry,
    { ...deepseekEntry, id: "deepseek-reasoner", label: "DeepSeek Reasoner" },
  ]);

  const view = await renderAccountHub();
  try {
    const hubRefreshBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-testid="refresh-model-catalog-button"]',
    );
    expect(hubRefreshBtn).not.toBeNull();
    await click(hubRefreshBtn);
    expect(models.refreshCatalog).toHaveBeenCalledWith({});

    const deepseekRow = [...view.container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("DeepSeek"),
    );
    expect(deepseekRow).toBeDefined();
    await click(deepseekRow);

    const providerRefreshBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-testid="provider-refresh-models-button"]',
    );
    expect(providerRefreshBtn).not.toBeNull();
    await click(providerRefreshBtn);
    expect(models.refreshCatalog).toHaveBeenCalledWith({ provider: "deepseek" });

    const reasonerSwitch = view.container.querySelector<HTMLElement>(
      '[role="switch"][aria-label="DeepSeek Reasoner"]',
    );
    expect(reasonerSwitch).not.toBeNull();
    await click(reasonerSwitch);
    expect(models.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "deepseek",
        credentialId: deepseekCredential.id,
        makeDefault: false,
        disabledModelIds: ["deepseek-reasoner"],
      }),
    );
  } finally {
    await view.unmount();
  }
});
