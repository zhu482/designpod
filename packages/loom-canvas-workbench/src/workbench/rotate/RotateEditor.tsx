'use client';

import React from 'react';
import { createPortal } from 'react-dom';
import { Button, Input } from '@designpod/canvas-components';
import {
  Check,
  FlipHorizontal2,
  FlipVertical2,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react';
import { useCanvasLocale } from '../../platform/canvas-locale';
import { rotateCopy } from '../../locales/rotate-copy';
import { CanvasSelectionItem } from '../CanvasSelectionItem';
import { useCropPanelPosition } from '../crop/useCropPanelPosition';
import { exportRotatedImage, RotateExportError } from './export-rotate';
import {
  computePointerDeltaAngle,
  computeRotateOutputMetrics,
  formatAngle,
  isIdentityRotate,
  normalizeAngle,
  snapAngle,
  type InitialRotateDrag,
  type RotateCorner,
  type RotateFramingMode,
} from './rotate-geometry';
import styles from './RotateEditor.module.css';

export type RotateEditorProps = {
  src: string;
  name: string;
  naturalWidth: number;
  naturalHeight: number;
  displayWidth: number;
  displayHeight: number;
  busy?: boolean;
  initialDrag?: InitialRotateDrag | null;
  onCancel: () => void;
  onCommit: (file: File, meta: { width: number; height: number }) => boolean | void | Promise<boolean | void>;
};

const CORNERS: readonly RotateCorner[] = ['nw', 'ne', 'sw', 'se'];
const validDim = (value: number, fallback: number) =>
  Number.isFinite(value) && value > 0
    ? value
    : Number.isFinite(fallback) && fallback > 0
      ? fallback
      : 1;

/** Source change begins a fresh rotate session rather than carrying stale angles across images. */
export default function RotateEditor(props: RotateEditorProps) {
  return <RotateSession key={`${props.src}:${props.naturalWidth}:${props.naturalHeight}`} {...props} />;
}

type DragSession = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  centerX: number;
  centerY: number;
  startAngle: number;
};

function RotateSession({
  src,
  name,
  naturalWidth,
  naturalHeight,
  displayWidth,
  displayHeight,
  busy,
  initialDrag,
  onCancel,
  onCommit,
}: RotateEditorProps) {
  const copy = rotateCopy(useCanvasLocale());
  const [bounds, setBounds] = React.useState(() => ({
    width: validDim(naturalWidth, displayWidth),
    height: validDim(naturalHeight, displayHeight),
  }));
  const [angle, setAngle] = React.useState(0);
  const [flipX, setFlipX] = React.useState(false);
  const [flipY, setFlipY] = React.useState(false);
  const [framing, setFraming] = React.useState<RotateFramingMode>('contain');
  const [dragging, setDragging] = React.useState(Boolean(initialDrag));
  const [snapped, setSnapped] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [sourceReady, setSourceReady] = React.useState(false);
  const [imageAttempt, setImageAttempt] = React.useState(0);
  const [error, setError] = React.useState('');

  const saving = Boolean(busy || pending);
  const locked = saving || !sourceReady;
  const transform = React.useMemo(() => ({ angle, flipX, flipY, framing }), [angle, flipX, flipY, framing]);
  const identity = isIdentityRotate(transform);

  const root = React.useRef<HTMLDivElement>(null);
  const panel = React.useRef<HTMLElement>(null);
  const submitting = React.useRef(false);
  const controller = React.useRef(new AbortController());
  const dragRef = React.useRef<DragSession | null>(
    initialDrag
      ? {
          pointerId: initialDrag.pointerId,
          startClientX: initialDrag.clientX,
          startClientY: initialDrag.clientY,
          centerX: initialDrag.centerX,
          centerY: initialDrag.centerY,
          startAngle: 0,
        }
      : null,
  );
  const position = useCropPanelPosition(root, panel);

  React.useEffect(() => {
    const session = new AbortController();
    controller.current = session;
    const previous = document.activeElement as HTMLElement | null;
    const canvas = root.current?.closest<HTMLElement>('.xy-flow-host');
    if (!initialDrag) panel.current?.focus({ preventScroll: true });
    return () => {
      session.abort();
      if (previous?.isConnected && previous !== document.body && previous !== document.documentElement) {
        previous.focus({ preventScroll: true });
      } else {
        canvas?.focus({ preventScroll: true });
      }
    };
  }, [initialDrag]);

  React.useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || saving) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      onCancel();
    };
    window.addEventListener('keydown', onGlobalKeyDown, true);
    return () => window.removeEventListener('keydown', onGlobalKeyDown, true);
  }, [onCancel, saving]);

  // Global pointer tracking handles both handed-off outer-corner drags and internal corner drags cleanly.
  React.useEffect(() => {
    if (!dragging) return;
    const handleMove = (event: PointerEvent) => {
      const active = dragRef.current;
      if (!active || active.pointerId !== event.pointerId) return;
      const delta = computePointerDeltaAngle(
        { x: active.centerX, y: active.centerY },
        { x: active.startClientX, y: active.startClientY },
        { x: event.clientX, y: event.clientY },
      );
      const next = snapAngle(active.startAngle + delta, { shiftKey: event.shiftKey });
      setAngle(next.angle);
      setSnapped(next.snapped);
      setError('');
    };
    const handleUp = (event: PointerEvent) => {
      if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
      dragRef.current = null;
      setDragging(false);
      panel.current?.focus({ preventScroll: true });
    };
    const handleCancel = (event: PointerEvent) => {
      const active = dragRef.current;
      if (!active || active.pointerId !== event.pointerId) return;
      setAngle(active.startAngle);
      dragRef.current = null;
      setDragging(false);
      setSnapped(false);
    };
    window.addEventListener('pointermove', handleMove, true);
    window.addEventListener('pointerup', handleUp, true);
    window.addEventListener('pointercancel', handleCancel, true);
    return () => {
      window.removeEventListener('pointermove', handleMove, true);
      window.removeEventListener('pointerup', handleUp, true);
      window.removeEventListener('pointercancel', handleCancel, true);
    };
  }, [dragging]);

  function startCornerDrag(event: React.PointerEvent<HTMLElement>) {
    event.stopPropagation();
    if (locked || event.button !== 0 || dragRef.current) return;
    event.preventDefault();
    const box = root.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      centerX: box.left + box.width / 2,
      centerY: box.top + box.height / 2,
      startAngle: angle,
    };
    setDragging(true);
    setSnapped(false);
  }

  function resetAll() {
    if (locked) return;
    setAngle(0);
    setFlipX(false);
    setFlipY(false);
    setFraming('contain');
    setSnapped(false);
    setError('');
  }

  function handleKeyDown(event: React.KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Escape' && !saving) {
      event.preventDefault();
      onCancel();
      return;
    }
    if (event.key === 'Enter' && !locked && !identity && event.target === event.currentTarget) {
      event.preventDefault();
      void save();
    }
  }

  async function save() {
    if (locked || identity || submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError('');
    const signal = controller.current.signal;
    try {
      const output = await exportRotatedImage(src, name, transform, bounds, signal);
      if (signal.aborted) return;
      if ((await onCommit(output.file, output.meta)) === false) {
        throw new Error('Rotate save rejected');
      }
    } catch (reason) {
      if (!signal.aborted) {
        setError(reason instanceof RotateExportError && reason.stage === 'load' ? copy.loadFailed : copy.saveFailed);
      }
    } finally {
      submitting.current = false;
      if (!signal.aborted) setPending(false);
    }
  }

  const frameWidth = validDim(displayWidth, bounds.width);
  const frameHeight = validDim(displayHeight, bounds.height);
  const baseScale = Math.min(frameWidth / bounds.width, frameHeight / bounds.height);
  const baseW = bounds.width * baseScale;
  const baseH = bounds.height * baseScale;
  const metrics = computeRotateOutputMetrics(bounds.width, bounds.height, angle, framing);

  const rad = (angle * Math.PI) / 180;
  const rotW = baseW * Math.abs(Math.cos(rad)) + baseH * Math.abs(Math.sin(rad));
  const rotH = baseW * Math.abs(Math.sin(rad)) + baseH * Math.abs(Math.cos(rad));
  const containFitScale = rotW > 0 && rotH > 0 ? Math.min(1, frameWidth / rotW, frameHeight / rotH) : 1;
  const containBoxW = baseW * containFitScale;
  const containBoxH = baseH * containFitScale;

  const clipScale = Math.min(frameWidth / metrics.width, frameHeight / metrics.height);
  const clipW = metrics.width * clipScale;
  const clipH = metrics.height * clipScale;
  const fillImgW = bounds.width * clipScale;
  const fillImgH = bounds.height * clipScale;
  const fillOverlayW = Math.min(frameWidth, fillImgW * metrics.fillScale);
  const fillOverlayH = Math.min(frameHeight, fillImgH * metrics.fillScale);

  const flipCss = `scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})`;

  return (
    <div
      data-rotate-editor
      className={`${styles.surface} nodrag nopan nowheel`}
      onPointerDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onWheel={e => e.stopPropagation()}
      onKeyDown={handleKeyDown}
    >
      <div ref={root} className={styles.stage}>
        <div
          className={styles.frameOutline}
          style={{ width: `${baseW}px`, height: `${baseH}px` }}
          aria-hidden="true"
        />

        {framing === 'contain' ? (
          <div
            className={styles.box}
            style={{
              width: `${containBoxW}px`,
              height: `${containBoxH}px`,
              transform: `translate(-50%, -50%) rotate(${angle}deg)`,
            }}
          >
            <img
              key={imageAttempt}
              className={styles.preview}
              src={src}
              alt=""
              draggable={false}
              style={{ transform: flipCss }}
              onError={() => setError(copy.loadFailed)}
              onLoad={event => {
                const img = event.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  if (img.naturalWidth !== bounds.width || img.naturalHeight !== bounds.height) {
                    setBounds({ width: img.naturalWidth, height: img.naturalHeight });
                  }
                  setSourceReady(true);
                  setError('');
                }
              }}
            />
            {CORNERS.map(corner => (
              <button
                key={corner}
                type="button"
                className={styles.handle}
                data-corner={corner}
                aria-label={copy[corner]}
                disabled={locked}
                onPointerDown={startCornerDrag}
              />
            ))}
          </div>
        ) : (
          <>
            <div
              className={styles.fillFrame}
              style={{ width: `${clipW}px`, height: `${clipH}px` }}
            >
              <img
                key={imageAttempt}
                className={styles.fillPreview}
                src={src}
                alt=""
                draggable={false}
                style={{
                  width: `${fillImgW}px`,
                  height: `${fillImgH}px`,
                  transform: `translate(-50%, -50%) scale(${metrics.fillScale}) rotate(${angle}deg) ${flipCss}`,
                }}
                onError={() => setError(copy.loadFailed)}
                onLoad={event => {
                  const img = event.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    if (img.naturalWidth !== bounds.width || img.naturalHeight !== bounds.height) {
                      setBounds({ width: img.naturalWidth, height: img.naturalHeight });
                    }
                    setSourceReady(true);
                    setError('');
                  }
                }}
              />
            </div>
            <div
              className={`${styles.box} ${styles.isOverlay}`}
              style={{
                width: `${fillOverlayW}px`,
                height: `${fillOverlayH}px`,
                transform: `translate(-50%, -50%) rotate(${angle}deg)`,
              }}
            >
              {CORNERS.map(corner => (
                <button
                  key={corner}
                  type="button"
                  className={styles.handle}
                  data-corner={corner}
                  aria-label={copy[corner]}
                  disabled={locked}
                  onPointerDown={startCornerDrag}
                />
              ))}
            </div>
          </>
        )}

        {(dragging && snapped) && (
          <div className={styles.guides} aria-hidden="true">
            <span className={styles.guideH} />
            <span className={styles.guideV} />
          </div>
        )}

        <span
          className={`${styles.badge} ${dragging || snapped ? styles.isSnapped : ''}`}
          aria-live="polite"
        >
          {formatAngle(angle)}
        </span>
      </div>

      {typeof document !== 'undefined' &&
        createPortal(
          <section
            ref={panel}
            role="dialog"
            aria-modal="false"
            aria-label={copy.title}
            tabIndex={-1}
            className={`canvas-workbench canvas-workbench-portal ${styles.panel} nodrag nopan nowheel`}
            style={position}
            aria-busy={locked}
            onPointerDown={e => e.stopPropagation()}
            onKeyDown={handleKeyDown}
          >
            <header className={styles.header}>
              <span>
                <RotateCw size={16} aria-hidden="true" />
                <strong>{copy.title}</strong>
              </span>
              <div>
                <Button
                  variant="ghost"
                  size="icon"
                  className={styles.iconButton}
                  aria-label={copy.reset}
                  title={copy.reset}
                  disabled={locked || identity}
                  onClick={resetAll}
                >
                  <RotateCcw size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={styles.iconButton}
                  aria-label={copy.cancel}
                  disabled={saving}
                  onClick={onCancel}
                >
                  <X size={16} />
                </Button>
              </div>
            </header>

            <div className={styles.body}>
              <div className={styles.sectionLabel}>
                <span>{copy.angle}</span>
                <span>{metrics.width} × {metrics.height} px</span>
              </div>

              <div className={styles.angleRow}>
                <AngleInput
                  label={copy.angle}
                  value={angle}
                  disabled={locked}
                  onChange={next => {
                    setAngle(normalizeAngle(next));
                    setSnapped(false);
                    setError('');
                  }}
                />
                <span className={styles.sizePill}>{formatAngle(angle)}</span>
              </div>

              <div className={styles.sliderWrap}>
                <input
                  type="range"
                  className={styles.slider}
                  aria-label={copy.angle}
                  min={-180}
                  max={180}
                  step={0.5}
                  value={angle === 180 ? 180 : angle}
                  disabled={locked}
                  onChange={event => {
                    const raw = Number(event.currentTarget.value);
                    const snappedZero = Math.abs(raw) <= 1.5 ? 0 : normalizeAngle(raw);
                    setAngle(snappedZero);
                    setSnapped(snappedZero === 0 || Math.abs(snappedZero % 90) < 0.05);
                    setError('');
                  }}
                />
                <div className={styles.ticks}>
                  <span>-180°</span>
                  <span>-90°</span>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      setAngle(0);
                      setSnapped(true);
                    }}
                  >
                    0°
                  </button>
                  <span>90°</span>
                  <span>180°</span>
                </div>
              </div>

              <div className={styles.sectionLabel}>
                <span>{copy.quickActions}</span>
              </div>
              <div className={styles.actionsGrid}>
                <button
                  type="button"
                  className={styles.quickBtn}
                  aria-label={copy.rotateLeft90}
                  disabled={locked}
                  onClick={() => {
                    setAngle(current => normalizeAngle(current - 90));
                    setSnapped(true);
                    setError('');
                  }}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                  <span>-90°</span>
                </button>
                <button
                  type="button"
                  className={styles.quickBtn}
                  aria-label={copy.rotateRight90}
                  disabled={locked}
                  onClick={() => {
                    setAngle(current => normalizeAngle(current + 90));
                    setSnapped(true);
                    setError('');
                  }}
                >
                  <RotateCw size={15} aria-hidden="true" />
                  <span>+90°</span>
                </button>
                <button
                  type="button"
                  className={styles.quickBtn}
                  aria-label={copy.flipHorizontal}
                  aria-pressed={flipX}
                  disabled={locked}
                  onClick={() => {
                    setFlipX(value => !value);
                    setError('');
                  }}
                >
                  <FlipHorizontal2 size={15} aria-hidden="true" />
                  <span>{copy.flipHorizontal.slice(0, 2)}</span>
                </button>
                <button
                  type="button"
                  className={styles.quickBtn}
                  aria-label={copy.flipVertical}
                  aria-pressed={flipY}
                  disabled={locked}
                  onClick={() => {
                    setFlipY(value => !value);
                    setError('');
                  }}
                >
                  <FlipVertical2 size={15} aria-hidden="true" />
                  <span>{copy.flipVertical.slice(0, 2)}</span>
                </button>
              </div>

              <div className={styles.sectionLabel}>
                <span>{copy.framing}</span>
              </div>
              <div className={styles.modes}>
                {(
                  [
                    { id: 'contain', label: copy.framingContain },
                    { id: 'fill', label: copy.framingFill },
                  ] as const
                ).map(item => (
                  <CanvasSelectionItem
                    key={item.id}
                    className={styles.mode}
                    selected={framing === item.id}
                    disabled={locked}
                    onClick={() => {
                      setFraming(item.id);
                      setError('');
                    }}
                  >
                    {item.label}
                  </CanvasSelectionItem>
                ))}
              </div>

              <p className={styles.hint}>{copy.hint}</p>
              {error && (
                <p role="alert" className={styles.error}>
                  {error}
                </p>
              )}
              {!sourceReady && error && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setError('');
                    setImageAttempt(value => value + 1);
                  }}
                >
                  {copy.retry}
                </Button>
              )}
            </div>

            <footer className={styles.footer}>
              <Button variant="ghost" className={styles.cancel} disabled={saving} onClick={onCancel}>
                {copy.cancel}
              </Button>
              <Button
                variant="primary"
                className={styles.apply}
                disabled={locked || identity}
                onClick={() => {
                  void save();
                }}
              >
                {!locked && !identity && <Check size={14} aria-hidden="true" />}
                {saving ? copy.processing : !sourceReady ? copy.loading : copy.apply}
              </Button>
            </footer>
          </section>,
          document.body,
        )}
    </div>
  );
}

function AngleInput({
  value,
  label,
  disabled,
  onChange,
}: {
  value: number;
  label: string;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const formatted = Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, '');
  const [draft, setDraft] = React.useState(formatted);
  React.useEffect(() => setDraft(formatted), [formatted]);

  const commit = () => {
    const next = Number(draft.replace(/°/g, '').trim());
    if (Number.isFinite(next)) onChange(normalizeAngle(next));
    else setDraft(formatted);
  };

  return (
    <label className={styles.field}>
      <Input
        aria-label={label}
        value={draft}
        inputMode="decimal"
        disabled={disabled}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
            event.currentTarget.blur();
            return;
          }
          if (event.key === 'Escape') {
            setDraft(formatted);
            return;
          }
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            const delta = (event.shiftKey ? 15 : 1) * (event.key === 'ArrowUp' ? 1 : -1);
            onChange(normalizeAngle(value + delta));
          }
        }}
      />
      <span aria-hidden="true">°</span>
    </label>
  );
}
