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
  audioRouteBadgeLabel,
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
  mode,
  openToolbarMenu = "",
  modeReady = true,
  onModeChange = vi.fn(),
  onModelChange = vi.fn(),
}: {
  mode: "music" | "sfx" | "speech";
  openToolbarMenu?: "" | "model" | "params" | "voice";
  modeReady?: boolean;
  onModeChange?: (next: "music" | "sfx" | "speech") => void;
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
        selectedModel="auto"
        onModelChange={onModelChange}
        visibleMusicModels={[
          {
            id: "minimax-music-2.0",
            label: "MiniMax Music 2.0",
            provider: "minimax",
            caps: ["t2m", "instrumental"],
          },
          {
            id: "elevenlabs/sound-effects-v2",
            label: "Sound Effects v2 (ElevenLabs)",
            provider: "elevenlabs",
            caps: ["t2m", "sfx"],
          },
        ]}
        speech={modeReady ? SAMPLE_SPEECH : undefined}
        selectedVoiceId="rachel"
        onVoiceChange={vi.fn()}
        lengthSec={30}
        lengthOptions={[15, 30, 60]}
        onLengthChange={vi.fn()}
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

  it("renders unified RichInlineSurface, mode tabs, and progressive duration vs voice controls", () => {
    act(() => {
      root.render(<ComposerHarness mode="music" openToolbarMenu="params" />);
    });
    expect(container.querySelector(".loom-card-composer")).not.toBeNull();
    expect(container.querySelector(".loom-card-composer-mode-tabs")).not.toBeNull();
    expect(container.querySelector('[data-testid="audio-length-trigger"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="audio-voice-trigger"]')).toBeNull();
    expect(container.querySelector("select")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.textContent).toContain("30秒");

    act(() => {
      root.render(<ComposerHarness mode="speech" openToolbarMenu="model" />);
    });
    expect(container.querySelector('[data-testid="audio-length-trigger"]')).toBeNull();
    expect(container.querySelector('[data-testid="audio-voice-trigger"]')).not.toBeNull();
    const menu = container.querySelector('[role="menu"]')!;
    expect(menu.textContent).toContain("自动选路");
    expect(menu.textContent).toContain("ElevenLabs");
    expect(menu.textContent).toContain("OpenAI");
    expect(menu.textContent).toContain("大模型兜底");
  });

  it("renders unified empty card surface and custom studio waveform player with version controls", () => {
    const baseNode: CanvasBasicNode = {
      id: "audio-1",
      kind: "audio",
      title: "Track",
      x: 0,
      y: 0,
      text: "午后咖啡馆轻音乐",
    };

    act(() => {
      root.render(
        <AudioOutputPreview
          item={baseNode}
          selected={false}
          busy={false}
          submitting={false}
          isZh={true}
          mode="music"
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
          mode="speech"
          statusText=""
          results={[
            {
              id: "t1",
              path: "outputs/audio/v1.mp3",
              createdAt: 1,
              mode: "speech",
              model: "eleven_multilingual_v2",
              provider: "elevenlabs",
              routeReason: "dedicated_voice",
              routeSource: "voice",
            },
            {
              id: "t2",
              path: "outputs/audio/v2.mp3",
              createdAt: 2,
              mode: "speech",
              model: "gpt-4o-mini-tts",
              provider: "openai",
              routeReason: "llm_fallback",
              routeSource: "llm",
            },
          ]}
          activeResultIndex={1}
          activeResult={{
            id: "t2",
            path: "outputs/audio/v2.mp3",
            createdAt: 2,
            mode: "speech",
            model: "gpt-4o-mini-tts",
            provider: "openai",
            routeReason: "llm_fallback",
            routeSource: "llm",
          }}
          audioFailed={false}
          errorText=""
          canRun={true}
          mediaSrc="https://example.com/v2.mp3"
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
    expect(container.querySelector('[data-testid="audio-route-badge"]')?.textContent).toBe(
      "大模型兜底",
    );
    expect(container.querySelector('[data-testid="audio-version-indicator"]')?.textContent).toBe(
      "2/2",
    );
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
    expect(audioRouteBadgeLabel("dedicated_voice", "voice", true)).toBe("专用语音");
    expect(audioRouteBadgeLabel("llm_fallback", "llm", true)).toBe("大模型兜底");
    expect(audioRouteBadgeLabel("user_specified", "music", true)).toBe("指定模型");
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
