'use client';

import React from 'react';
import { Play } from 'lucide-react';
import { Button } from '@designpod/canvas-components';
import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { rc } from '../locales/result-card';
import type {
  ArtifactDescriptor,
  JsonValue,
  ResultRenderer,
} from '@designpod/canvas-contracts';
import { projectFileUrl } from '../platform/api-base';
import { CanvasGeneratingWave } from './CanvasGeneratingWave';

export type ResultCardAction = {
  id: string;
  label: string;
  primary?: boolean;
  disabled?: boolean;
  onInvoke: () => void;
};

export type ResultCardProps = {
  artifact: ArtifactDescriptor;
  actions?: ResultCardAction[];
  onOpen: (event: React.MouseEvent<HTMLElement>) => void;
  /** Some canvas nodes use the preview as an in-card mode switch and own their actions outside. */
  showFooter?: boolean;
  /** Canvas text already has a node label; its reading surface needs only the document. */
  showHeader?: boolean;
  openLabel?: string;
  /** 画布上的本地草稿还未发布为真实产物时，可以覆盖默认的状态文案。 */
  statusLabel?: string;
};

type PreviewProps = {
  artifact: ArtifactDescriptor;
};

type ResultPreviewRenderer = (props: PreviewProps) => React.ReactNode;

const rendererLabels: Record<ResultRenderer, string> = {
  document: rc().document,
  image: rc().image,
  video: rc().video,
  html: rc().html,
  audio: rc().audio,
  file: rc().file,
  code: rc().code,
  structured: rc().structured,
};

function record(value: JsonValue | undefined): Record<string, JsonValue> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function text(value: JsonValue | undefined): string {
  return typeof value === 'string' ? value : '';
}

const MAX_MARKDOWN_HTML_CACHE = 120;
const markdownHtmlCache = new Map<string, string>();

const SAFE_CARD_COLOR_RE = /^(?:#[0-9a-f]{3,8}|rgba?\(\s*[\d.,\s/%]+\)|hsla?\(\s*[\d.,\s/%deg]+\)|[a-z]{3,24})$/i;

function sanitizeCardCssColor(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const affineVar = /^var\(\s*--affine-text-highlight-(?:foreground-)?([a-z]+)(?:\s*,\s*([^)]+))?\)$/i.exec(trimmed);
  if (affineVar) {
    if (affineVar[2] && SAFE_CARD_COLOR_RE.test(affineVar[2].trim())) return affineVar[2].trim();
    const key = affineVar[1]?.toLowerCase() ?? '';
    const map: Record<string, string> = {
      red: '#c62222',
      orange: '#d34f0b',
      yellow: '#b67c04',
      green: '#149343',
      teal: '#0782a0',
      blue: '#2159d3',
      purple: '#842ed3',
      grey: '#6b7280',
    };
    return map[key] ?? '';
  }
  const genericVar = /^var\(\s*--[a-z0-9_-]+\s*,\s*([^)]+)\)$/i.exec(trimmed);
  if (genericVar?.[1] && SAFE_CARD_COLOR_RE.test(genericVar[1].trim())) {
    return genericVar[1].trim();
  }
  return SAFE_CARD_COLOR_RE.test(trimmed) ? trimmed : '';
}

function buildSafeSpanStyle(styleAttr: string): string {
  const parts: string[] = [];
  for (const decl of styleAttr.split(';')) {
    const colon = decl.indexOf(':');
    if (colon < 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = sanitizeCardCssColor(decl.slice(colon + 1));
    if (!val) continue;
    if (prop === 'color') parts.push(`color:${val}`);
    else if (prop === 'background-color' || prop === 'background') parts.push(`background-color:${val}`);
  }
  return parts.join(';');
}

export function renderCachedMarkdownHtml(markdown: string): string {
  const cached = markdownHtmlCache.get(markdown);
  if (cached !== undefined) {
    markdownHtmlCache.delete(markdown);
    markdownHtmlCache.set(markdown, cached);
    return cached;
  }

  const restorations = new Map<string, string>();
  let tokenSeq = 0;
  const reserve = (htmlTag: string): string => {
    const key = `LOOMRCHTM${tokenSeq}TOKEN`;
    tokenSeq += 1;
    restorations.set(key, htmlTag);
    return key;
  };

  const codeSegments: string[] = [];
  const maskCode = (src: string): string =>
    src
      .replace(/```[\s\S]*?```/g, (m) => {
        const key = `LOOMCODEBLK${codeSegments.length}END`;
        codeSegments.push(m);
        return key;
      })
      .replace(/`[^`\n]+`/g, (m) => {
        const key = `LOOMCODEBLK${codeSegments.length}END`;
        codeSegments.push(m);
        return key;
      });

  let prepared = maskCode(
    markdown
      .replace(/<!--\s*loom-(?:db|img):[\s\S]*?-->/gi, '')
      .replace(/<br\s*\/?>/gi, '\n\n'),
  )
    // Render loom-doc:// pills cleanly instead of broken protocol anchors
    .replace(/\[([^\]]+)\]\(loom-doc:\/\/[^)\s]+(?:\s+["'][^"']*["'])?\)/gi, (_m, label: string) => {
      const open = reserve('<span class="loom-card-doc-pill">');
      const close = reserve('</span>');
      return `${open}${label}${close}`;
    })
    // Extract safe inline formatting tags while keeping allowDangerousHtml=false
    .replace(/<span\s+style\s*=\s*(?:"([^"]*)"|'([^']*)')\s*>/gi, (m, d1: string | undefined, d2: string | undefined) => {
      const safe = buildSafeSpanStyle(d1 ?? d2 ?? '');
      return safe ? reserve(`<span style="${safe}">`) : m;
    })
    .replace(/<\/span>/gi, () => reserve('</span>'))
    .replace(/<font\s+color\s*=\s*(?:"([^"]*)"|'([^']*)')\s*>/gi, (m, d1: string | undefined, d2: string | undefined) => {
      const safe = sanitizeCardCssColor(d1 ?? d2 ?? '');
      return safe ? reserve(`<span style="color:${safe}">`) : m;
    })
    .replace(/<\/font>/gi, () => reserve('</span>'))
    .replace(/<u>/gi, () => reserve('<u>'))
    .replace(/<\/u>/gi, () => reserve('</u>'))
    .replace(/<(p|h[1-6])\s+align\s*=\s*(?:"(left|center|right)"|'(left|center|right)')\s*>/gi, (_m, tag: string, a1: string | undefined, a2: string | undefined) => {
      const align = (a1 ?? a2 ?? 'left').toLowerCase();
      const safeTag = tag.toLowerCase();
      return reserve(`<${safeTag} style="text-align:${align}">`);
    })
    .replace(/<\/(p|h[1-6])>/gi, (_m, tag: string) => reserve(`</${tag.toLowerCase()}>`))
    .replace(/<mark>/gi, () => reserve('<mark style="background-color:#fef3c7;border-radius:3px;padding:0 2px">'))
    .replace(/<\/mark>/gi, () => reserve('</mark>'));

  if (codeSegments.length > 0) {
    prepared = prepared.replace(/LOOMCODEBLK(\d+)END/g, (_m, idx: string) => codeSegments[Number(idx)] ?? '');
  }

  let html = micromark(prepared, {
    extensions: [gfm()],
    htmlExtensions: [gfmHtml()],
  });

  if (restorations.size > 0) {
    html = html.replace(/LOOMRCHTM\d+TOKEN/g, (token) => restorations.get(token) ?? token);
  }

  if (markdownHtmlCache.size >= MAX_MARKDOWN_HTML_CACHE) {
    const oldest = markdownHtmlCache.keys().next();
    if (!oldest.done) markdownHtmlCache.delete(oldest.value);
  }
  markdownHtmlCache.set(markdown, html);
  return html;
}

const DocumentPreview = React.memo(function DocumentPreview({ artifact }: PreviewProps) {
  const preview = record(artifact.preview);
  const markdown = text(preview.markdown);
  const sections = Array.isArray(preview.sections) ? preview.sections : [];
  const compiledHtml = React.useMemo(
    () => (markdown ? renderCachedMarkdownHtml(markdown) : ''),
    [markdown],
  );
  if (markdown) {
    return (
      <div
        className="article-document article-markdown"
        dangerouslySetInnerHTML={{ __html: compiledHtml }}
      />
    );
  }
  return (
    <div className="article-document">
      {text(preview.recipient) && (
        <div className="article-document-recipient">
          <span>{rc().recipients}</span>
          <strong>{text(preview.recipient)}</strong>
        </div>
      )}
      {text(preview.background) && <p className="article-background">{text(preview.background)}</p>}
      {sections.length > 0 && (
        <div className="article-sections">
          {sections.slice(0, 3).flatMap((value, index) => {
            const section = record(value);
            const body = text(section.body);
            if (!body && !text(section.heading)) return [];
            return (
              <section key={`${text(section.heading) || 'section'}-${index}`}>
                <h4>{text(section.heading) || rc().sectionN(index + 1)}</h4>
                {body && <p>{body}</p>}
              </section>
            );
          })}
        </div>
      )}
      {!text(preview.background) && sections.length === 0 && artifact.summary && (
        <p className="article-background">{artifact.summary}</p>
      )}
    </div>
  );
});

const documentPreview: ResultPreviewRenderer = ({ artifact }) => <DocumentPreview artifact={artifact} />;

function previewSource(artifact: ArtifactDescriptor): string {
  if (artifact.thumbnail?.url) return artifact.thumbnail.url;
  if (artifact.thumbnail?.path) return projectFileUrl(artifact.thumbnail.path);
  if (artifact.resource.kind === 'project-file' && artifact.renderer === 'image') {
    return projectFileUrl(artifact.resource.path);
  }
  return '';
}

const mediaPreview: ResultPreviewRenderer = ({ artifact }) => {
  const src = previewSource(artifact);
  const isVideo = artifact.renderer === 'video';
  return (
    <div className={`result-card-media result-card-media--${artifact.renderer}`}>
      {src ? (
        <img src={src} alt="" draggable={false} />
      ) : (
        <div className="result-card-media-placeholder">
          <strong>{artifact.title}</strong>
          {artifact.summary && <span>{artifact.summary}</span>}
        </div>
      )}
      {isVideo && <span className="result-card-play" aria-hidden="true"><Play size={14} fill="currentColor" strokeWidth={1.75} /></span>}
    </div>
  );
};

const summaryPreview: ResultPreviewRenderer = ({ artifact }) => (
  <div className="result-card-summary-preview">
    <strong>{artifact.title}</strong>
    {artifact.summary && <p>{artifact.summary}</p>}
  </div>
);

const rendererRegistry = new Map<ResultRenderer, ResultPreviewRenderer>([
  ['document', documentPreview],
  ['image', mediaPreview],
  ['video', mediaPreview],
  ['html', mediaPreview],
  ['audio', summaryPreview],
  ['file', summaryPreview],
  ['code', summaryPreview],
  ['structured', summaryPreview],
]);

export const ResultCard = React.memo(function ResultCard({ artifact, actions = [], onOpen, showFooter = true, showHeader = true, openLabel = rc().openDetails, statusLabel }: ResultCardProps) {
  const Preview = rendererRegistry.get(artifact.renderer) ?? summaryPreview;
  const generating = artifact.status === 'generating';
  const previewRecord = record(artifact.preview);
  const hasExistingContent = Boolean(
    text(previewRecord.markdown).trim() ||
    text(previewRecord.background).trim() ||
    (Array.isArray(previewRecord.sections) && previewRecord.sections.length > 0) ||
    artifact.summary?.trim() ||
    artifact.thumbnail?.url ||
    artifact.thumbnail?.path ||
    (artifact.resource.kind === 'project-file' && Boolean(artifact.resource.path)),
  );
  const pointerDownPosRef = React.useRef<{ x: number; y: number } | null>(null);

  const previewNode = artifact.renderer === 'audio' && artifact.resource.kind === 'project-file' ? (
    <div className="result-card-summary-preview nodrag nopan nowheel" onPointerDown={event => event.stopPropagation()}>
      <audio controls preload="metadata" src={projectFileUrl(artifact.resource.path)} aria-label={artifact.title} style={{ width: '100%' }} />
    </div>
  ) : artifact.renderer === 'document' ? (
    <div
      role="button"
      tabIndex={0}
      className="result-card-open"
      title={openLabel}
      aria-label={openLabel}
      onPointerDown={event => {
        pointerDownPosRef.current = { x: event.clientX, y: event.clientY };
      }}
      onClick={event => {
        const down = pointerDownPosRef.current;
        pointerDownPosRef.current = null;
        if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        onOpen(event);
      }}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(event as unknown as React.MouseEvent<HTMLElement>);
        }
      }}
    >
      <Preview artifact={artifact} />
    </div>
  ) : (
    <Button
      variant="ghost"
      className="result-card-open"
      title={openLabel}
      aria-label={openLabel}
      onPointerDown={event => {
        pointerDownPosRef.current = { x: event.clientX, y: event.clientY };
      }}
      onClick={event => {
        const down = pointerDownPosRef.current;
        pointerDownPosRef.current = null;
        if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        onOpen(event);
      }}
    >
      <Preview artifact={artifact} />
    </Button>
  );

  return (
    <div className="node-inner result-card-inner">
      {showHeader && <div className="node-drag-surface">
        <div className="node-title-row">
          <h2>{artifact.title}</h2>
          <span className="result-card-meta">
            {rendererLabels[artifact.renderer]} ·{' '}
            <span className={`result-card-status is-${artifact.status}`}>
              {statusLabel ?? (generating ? rc().generating : artifact.status === 'failed' ? rc().failed : rc().complete)}
            </span>
          </span>
        </div>
        {artifact.summary && <p className="canvas-result-summary">{artifact.summary}</p>}
      </div>}

      {generating && !hasExistingContent ? (
        <div className="canvas-result-loading-wave-shell">
          <CanvasGeneratingWave variant="create" label={rc().generatingTitle(artifact.title)} />
        </div>
      ) : generating ? (
        <div className="canvas-result-revise-shell">
          {previewNode}
          <CanvasGeneratingWave variant="revise" label={rc().generatingTitle(artifact.title)} />
        </div>
      ) : previewNode}

      {showFooter && <div className="article-review-footer nodrag nopan">
        <span title={artifact.resource.kind === 'project-file' ? artifact.resource.path : undefined}>
          {artifact.resource.kind === 'project-file'
            ? artifact.resource.path
            : rc().liveArtifact(artifact.resource.artifactId)}
        </span>
        <div>
          {actions.map(action => (
            <Button
              key={action.id}
              variant={action.primary ? 'primary' : 'ghost'}
              className={action.primary ? undefined : 'is-secondary'}
              disabled={action.disabled}
              onClick={event => {
                event.stopPropagation();
                action.onInvoke();
              }}
            >
              {action.label}
            </Button>
          ))}
          <Button variant="ghost" onClick={onOpen}>{rc().openDetails}</Button>
        </div>
      </div>}
    </div>
  );
});
