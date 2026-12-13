import { AlignCenter, AlignLeft, AlignRight, Italic } from "lucide-react";
import React from "react";
import { getRuntimeHostLocale, isZhLocale } from "../locale-utils";
import { clampNumber, updateClipText } from "./engine";
import type { LoomVideoClip, LoomVideoProject } from "./types";
import { DEFAULT_TEXT_STYLE } from "./types";

/**
 * Windcraft-aligned borderless mist-gray numeric field (`.loom-vs-nf`).
 * Supports horizontal label drag-scrubbing, direct click-to-type input, and double-click reset.
 */
export function ScrubNumberField({
  prefix,
  title,
  value,
  unit = "",
  min,
  max,
  step = 1,
  precision = 0,
  defaultValue,
  isZh,
  onChange,
}: {
  prefix: React.ReactNode;
  title: string;
  value: number;
  unit?: string;
  min: number;
  max: number;
  step?: number;
  precision?: number;
  defaultValue?: number;
  isZh?: boolean;
  onChange: (next: number) => void;
}) {
  const zh = isZh ?? isZhLocale(getRuntimeHostLocale());
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState("");

  const formatted = precision > 0 ? value.toFixed(precision) : String(Math.round(value));

  const commitDraft = () => {
    setEditing(false);
    const parsed = Number.parseFloat(draft.replace(/[^0-9.+-]/g, ""));
    if (!Number.isFinite(parsed)) return;
    onChange(clampNumber(parsed, min, max));
  };

  const beginScrub = (ev: React.PointerEvent<HTMLButtonElement>) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const startX = ev.clientX;
    const startVal = value;
    const scale = step >= 1 ? step * 0.5 : step * 2;
    let lastEmitted = value;
    let pendingVal = value;
    let rafId: number | null = null;
    const flush = () => {
      rafId = null;
      if (pendingVal !== lastEmitted) {
        lastEmitted = pendingVal;
        onChange(pendingVal);
      }
    };
    const onMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - startX;
      const raw = startVal + dx * scale;
      const snapped = Math.round(raw / step) * step;
      pendingVal = clampNumber(Number(snapped.toFixed(Math.max(precision, 2))), min, max);
      if (rafId === null) rafId = window.requestAnimationFrame(flush);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        flush();
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  return (
    <div className="loom-vs-nf" title={title}>
      <button
        type="button"
        className="loom-vs-nfl"
        title={
          defaultValue !== undefined
            ? zh
              ? `${title}（左右拖拽调值，双击复位）`
              : `${title} (Drag to adjust, double-click to reset)`
            : zh
              ? `${title}（左右拖拽调值）`
              : `${title} (Drag to adjust)`
        }
        onPointerDown={beginScrub}
        onDoubleClick={
          defaultValue !== undefined
            ? () => onChange(clampNumber(defaultValue, min, max))
            : undefined
        }
      >
        {prefix}
      </button>
      {editing ? (
        <input
          type="text"
          className="loom-vs-nfi"
          aria-label={title}
          value={draft}
          // biome-ignore lint/a11y/noAutofocus: Intentional inline edit upon user click.
          autoFocus
          onChange={(ev) => setDraft(ev.target.value)}
          onBlur={commitDraft}
          onKeyDown={(ev) => {
            if (ev.key === "Enter") {
              ev.preventDefault();
              commitDraft();
            } else if (ev.key === "Escape") {
              ev.preventDefault();
              setEditing(false);
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="loom-vs-nf-val"
          aria-label={title}
          onClick={() => {
            setDraft(formatted);
            setEditing(true);
          }}
        >
          <span>{formatted}</span>
          {unit ? <span className="loom-vs-nfu">{unit}</span> : null}
        </button>
      )}
    </div>
  );
}

export function RangeField({
  label,
  valueText,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  isZh,
  onChange,
}: {
  label: string;
  valueText: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  isZh?: boolean;
  onChange: (next: number) => void;
}) {
  const zh = isZh ?? isZhLocale(getRuntimeHostLocale());
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState("");

  const pct = max > min ? clampNumber(((value - min) / (max - min)) * 100, 0, 100).toFixed(1) : "0";

  const commitDraft = () => {
    setEditing(false);
    const parsed = Number.parseFloat(draft.replace(/[^0-9.+-]/g, ""));
    if (!Number.isFinite(parsed)) return;
    onChange(clampNumber(parsed, min, max));
  };

  return (
    <div className="loom-vs-field-row">
      <div className="loom-vs-field-head">
        {defaultValue !== undefined ? (
          <button
            type="button"
            className="loom-vs-field-label-btn"
            title={zh ? "双击复位默认值" : "Double-click to reset"}
            onDoubleClick={() => onChange(clampNumber(defaultValue, min, max))}
          >
            {label}
          </button>
        ) : (
          <span>{label}</span>
        )}
        {editing ? (
          <input
            type="text"
            className="loom-vs-field-num-input"
            value={draft}
            // biome-ignore lint/a11y/noAutofocus: Intentional inline numeric edit upon user click.
            autoFocus
            onChange={(ev) => setDraft(ev.target.value)}
            onBlur={commitDraft}
            onKeyDown={(ev) => {
              if (ev.key === "Enter") {
                ev.preventDefault();
                commitDraft();
              } else if (ev.key === "Escape") {
                ev.preventDefault();
                setEditing(false);
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="loom-vs-field-val-btn"
            title={zh ? "点击输入精确数值" : "Click to enter value"}
            onClick={() => {
              setDraft(String(Number.isInteger(value) ? value : Number(value.toFixed(1))));
              setEditing(true);
            }}
          >
            {valueText}
          </button>
        )}
      </div>
      <input
        type="range"
        className="loom-vs-range"
        style={{ "--vs-range-pct": `${pct}%` } as React.CSSProperties}
        min={min}
        max={max}
        step={step}
        value={value}
        onDoubleClick={
          defaultValue !== undefined
            ? () => onChange(clampNumber(defaultValue, min, max))
            : undefined
        }
        onChange={(ev) => onChange(Number(ev.target.value))}
      />
    </div>
  );
}

export function InspectorTextSection({
  isZh,
  clip,
  onUpdateProject,
}: {
  isZh: boolean;
  clip: LoomVideoClip;
  onUpdateProject: (
    updater: (prev: LoomVideoProject) => LoomVideoProject,
    coalesceKey?: string,
  ) => void;
}) {
  const ts = clip.textStyle ?? DEFAULT_TEXT_STYLE;
  const fontChoices = [
    { label: isZh ? "无衬线" : "Sans", value: DEFAULT_TEXT_STYLE.fontFamily },
    { label: isZh ? "文艺宋体" : "Serif", value: '"Songti SC", "Noto Serif SC", Georgia, serif' },
    { label: isZh ? "等宽体" : "Mono", value: '"SF Mono", ui-monospace, monospace' },
    {
      label: isZh ? "黑体粗字" : "Display",
      value: '"PingFang SC", "Helvetica Neue", Arial, sans-serif',
    },
  ];

  return (
    <>
      <div className="loom-vs-fsec">
        <div className="loom-vs-fsech">
          <span>{isZh ? "内容" : "Content"}</span>
        </div>
        <textarea
          className="loom-vs-textarea"
          value={ts.text}
          onChange={(ev) =>
            onUpdateProject(
              (prev) => updateClipText(prev, clip.id, { text: ev.target.value }),
              `text-content-${clip.id}`,
            )
          }
        />
      </div>

      <div className="loom-vs-fsec">
        <div className="loom-vs-fsech">
          <span>{isZh ? "排版" : "Typography"}</span>
        </div>
        <div className="loom-vs-vgrid-2">
          {fontChoices.map((fc) => (
            <button
              key={fc.label}
              type="button"
              className={`loom-vs-vchip${ts.fontFamily === fc.value ? " is-active" : ""}`}
              onClick={() =>
                onUpdateProject((prev) => updateClipText(prev, clip.id, { fontFamily: fc.value }))
              }
            >
              {fc.label}
            </button>
          ))}
        </div>
        <RangeField
          label={isZh ? "字号" : "Font Size"}
          valueText={`${ts.fontSize}px`}
          value={ts.fontSize}
          min={14}
          max={160}
          defaultValue={56}
          isZh={isZh}
          onChange={(fontSize) =>
            onUpdateProject(
              (prev) => updateClipText(prev, clip.id, { fontSize }),
              `text-size-${clip.id}`,
            )
          }
        />
        <div className="loom-vs-seg-track">
          {([400, 500, 600, 800] as const).map((w) => (
            <button
              key={w}
              type="button"
              className={`loom-vs-seg-btn${ts.fontWeight === w ? " is-active" : ""}`}
              onClick={() =>
                onUpdateProject((prev) => updateClipText(prev, clip.id, { fontWeight: w }))
              }
            >
              {w === 400
                ? isZh
                  ? "细"
                  : "Thin"
                : w === 500
                  ? isZh
                    ? "常规"
                    : "Reg"
                  : w === 600
                    ? isZh
                      ? "中粗"
                      : "Semi"
                    : isZh
                      ? "特粗"
                      : "Bold"}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <div className="loom-vs-seg-track" style={{ flex: 1 }}>
            <button
              type="button"
              className={`loom-vs-seg-btn${ts.align === "left" ? " is-active" : ""}`}
              aria-label={isZh ? "左对齐" : "Align Left"}
              onClick={() =>
                onUpdateProject((prev) => updateClipText(prev, clip.id, { align: "left" }))
              }
            >
              <AlignLeft size={13} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className={`loom-vs-seg-btn${ts.align === "center" ? " is-active" : ""}`}
              aria-label={isZh ? "居中" : "Align Center"}
              onClick={() =>
                onUpdateProject((prev) => updateClipText(prev, clip.id, { align: "center" }))
              }
            >
              <AlignCenter size={13} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className={`loom-vs-seg-btn${ts.align === "right" ? " is-active" : ""}`}
              aria-label={isZh ? "右对齐" : "Align Right"}
              onClick={() =>
                onUpdateProject((prev) => updateClipText(prev, clip.id, { align: "right" }))
              }
            >
              <AlignRight size={13} strokeWidth={1.75} />
            </button>
          </div>
          <button
            type="button"
            className={`loom-vs-soft-btn${ts.italic ? " is-active" : ""}`}
            style={{ width: 28, padding: 0, flexShrink: 0 }}
            aria-label={isZh ? "斜体" : "Italic"}
            onClick={() =>
              onUpdateProject((prev) => updateClipText(prev, clip.id, { italic: !ts.italic }))
            }
          >
            <Italic size={13} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className={`loom-vs-soft-btn${ts.shadowEnabled ? " is-active" : ""}`}
            style={{ flexShrink: 0 }}
            onClick={() =>
              onUpdateProject((prev) =>
                updateClipText(prev, clip.id, { shadowEnabled: !ts.shadowEnabled }),
              )
            }
          >
            {isZh ? "投影" : "Shadow"}
          </button>
        </div>
        <div className="loom-vs-grid-2">
          <ScrubNumberField
            prefix={isZh ? "字距" : "LS"}
            title={isZh ? "字间距" : "Letter Spacing"}
            value={ts.letterSpacing}
            unit="px"
            min={-4}
            max={20}
            step={1}
            defaultValue={0}
            isZh={isZh}
            onChange={(letterSpacing) =>
              onUpdateProject(
                (prev) => updateClipText(prev, clip.id, { letterSpacing }),
                `text-ls-${clip.id}`,
              )
            }
          />
          <ScrubNumberField
            prefix={isZh ? "行高" : "LH"}
            title={isZh ? "行高" : "Line Height"}
            value={ts.lineHeight}
            min={0.9}
            max={2.4}
            step={0.05}
            precision={2}
            defaultValue={1.25}
            isZh={isZh}
            onChange={(lineHeight) =>
              onUpdateProject(
                (prev) => updateClipText(prev, clip.id, { lineHeight }),
                `text-lh-${clip.id}`,
              )
            }
          />
        </div>
      </div>

      <div className="loom-vs-fsec">
        <div className="loom-vs-fsech">
          <span>{isZh ? "外观" : "Appearance"}</span>
        </div>
        <div className="loom-vs-swatch-row">
          {["#ffffff", "#141518", "#fef3c7", "#f0b699", "#c7bedb", "#ef4444"].map((hex) => (
            <button
              key={hex}
              type="button"
              className={`loom-vs-swatch${ts.color.toLowerCase() === hex ? " is-active" : ""}`}
              style={{ backgroundColor: hex }}
              onClick={() =>
                onUpdateProject((prev) => updateClipText(prev, clip.id, { color: hex }))
              }
            />
          ))}
          <input
            type="color"
            className="loom-vs-color-picker"
            aria-label={isZh ? "自定义文字颜色" : "Custom text color"}
            value={ts.color}
            onChange={(ev) =>
              onUpdateProject(
                (prev) => updateClipText(prev, clip.id, { color: ev.target.value }),
                `text-col-${clip.id}`,
              )
            }
          />
        </div>
        <RangeField
          label={isZh ? "描边宽度" : "Stroke Width"}
          valueText={`${ts.strokeWidth}px`}
          value={ts.strokeWidth}
          min={0}
          max={8}
          step={0.5}
          defaultValue={0}
          isZh={isZh}
          onChange={(strokeWidth) =>
            onUpdateProject(
              (prev) => updateClipText(prev, clip.id, { strokeWidth }),
              `text-sw-${clip.id}`,
            )
          }
        />
        <RangeField
          label={isZh ? "底框透明度" : "Box Opacity"}
          valueText={`${Math.round(ts.backgroundOpacity * 100)}%`}
          value={Math.round(ts.backgroundOpacity * 100)}
          min={0}
          max={100}
          defaultValue={0}
          isZh={isZh}
          onChange={(pct) =>
            onUpdateProject(
              (prev) => updateClipText(prev, clip.id, { backgroundOpacity: pct / 100 }),
              `text-bgop-${clip.id}`,
            )
          }
        />
        {ts.backgroundOpacity > 0 ? (
          <div className="loom-vs-swatch-row">
            <span className="loom-vs-fsub">{isZh ? "底色" : "Box"}</span>
            {["#141518", "#ffffff", "#f0b699", "#c7bedb", "#2563eb"].map((hex) => (
              <button
                key={hex}
                type="button"
                className={`loom-vs-swatch${ts.backgroundColor.toLowerCase() === hex ? " is-active" : ""}`}
                style={{ backgroundColor: hex }}
                onClick={() =>
                  onUpdateProject((prev) => updateClipText(prev, clip.id, { backgroundColor: hex }))
                }
              />
            ))}
          </div>
        ) : null}
      </div>
    </>
  );
}
