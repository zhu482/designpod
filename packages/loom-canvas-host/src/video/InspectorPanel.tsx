import { AudioLines, FlipHorizontal2, FlipVertical2, RotateCcw, Sparkles, X } from "lucide-react";
import React from "react";
import { isZhLocale } from "../locale-utils";
import {
  applyFilterPreset,
  applyQuickLayout,
  crossfadeWithPrevious,
  detachAudioFromClip,
  updateClip,
  updateClipColor,
  updateClipCrop,
  updateClipTransform,
} from "./engine";
import { InspectorTextSection, RangeField, ScrubNumberField } from "./InspectorTextSection";
import type {
  LoomVideoBlendMode,
  LoomVideoClip,
  LoomVideoGuideMode,
  LoomVideoProject,
  LoomVideoSettings,
  LoomVideoTransitionKind,
} from "./types";
import { ASPECT_RATIO_PRESETS, DEFAULT_COLOR, DEFAULT_CROP, FILTER_PRESETS } from "./types";

type InspectorTabId = "text" | "visual" | "color" | "audio" | "motion";

export interface InspectorPanelProps {
  locale?: string | undefined;
  project: LoomVideoProject;
  selectedClip: LoomVideoClip | null;
  onUpdateProject: (
    updater: (prev: LoomVideoProject) => LoomVideoProject,
    coalesceKey?: string,
  ) => void;
  onSelectClip: (clipId: string | null) => void;
  onUpdateSettings: (patch: Partial<LoomVideoSettings>) => void;
  onClose?: (() => void) | undefined;
}

export const InspectorPanel = React.memo(function InspectorPanel(props: InspectorPanelProps) {
  const isZh = isZhLocale(props.locale);
  const clip = props.selectedClip;
  const [activeTabByKind, setActiveTabByKind] = React.useState<Record<string, InspectorTabId>>({
    text: "text",
    video: "visual",
    image: "visual",
    audio: "audio",
  });

  const tabs = React.useMemo(() => {
    if (!clip) return [];
    const list: Array<{ id: InspectorTabId; label: string }> = [];
    if (clip.kind === "text") {
      list.push({ id: "text", label: isZh ? "文字" : "Text" });
    }
    if (clip.kind !== "audio") {
      list.push({ id: "visual", label: isZh ? "画面" : "Visual" });
    }
    if (clip.kind === "video" || clip.kind === "image") {
      list.push({ id: "color", label: isZh ? "调色" : "Color" });
    }
    if (clip.kind === "video" || clip.kind === "audio") {
      list.push({ id: "audio", label: isZh ? "音频" : "Audio" });
    }
    if (clip.kind !== "audio") {
      list.push({ id: "motion", label: isZh ? "动效" : "Motion" });
    }
    return list;
  }, [clip, isZh]);

  // ── Unselected State: Unified Canvas Settings (Mirrors WebDetailWorkspace "画板" Panel) ──
  if (!clip) {
    const curRatio = props.project.settings.width / Math.max(1, props.project.settings.height);
    const bgSwatches = ["#000000", "#141518", "#ffffff", "#f5f5f7", "#1e293b", "#3f2e3e"];
    return (
      <aside className="loom-vs-pane-right" aria-label={isZh ? "属性面板" : "Inspector"}>
        <div className="loom-vs-pane-head">
          <span className="loom-vs-pane-title">{isZh ? "画布" : "Canvas"}</span>
          {props.onClose ? (
            <button
              type="button"
              className="loom-vs-close-btn"
              title={isZh ? "收起属性栏 (])" : "Close inspector (])"}
              aria-label={isZh ? "展开/收起检查器" : "Toggle Inspector"}
              onClick={props.onClose}
            >
              <X size={13.5} strokeWidth={1.75} />
            </button>
          ) : null}
        </div>
        <div className="loom-vs-scroll loom-vs-scroll-flush">
          <div className="loom-vs-fsec">
            <div className="loom-vs-fsech">
              <span>{isZh ? "画面比例" : "Aspect Ratio"}</span>
            </div>
            <div className="loom-vs-vgrid-3">
              {ASPECT_RATIO_PRESETS.map((preset) => {
                const active = Math.abs(curRatio - preset.ratio) < 0.03;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`loom-vs-vchip${active ? " is-active" : ""}`}
                    onClick={() =>
                      props.onUpdateSettings({
                        width: preset.width1080,
                        height: preset.height1080,
                      })
                    }
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="loom-vs-fsec">
            <div className="loom-vs-fsech">
              <span>{isZh ? "分辨率" : "Resolution"}</span>
            </div>
            <div className="loom-vs-seg-track">
              {[720, 1080, 1440].map((res) => {
                const curMin = Math.min(
                  props.project.settings.width,
                  props.project.settings.height,
                );
                const active = Math.abs(curMin - res) < 12;
                return (
                  <button
                    key={res}
                    type="button"
                    className={`loom-vs-seg-btn${active ? " is-active" : ""}`}
                    onClick={() => {
                      const r = curRatio;
                      const width = r >= 1 ? Math.round((res * r) / 2) * 2 : res;
                      const height = r >= 1 ? res : Math.round(res / r / 2) * 2;
                      props.onUpdateSettings({ width, height });
                    }}
                  >
                    {res === 1440 ? "2K" : `${res}p`}
                  </button>
                );
              })}
            </div>
            <div className="loom-vs-grid-2">
              <ScrubNumberField
                prefix="W"
                title={isZh ? "画布宽度" : "Canvas Width"}
                value={props.project.settings.width}
                min={120}
                max={3840}
                step={2}
                defaultValue={1920}
                onChange={(width) => props.onUpdateSettings({ width: Math.round(width / 2) * 2 })}
              />
              <ScrubNumberField
                prefix="H"
                title={isZh ? "画布高度" : "Canvas Height"}
                value={props.project.settings.height}
                min={120}
                max={3840}
                step={2}
                defaultValue={1080}
                onChange={(height) =>
                  props.onUpdateSettings({ height: Math.round(height / 2) * 2 })
                }
              />
            </div>
          </div>

          <div className="loom-vs-fsec">
            <div className="loom-vs-fsech">
              <span>{isZh ? "帧率 (FPS)" : "Frame Rate"}</span>
            </div>
            <div className="loom-vs-seg-track">
              {([24, 30, 60] as const).map((fps) => (
                <button
                  key={fps}
                  type="button"
                  className={`loom-vs-seg-btn${props.project.settings.fps === fps ? " is-active" : ""}`}
                  onClick={() => props.onUpdateSettings({ fps })}
                >
                  {fps} fps
                </button>
              ))}
            </div>
          </div>

          <div className="loom-vs-fsec">
            <div className="loom-vs-fsech">
              <span>{isZh ? "画布底色" : "Background"}</span>
            </div>
            <div className="loom-vs-swatch-row">
              {bgSwatches.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  className={`loom-vs-swatch${props.project.settings.backgroundColor.toLowerCase() === hex ? " is-active" : ""}`}
                  style={{ backgroundColor: hex }}
                  aria-label={hex}
                  onClick={() => props.onUpdateSettings({ backgroundColor: hex })}
                />
              ))}
              <input
                type="color"
                className="loom-vs-color-picker"
                aria-label={isZh ? "自定义颜色" : "Custom color"}
                value={props.project.settings.backgroundColor}
                onChange={(ev) => props.onUpdateSettings({ backgroundColor: ev.target.value })}
              />
            </div>
          </div>

          <div className="loom-vs-fsec loom-vs-fsec-last">
            <div className="loom-vs-fsech">
              <span>{isZh ? "参考辅助线" : "Canvas Guides"}</span>
            </div>
            <div className="loom-vs-seg-track">
              {(
                [
                  ["none", isZh ? "关闭" : "Off"],
                  ["grid", isZh ? "九宫格" : "Grid"],
                  ["safe-9-16", isZh ? "安全区" : "Safe"],
                ] as ReadonlyArray<readonly [LoomVideoGuideMode, string]>
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className={`loom-vs-seg-btn${props.project.settings.guide === mode ? " is-active" : ""}`}
                  onClick={() => props.onUpdateSettings({ guide: mode })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </aside>
    );
  }

  const preferredTab = activeTabByKind[clip.kind];
  const activeTab = tabs.find((t) => t.id === preferredTab) ??
    tabs[0] ?? { id: "visual", label: "" };

  const blendModes: ReadonlyArray<readonly [LoomVideoBlendMode, string]> = [
    ["normal", isZh ? "正常" : "Normal"],
    ["multiply", isZh ? "正片叠底" : "Multiply"],
    ["screen", isZh ? "滤色" : "Screen"],
    ["overlay", isZh ? "叠加" : "Overlay"],
    ["darken", isZh ? "变暗" : "Darken"],
    ["lighten", isZh ? "变亮" : "Lighten"],
  ];

  const transitions: ReadonlyArray<readonly [LoomVideoTransitionKind, string]> = [
    ["none", isZh ? "无" : "None"],
    ["fade", isZh ? "淡入淡出" : "Fade"],
    ["dissolve", isZh ? "叠化" : "Dissolve"],
    ["slide-left", isZh ? "左滑" : "Slide L"],
    ["slide-right", isZh ? "右滑" : "Slide R"],
    ["slide-up", isZh ? "上滑" : "Slide U"],
    ["slide-down", isZh ? "下滑" : "Slide D"],
    ["zoom-in", isZh ? "推进" : "Zoom In"],
    ["zoom-out", isZh ? "拉远" : "Zoom Out"],
  ];

  const hasPrevOnTrack = props.project.clips.some(
    (other) => other.trackId === clip.trackId && other.id !== clip.id && other.start < clip.start,
  );

  return (
    <aside className="loom-vs-pane-right" aria-label={isZh ? "属性面板" : "Inspector"}>
      {/* Windcraft-aligned .itabs header with rounded-full pill switcher + close button */}
      <div className="loom-vs-itabs">
        {tabs.length > 1 ? (
          <div
            className="loom-vs-itabs-pill"
            role="tablist"
            aria-label={isZh ? "属性分类" : "Inspector tabs"}
          >
            {tabs.map((tab) => {
              const isActive = activeTab.id === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`loom-vs-ptab${isActive ? " is-active" : ""}`}
                  onClick={() => setActiveTabByKind((prev) => ({ ...prev, [clip.kind]: tab.id }))}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="loom-vs-pane-title">
            {tabs[0]?.label ?? (isZh ? "属性" : "Inspector")}
          </span>
        )}
        {props.onClose ? (
          <button
            type="button"
            className="loom-vs-close-btn"
            title={isZh ? "收起属性栏 (])" : "Close inspector (])"}
            aria-label={isZh ? "展开/收起检查器" : "Toggle Inspector"}
            onClick={props.onClose}
          >
            <X size={13.5} strokeWidth={1.75} />
          </button>
        ) : null}
      </div>

      <div className="loom-vs-scroll loom-vs-scroll-flush">
        {/* ── TEXT TAB ── */}
        {activeTab.id === "text" && clip.kind === "text" ? (
          <InspectorTextSection isZh={isZh} clip={clip} onUpdateProject={props.onUpdateProject} />
        ) : null}

        {/* ── VISUAL (TRANSFORM + BLENDING + CROP) TAB ── */}
        {activeTab.id === "visual" && clip.kind !== "audio" ? (
          <>
            <div className="loom-vs-fsec">
              <div className="loom-vs-fsech">
                <span>{isZh ? "位置与变换" : "Position & Transform"}</span>
                <button
                  type="button"
                  className="loom-vs-mini-icon-btn"
                  title={isZh ? "重置变换" : "Reset transform"}
                  aria-label={isZh ? "重置变换" : "Reset transform"}
                  onClick={() =>
                    props.onUpdateProject((prev) => applyQuickLayout(prev, clip.id, "reset"))
                  }
                >
                  <RotateCcw size={12.5} strokeWidth={1.75} />
                </button>
              </div>

              <div className="loom-vs-grid-2">
                <ScrubNumberField
                  prefix="X"
                  title={isZh ? "水平位置 (X)" : "Position X"}
                  value={clip.transform.x}
                  unit="%"
                  min={-100}
                  max={100}
                  step={0.5}
                  precision={1}
                  defaultValue={0}
                  onChange={(x) =>
                    props.onUpdateProject(
                      (prev) => updateClipTransform(prev, clip.id, { x }),
                      `tx-${clip.id}`,
                    )
                  }
                />
                <ScrubNumberField
                  prefix="Y"
                  title={isZh ? "垂直位置 (Y)" : "Position Y"}
                  value={clip.transform.y}
                  unit="%"
                  min={-100}
                  max={100}
                  step={0.5}
                  precision={1}
                  defaultValue={0}
                  onChange={(y) =>
                    props.onUpdateProject(
                      (prev) => updateClipTransform(prev, clip.id, { y }),
                      `ty-${clip.id}`,
                    )
                  }
                />
              </div>

              <div className="loom-vs-grid-2">
                <ScrubNumberField
                  prefix={isZh ? "缩放" : "S"}
                  title={isZh ? "缩放" : "Scale"}
                  value={Math.round(clip.transform.scale * 100)}
                  unit="%"
                  min={10}
                  max={300}
                  step={1}
                  defaultValue={100}
                  onChange={(pct) =>
                    props.onUpdateProject(
                      (prev) => updateClipTransform(prev, clip.id, { scale: pct / 100 }),
                      `scale-${clip.id}`,
                    )
                  }
                />
                <ScrubNumberField
                  prefix="∠"
                  title={isZh ? "旋转角度" : "Rotation"}
                  value={Math.round(clip.transform.rotation)}
                  unit="°"
                  min={-180}
                  max={180}
                  step={1}
                  defaultValue={0}
                  onChange={(rotation) =>
                    props.onUpdateProject(
                      (prev) => updateClipTransform(prev, clip.id, { rotation }),
                      `rot-${clip.id}`,
                    )
                  }
                />
              </div>

              <div className="loom-vs-grid-2">
                {clip.kind !== "text" ? (
                  <ScrubNumberField
                    prefix={isZh ? "圆角" : "R"}
                    title={isZh ? "画面圆角" : "Corner Radius"}
                    value={clip.transform.borderRadius}
                    unit="px"
                    min={0}
                    max={120}
                    step={1}
                    defaultValue={0}
                    onChange={(borderRadius) =>
                      props.onUpdateProject(
                        (prev) => updateClipTransform(prev, clip.id, { borderRadius }),
                        `rad-${clip.id}`,
                      )
                    }
                  />
                ) : (
                  <button
                    type="button"
                    className="loom-vs-soft-btn"
                    onClick={() =>
                      props.onUpdateProject((prev) =>
                        updateClipTransform(prev, clip.id, { x: 0, y: 0, rotation: 0 }),
                      )
                    }
                  >
                    {isZh ? "居中复位" : "Center"}
                  </button>
                )}
                <div className="loom-vs-seg-track">
                  <button
                    type="button"
                    className={`loom-vs-seg-btn${clip.transform.flipH ? " is-active" : ""}`}
                    title={isZh ? "水平翻转" : "Flip H"}
                    aria-label={isZh ? "水平翻转" : "Flip H"}
                    onClick={() =>
                      props.onUpdateProject((prev) =>
                        updateClipTransform(prev, clip.id, { flipH: !clip.transform.flipH }),
                      )
                    }
                  >
                    <FlipHorizontal2 size={13} strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    className={`loom-vs-seg-btn${clip.transform.flipV ? " is-active" : ""}`}
                    title={isZh ? "垂直翻转" : "Flip V"}
                    aria-label={isZh ? "垂直翻转" : "Flip V"}
                    onClick={() =>
                      props.onUpdateProject((prev) =>
                        updateClipTransform(prev, clip.id, { flipV: !clip.transform.flipV }),
                      )
                    }
                  >
                    <FlipVertical2 size={13} strokeWidth={1.75} />
                  </button>
                </div>
              </div>

              <div className="loom-vs-fsub" style={{ marginTop: 2 }}>
                {isZh ? "快捷构图" : "Quick Layout"}
              </div>
              <div className="loom-vs-vgrid-3">
                <button
                  type="button"
                  className="loom-vs-vchip"
                  onClick={() =>
                    props.onUpdateProject((prev) => applyQuickLayout(prev, clip.id, "fit"))
                  }
                >
                  {isZh ? "适应" : "Fit"}
                </button>
                <button
                  type="button"
                  className="loom-vs-vchip"
                  onClick={() =>
                    props.onUpdateProject((prev) => applyQuickLayout(prev, clip.id, "fill"))
                  }
                >
                  {isZh ? "铺满" : "Fill"}
                </button>
                <button
                  type="button"
                  className="loom-vs-vchip"
                  onClick={() =>
                    props.onUpdateProject((prev) =>
                      updateClipTransform(prev, clip.id, { x: 0, y: 0, rotation: 0 }),
                    )
                  }
                >
                  {isZh ? "居中" : "Center"}
                </button>
                <button
                  type="button"
                  className="loom-vs-vchip"
                  title={isZh ? "右上画中画" : "PiP Top-Right"}
                  onClick={() =>
                    props.onUpdateProject((prev) => applyQuickLayout(prev, clip.id, "pip-tr"))
                  }
                >
                  {isZh ? "右上角" : "Top-R"}
                </button>
                <button
                  type="button"
                  className="loom-vs-vchip"
                  title={isZh ? "右下画中画" : "PiP Bottom-Right"}
                  onClick={() =>
                    props.onUpdateProject((prev) => applyQuickLayout(prev, clip.id, "pip-br"))
                  }
                >
                  {isZh ? "右下角" : "Bot-R"}
                </button>
                <button
                  type="button"
                  className="loom-vs-vchip"
                  title={isZh ? "左下画中画" : "PiP Bottom-Left"}
                  onClick={() =>
                    props.onUpdateProject((prev) => applyQuickLayout(prev, clip.id, "pip-bl"))
                  }
                >
                  {isZh ? "左下角" : "Bot-L"}
                </button>
              </div>
            </div>

            <div className="loom-vs-fsec">
              <div className="loom-vs-fsech">
                <span>{isZh ? "外观与混合" : "Appearance & Blend"}</span>
              </div>
              <RangeField
                label={isZh ? "不透明度" : "Opacity"}
                valueText={`${Math.round(clip.transform.opacity * 100)}%`}
                value={Math.round(clip.transform.opacity * 100)}
                min={0}
                max={100}
                defaultValue={100}
                isZh={isZh}
                onChange={(pct) =>
                  props.onUpdateProject(
                    (prev) => updateClipTransform(prev, clip.id, { opacity: pct / 100 }),
                    `op-${clip.id}`,
                  )
                }
              />
              <div className="loom-vs-vgrid-3">
                {blendModes.map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    className={`loom-vs-vchip${clip.transform.blendMode === mode ? " is-active" : ""}`}
                    onClick={() =>
                      props.onUpdateProject((prev) =>
                        updateClipTransform(prev, clip.id, { blendMode: mode }),
                      )
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {clip.kind !== "text" ? (
              <div className="loom-vs-fsec">
                <div className="loom-vs-fsech">
                  <span>{isZh ? "画面裁切" : "Crop"}</span>
                  <button
                    type="button"
                    className="loom-vs-mini-icon-btn"
                    title={isZh ? "重置裁切" : "Reset crop"}
                    aria-label={isZh ? "重置裁切" : "Reset crop"}
                    onClick={() =>
                      props.onUpdateProject((prev) =>
                        updateClipCrop(prev, clip.id, { ...DEFAULT_CROP }),
                      )
                    }
                  >
                    <RotateCcw size={12.5} strokeWidth={1.75} />
                  </button>
                </div>
                <div className="loom-vs-grid-2">
                  {(
                    [
                      ["top", isZh ? "上" : "T", isZh ? "上裁切" : "Crop Top"],
                      ["bottom", isZh ? "下" : "B", isZh ? "下裁切" : "Crop Bottom"],
                      ["left", isZh ? "左" : "L", isZh ? "左裁切" : "Crop Left"],
                      ["right", isZh ? "右" : "R", isZh ? "右裁切" : "Crop Right"],
                    ] as const
                  ).map(([edge, prefix, title]) => (
                    <ScrubNumberField
                      key={edge}
                      prefix={prefix}
                      title={title}
                      value={clip.crop[edge]}
                      unit="%"
                      min={0}
                      max={45}
                      step={1}
                      defaultValue={0}
                      onChange={(val) =>
                        props.onUpdateProject(
                          (prev) => updateClipCrop(prev, clip.id, { [edge]: val }),
                          `crop-${edge}-${clip.id}`,
                        )
                      }
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : null}

        {/* ── COLOR & FILTERS TAB ── */}
        {activeTab.id === "color" && (clip.kind === "video" || clip.kind === "image") ? (
          <>
            <div className="loom-vs-fsec">
              <div className="loom-vs-fsech">
                <span>{isZh ? "风格滤镜" : "Filter Presets"}</span>
              </div>
              <div className="loom-vs-vgrid-4">
                {FILTER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`loom-vs-vchip${clip.filterPreset === preset.id ? " is-active" : ""}`}
                    onClick={() =>
                      props.onUpdateProject((prev) => applyFilterPreset(prev, clip.id, preset.id))
                    }
                  >
                    {isZh ? preset.labelZh : preset.labelEn}
                  </button>
                ))}
              </div>
            </div>

            <div className="loom-vs-fsec">
              <div className="loom-vs-fsech">
                <span>{isZh ? "精细调色" : "Color Adjustments"}</span>
                <button
                  type="button"
                  className="loom-vs-mini-icon-btn"
                  title={isZh ? "重置调色" : "Reset color"}
                  aria-label={isZh ? "重置调色" : "Reset color"}
                  onClick={() =>
                    props.onUpdateProject((prev) =>
                      updateClip(prev, clip.id, {
                        filterPreset: "none",
                        color: { ...DEFAULT_COLOR },
                      }),
                    )
                  }
                >
                  <RotateCcw size={12.5} strokeWidth={1.75} />
                </button>
              </div>
              {(
                [
                  ["brightness", isZh ? "亮度" : "Brightness", -100, 100],
                  ["contrast", isZh ? "对比度" : "Contrast", -100, 100],
                  ["saturation", isZh ? "饱和度" : "Saturation", -100, 100],
                  ["exposure", isZh ? "曝光" : "Exposure", -100, 100],
                  ["temperature", isZh ? "色温" : "Temperature", -100, 100],
                  ["blur", isZh ? "模糊" : "Blur", 0, 24],
                  ["vignette", isZh ? "暗角" : "Vignette", 0, 100],
                ] as const
              ).map(([key, label, min, max]) => (
                <RangeField
                  key={key}
                  label={label}
                  valueText={key === "blur" ? `${clip.color[key]}px` : `${clip.color[key]}`}
                  value={clip.color[key]}
                  min={min}
                  max={max}
                  defaultValue={0}
                  isZh={isZh}
                  onChange={(val) =>
                    props.onUpdateProject(
                      (prev) => updateClipColor(prev, clip.id, { [key]: val }),
                      `color-${key}-${clip.id}`,
                    )
                  }
                />
              ))}
            </div>
          </>
        ) : null}

        {/* ── AUDIO & SPEED TAB ── */}
        {activeTab.id === "audio" && (clip.kind === "video" || clip.kind === "audio") ? (
          <>
            <div className="loom-vs-fsec">
              <div className="loom-vs-fsech">
                <span>{isZh ? "音量与淡入淡出" : "Volume & Fades"}</span>
                <button
                  type="button"
                  className={`loom-vs-pill-toggle${clip.muted ? " is-active" : ""}`}
                  onClick={() =>
                    props.onUpdateProject((prev) =>
                      updateClip(prev, clip.id, { muted: !clip.muted }),
                    )
                  }
                >
                  {clip.muted ? (isZh ? "已静音" : "Muted") : isZh ? "静音" : "Mute"}
                </button>
              </div>
              <RangeField
                label={isZh ? "音量" : "Volume"}
                valueText={`${Math.round(clip.volume * 100)}%`}
                value={Math.round(clip.volume * 100)}
                min={0}
                max={200}
                defaultValue={100}
                isZh={isZh}
                onChange={(pct) =>
                  props.onUpdateProject(
                    (prev) => updateClip(prev, clip.id, { volume: pct / 100 }),
                    `vol-${clip.id}`,
                  )
                }
              />
              <div className="loom-vs-grid-2">
                <ScrubNumberField
                  prefix={isZh ? "淡入" : "In"}
                  title={isZh ? "音频淡入" : "Fade In"}
                  value={clip.fadeIn}
                  unit="s"
                  min={0}
                  max={Math.min(5, clip.duration)}
                  step={0.05}
                  precision={2}
                  defaultValue={0}
                  onChange={(fadeIn) =>
                    props.onUpdateProject(
                      (prev) => updateClip(prev, clip.id, { fadeIn }),
                      `fin-${clip.id}`,
                    )
                  }
                />
                <ScrubNumberField
                  prefix={isZh ? "淡出" : "Out"}
                  title={isZh ? "音频淡出" : "Fade Out"}
                  value={clip.fadeOut}
                  unit="s"
                  min={0}
                  max={Math.min(5, clip.duration)}
                  step={0.05}
                  precision={2}
                  defaultValue={0}
                  onChange={(fadeOut) =>
                    props.onUpdateProject(
                      (prev) => updateClip(prev, clip.id, { fadeOut }),
                      `fout-${clip.id}`,
                    )
                  }
                />
              </div>
              {clip.kind === "video" ? (
                <button
                  type="button"
                  className="loom-vs-soft-btn"
                  style={{ width: "100%", marginTop: 2 }}
                  onClick={() => {
                    props.onUpdateProject((prev) => {
                      const res = detachAudioFromClip(prev, clip.id);
                      if (res.audioClipId) props.onSelectClip(res.audioClipId);
                      return res.project;
                    });
                  }}
                >
                  <AudioLines size={13} strokeWidth={1.75} />
                  <span>{isZh ? "分离音频到独立音轨" : "Detach Audio Track"}</span>
                </button>
              ) : null}
            </div>

            <div className="loom-vs-fsec">
              <div className="loom-vs-fsech">
                <span>{isZh ? "播放速度" : "Playback Speed"}</span>
                <button
                  type="button"
                  className={`loom-vs-pill-toggle${clip.loop ? " is-active" : ""}`}
                  onClick={() =>
                    props.onUpdateProject((prev) => updateClip(prev, clip.id, { loop: !clip.loop }))
                  }
                >
                  {clip.loop ? (isZh ? "循环已开" : "Loop On") : isZh ? "循环" : "Loop"}
                </button>
              </div>
              <div className="loom-vs-vgrid-3">
                {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`loom-vs-vchip${Math.abs(clip.playbackRate - r) < 0.01 ? " is-active" : ""}`}
                    onClick={() =>
                      props.onUpdateProject((prev) =>
                        updateClip(prev, clip.id, {
                          playbackRate: r,
                          duration: Math.max(
                            0.15,
                            Math.round(((clip.duration * clip.playbackRate) / r) * 1000) / 1000,
                          ),
                        }),
                      )
                    }
                  >
                    {r}×
                  </button>
                ))}
              </div>
              <RangeField
                label={isZh ? "自定义倍速" : "Custom Rate"}
                valueText={`${clip.playbackRate.toFixed(2)}×`}
                value={clip.playbackRate}
                min={0.25}
                max={4}
                step={0.05}
                defaultValue={1}
                isZh={isZh}
                onChange={(r) =>
                  props.onUpdateProject(
                    (prev) =>
                      updateClip(prev, clip.id, {
                        playbackRate: r,
                        duration: Math.max(
                          0.15,
                          Math.round(((clip.duration * clip.playbackRate) / r) * 1000) / 1000,
                        ),
                      }),
                    `spd-${clip.id}`,
                  )
                }
              />
            </div>
          </>
        ) : null}

        {/* ── MOTION / TRANSITIONS TAB ── */}
        {activeTab.id === "motion" && clip.kind !== "audio" ? (
          <>
            <div className="loom-vs-fsec">
              <div className="loom-vs-fsech">
                <span>{isZh ? "入场动画" : "Transition In"}</span>
              </div>
              <div className="loom-vs-vgrid-3">
                {transitions.map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    className={`loom-vs-vchip${clip.transitionIn === kind ? " is-active" : ""}`}
                    onClick={() =>
                      props.onUpdateProject((prev) =>
                        updateClip(prev, clip.id, { transitionIn: kind }),
                      )
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
              {clip.transitionIn !== "none" ? (
                <RangeField
                  label={isZh ? "入场时长" : "In Duration"}
                  valueText={`${clip.transitionInDuration.toFixed(2)}s`}
                  value={clip.transitionInDuration}
                  min={0.1}
                  max={Math.min(3, clip.duration / 2)}
                  step={0.05}
                  defaultValue={0.5}
                  isZh={isZh}
                  onChange={(transitionInDuration) =>
                    props.onUpdateProject(
                      (prev) => updateClip(prev, clip.id, { transitionInDuration }),
                      `tin-${clip.id}`,
                    )
                  }
                />
              ) : null}
            </div>

            <div className="loom-vs-fsec">
              <div className="loom-vs-fsech">
                <span>{isZh ? "出场动画" : "Transition Out"}</span>
              </div>
              <div className="loom-vs-vgrid-3">
                {transitions.map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    className={`loom-vs-vchip${clip.transitionOut === kind ? " is-active" : ""}`}
                    onClick={() =>
                      props.onUpdateProject((prev) =>
                        updateClip(prev, clip.id, { transitionOut: kind }),
                      )
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
              {clip.transitionOut !== "none" ? (
                <RangeField
                  label={isZh ? "出场时长" : "Out Duration"}
                  valueText={`${clip.transitionOutDuration.toFixed(2)}s`}
                  value={clip.transitionOutDuration}
                  min={0.1}
                  max={Math.min(3, clip.duration / 2)}
                  step={0.05}
                  defaultValue={0.5}
                  isZh={isZh}
                  onChange={(transitionOutDuration) =>
                    props.onUpdateProject(
                      (prev) => updateClip(prev, clip.id, { transitionOutDuration }),
                      `tout-${clip.id}`,
                    )
                  }
                />
              ) : null}
            </div>

            {clip.kind !== "text" ? (
              <div className="loom-vs-fsec">
                <button
                  type="button"
                  className="loom-vs-soft-btn"
                  style={{ width: "100%" }}
                  disabled={!hasPrevOnTrack}
                  onClick={() =>
                    props.onUpdateProject((prev) => crossfadeWithPrevious(prev, clip.id))
                  }
                >
                  <Sparkles size={13} strokeWidth={1.75} />
                  <span>{isZh ? "与上一段叠化衔接" : "Crossfade with Previous"}</span>
                </button>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </aside>
  );
});
