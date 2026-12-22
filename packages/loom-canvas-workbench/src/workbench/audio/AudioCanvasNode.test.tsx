// @vitest-environment jsdom
import type { LoomMediaSpeechCapability } from "@designpod/canvas-contracts/ipc";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasUiHost } from "../../platform/ui-host";
import { CanvasUiHostProvider } from "../../platform/ui-host";
import type { CanvasBasicNode } from "../BasicCanvasNode";
import { CANVAS_NODE_MENU_GROUPS, canvasNodeCreationOptions } from "../canvas-node-catalog";
import { useInlineAttachmentEditor } from "../useInlineCanvasTokens";
import { AudioComposerPanel } from "./AudioComposerPanel";
import { AudioOutputPreview } from "./AudioOutputPreview";
import {
  buildAudioPromptFromNode,
  computeWaveformBars,
  formatClockTime,
  mergeAudioResults,
  selectVisibleMusicModels,
} from "./audio-node-helpers";

const SAMPLE_SPEECH: LoomMediaSpeechCapability = {
  ready: true,
  provider: "elevenlabs",
  providerLabel: "ElevenLabs",
  source: "dedicated_voice",
  defaultVoiceId: "rachel",
  voices: [
    { id: "rachel", label: "Rachel", description: "Warm" },
    { id: "adam", label: "Adam", description: "Deep" },
  ],
  availableProviders: [
    {
      id: "elevenlabs",
      label: "ElevenLabs",
      source: "dedicated_voice",
      defaultVoiceId: "rachel",
      voices: [
        { id: "rachel", label: "Rachel", description: "Warm" },
        { id: "adam", label: "Adam", description: "Deep" },
      ],
    },
    {
      id: "openai",
      label: "OpenAI",
      source: "llm_fallback",
      model: "gpt-4o-mini-tts",
      defaultVoiceId: "coral",
      voices: [{ id: "coral", label: "Coral", description: "Bright" }],
    },
  ],
};

function createTestUiHost(): CanvasUiHost {
  return {
    renderMenu: ({ trigger, items, open, ariaLabel, onSelectedValueChange }) => (
      <div data-testid={`menu-${ariaLabel}`} data-open={open ? "true" : "false"}>
        {trigger}
        {open ? (
          <div role="menu" aria-label={ariaLabel}>
            {items.map((entry) =>
              entry.kind === "separator" ? (
                <hr key={entry.id} />
              ) : (
                <button
                  key={entry.id}
                  type="button"
                  role="menuitem"
                  data-value={entry.value}
                  onClick={() => entry.value && onSelectedValueChange?.(entry.value)}
                >
                  {entry.content}
                </button>
              ),
            )}
          </div>
        ) : null}
      </div>
    ),
    renderPopover: ({ trigger, children, open, ariaLabel }) => (
      <div data-testid={`popover-${ariaLabel}`} data-open={open ? "true" : "false"}>
        {trigger}
        {open ? <div role="dialog">{children}</div> : null}
      </div>
    ),
    renderHoverCard: ({ trigger }) => trigger,
    renderDialog: ({ open, children }) => (open ? <div>{children}</div> : null),
    renderTabs: ({ items }) => <div>{items.map((item) => item.label)}</div>,
  };
}

function ComposerHarness({
  mode = "music",
  selectedModel = "auto",
  openToolbarMenu = "",
  modeReady = true,
  onModeChange = vi.fn(),
  onModelChange = vi.fn(),
}: {
  mode?: "music" | "speech";
  selectedModel?: string;
  openToolbarMenu?: "" | "model" | "voice";
  modeReady?: boolean;
  onModeChange?: (next: "music" | "speech") => void;
  onModelChange?: (next: string) => void;
}) {
  const item: CanvasBasicNode = {
    id: "audio-1",
    kind: "audio",
    title: "Audio",
    x: 0,
    y: 0,
    text: mode === "speech" ? "欢迎来到 DesignPod" : "温暖Lo-Fi吉他",
  };
  const uiHost = createTestUiHost();
  const audioInlineEditor = useInlineAttachmentEditor({
    ownerKey: item.id,
    externalText: item.text ?? "",
    items: [],
    onTextChange: vi.fn(),
    onRemoveItem: vi.fn(),
  });
  return (
    <CanvasUiHostProvider value={uiHost}>
      <AudioComposerPanel
        item={item}
        uiHost={uiHost}
        mode={mode}
        onModeChange={onModeChange}
        selectedModel={selectedModel}
        onModelChange={onModelChange}
        visibleMusicModels={
          modeReady
            ? [
                {
                  id: "lyria-3-clip-preview",
                  label: "Lyria 3 Clip (Google Gemini)",
                  provider: "nanobanana",
                  caps: ["t2m", "vocal", "instrumental"],
                },
              ]
            : []
        }
        speech={modeReady ? SAMPLE_SPEECH : undefined}
        selectedVoiceId="rachel"
        onVoiceChange={vi.fn()}
        modeReady={modeReady}
        busy={false}
        submitting={false}
        cancelling={false}
        activeTaskId={null}
        activeResult={undefined}
        statusText=""
        hasPromptSource={true}
        isZh={true}
        expanded={false}
        onToggleExpand={vi.fn()}
        openToolbarMenu={openToolbarMenu}
        setOpenToolbarMenu={vi.fn()}
        audioInlineEditor={audioInlineEditor}
        textByTokenId={new Map()}
        onGenerate={vi.fn()}
        onCancelActiveTask={vi.fn()}
      />
    </CanvasUiHostProvider>
  );
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("unified canvas audio generation card", () => {
  it("lists audio in the canvas add-node menu between video and clip", () => {
    const mediaGroup = CANVAS_NODE_MENU_GROUPS[1] ?? [];
    expect(mediaGroup).toEqual(["video", "audio", "clip"]);
    const options = canvasNodeCreationOptions("zh-CN");
    const audioOption = options.find((opt) => opt.kind === "audio");
    expect(audioOption?.label).toBe("音频");
    expect(audioOption?.icon).toBe("music");
  });

  it("renders minimal Music/Voice tabs with zero SFX tab or duration controls", () => {
    act(() => {
      root.render(<ComposerHarness mode="music" selectedModel="auto" openToolbarMenu="model" />);
    });
    expect(container.querySelector(".loom-card-composer")).not.toBeNull();
    expect(container.querySelector('[data-testid="audio-mode-music"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="audio-mode-speech"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="audio-mode-sfx"]')).toBeNull();
    expect(container.querySelector('[data-testid="audio-length-trigger"]')).toBeNull();
    expect(container.querySelector('[data-testid="audio-voice-trigger"]')).toBeNull();
    expect(container.querySelector("select")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();

    const musicMenu = container.querySelector('[role="menu"]')!;
    expect(musicMenu.textContent).toContain("自动选路");
    expect(musicMenu.textContent).toContain("Lyria 3 Clip");
    expect(musicMenu.textContent).not.toContain("ElevenLabs");

    // Speech mode scopes models to speech providers and reveals voice picker even on Auto.
    act(() => {
      root.render(<ComposerHarness mode="speech" selectedModel="auto" openToolbarMenu="model" />);
    });
    expect(container.querySelector('[data-testid="audio-voice-trigger"]')).not.toBeNull();
    expect(container.textContent).toContain("Rachel");
    const speechMenu = container.querySelector('[role="menu"]')!;
    expect(speechMenu.textContent).toContain("自动选路");
    expect(speechMenu.textContent).toContain("ElevenLabs");
    expect(speechMenu.textContent).toContain("OpenAI");
    expect(speechMenu.textContent).not.toContain("Lyria 3 Clip");
  });

  it("renders unified empty card surface and custom studio waveform player without mode pill", () => {
    const baseNode: CanvasBasicNode = {
      id: "audio-1",
      kind: "audio",
      title: "Track",
      x: 0,
      y: 0,
      text: "第二版当前输入框文案",
    };

    act(() => {
      root.render(
        <AudioOutputPreview
          item={baseNode}
          selected={false}
          busy={false}
          submitting={false}
          isZh={true}
          statusText=""
          results={[]}
          activeResultIndex={-1}
          activeResult={undefined}
          audioFailed={false}
          errorText=""
          canRun={true}
          mediaSrc=""
          onStepVersion={vi.fn()}
          onDownload={vi.fn()}
          onDuplicate={vi.fn()}
          onRemove={vi.fn()}
          onRetry={vi.fn()}
        />,
      );
    });
    expect(container.querySelector(".loom-empty-card-wrap")).not.toBeNull();

    const onStepVersion = vi.fn();
    act(() => {
      root.render(
        <AudioOutputPreview
          item={baseNode}
          selected={false}
          busy={false}
          submitting={false}
          isZh={true}
          statusText=""
          results={[
            {
              id: "t1",
              path: "outputs/audio/v1.mp3",
              createdAt: 1,
              mode: "music",
              model: "lyria-3-clip-preview",
              provider: "nanobanana",
              prompt: "第一版配乐提示词",
            },
            {
              id: "t2",
              path: "outputs/audio/v2.wav",
              createdAt: 2,
              mode: "speech",
              model: "gemini-2.5-flash-preview-tts",
              provider: "google",
              prompt: "第二版配音文案",
            },
          ]}
          activeResultIndex={0}
          activeResult={{
            id: "t1",
            path: "outputs/audio/v1.mp3",
            createdAt: 1,
            mode: "music",
            model: "lyria-3-clip-preview",
            provider: "nanobanana",
            prompt: "第一版配乐提示词",
          }}
          audioFailed={false}
          errorText=""
          canRun={true}
          mediaSrc="https://example.com/v1.mp3"
          onStepVersion={onStepVersion}
          onDownload={vi.fn()}
          onDuplicate={vi.fn()}
          onRemove={vi.fn()}
          onRetry={vi.fn()}
        />,
      );
    });
    expect(container.querySelector('[data-testid="audio-play-btn"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="audio-waveform-scrubber"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="audio-route-badge"]')).toBeNull();
    expect(container.querySelector('[data-testid="audio-format-pill"]')?.textContent).toBe("MP3");
    expect(container.querySelector("h3")?.textContent).toBe("Track");
    expect(container.querySelector('[data-testid="audio-version-indicator"]')?.textContent).toBe(
      "1/2",
    );
    expect(container.textContent).toContain("第一版配乐提示词");
    expect(container.textContent).not.toContain("第二版当前输入框文案");
    act(() => {
      container.querySelector<HTMLButtonElement>('[aria-label="上一版本"]')?.click();
    });
    expect(onStepVersion).toHaveBeenCalledWith(-1);
  });

  it("merges versions, ranks SFX models, generates deterministic waveforms, and extracts linked text", () => {
    const node = {
      id: "audio-1",
      kind: "audio",
      title: "Track",
      x: 0,
      y: 0,
      projectFilePath: "outputs/audio/legacy.mp3",
      audioResults: [
        {
          id: "task-2",
          path: "outputs/audio/v2.mp3",
          createdAt: 2,
          mode: "speech",
          model: "gpt-4o-mini-tts",
          provider: "openai",
          routeReason: "llm_fallback",
          routeSource: "llm",
        },
      ],
    } as CanvasBasicNode;
    expect(mergeAudioResults(node)).toHaveLength(2);
    expect(formatClockTime(125)).toBe("2:05");
    expect(computeWaveformBars("track-a", 28)).toEqual(computeWaveformBars("track-a", 28));
    expect(
      selectVisibleMusicModels(
        [
          { id: "m1", label: "Music", provider: "minimax", caps: ["t2m", "vocal"] },
          { id: "s1", label: "SFX", provider: "elevenlabs", caps: ["t2m", "sfx"] },
        ],
        "sfx",
      ).map((m) => m.id),
    ).toEqual(["s1", "m1"]);
    expect(
      buildAudioPromptFromNode(
        {
          ...node,
          linkedAttachments: [
            {
              sourceNodeId: "t1",
              name: "Script",
              path: "notes/script.md",
              size: 12,
              mimeType: "text/markdown",
              content: "开场旁白",
            },
          ],
        } as CanvasBasicNode,
        "温柔沉稳",
      ),
    ).toBe("温柔沉稳\n\n开场旁白");
  });
});
