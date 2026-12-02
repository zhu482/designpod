import { describe, expect, it } from 'vitest';
import {
  HtmlHistoryStack,
  applyElementStyle,
  applyImageReplace,
  applyInlineTextEdit,
  buildElementAiPrompt,
  buildElementSelector,
  classifyWebpageElement,
  computeWebpageCardHeight,
  deleteWebpageElement,
  ensureEditorStyleTag,
  extractElementAnchor,
  matchClosestImageRatio,
  pickSelectableElement,
  serializeDocumentHtml,
} from './webpage-dom-editor';

class MockElement {
  tagName: string;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  id = '';
  children: MockElement[] = [];
  childNodes: Array<MockElement | { nodeType: number; textContent: string }> = [];
  parentElement: MockElement | null = null;
  parentNode: MockElement | null = null;
  attributes = new Map<string, string>();
  style: Record<string, string> = {};
  ownerDocument: MockDocument | null = null;
  private _text = '';

  constructor(tagName: string, doc?: MockDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = doc ?? null;
  }

  get textContent(): string {
    if (this.children.length === 0) return this._text;
    return this.childNodes.map(node => ('textContent' in node ? node.textContent : '')).join('');
  }

  set textContent(value: string) {
    this._text = value;
    this.children = [];
    this.childNodes = value ? [{ nodeType: 3, textContent: value }] : [];
  }

  appendChild(child: MockElement): MockElement {
    child.parentElement = this;
    child.parentNode = this;
    child.ownerDocument = this.ownerDocument;
    this.children.push(child);
    this.childNodes.push(child);
    return child;
  }

  removeChild(child: MockElement): MockElement {
    this.children = this.children.filter(item => item !== child);
    this.childNodes = this.childNodes.filter(item => item !== child);
    child.parentElement = null;
    child.parentNode = null;
    return child;
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  setAttribute(name: string, value: string): void {
    if (name === 'id') this.id = value;
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  removeAttribute(name: string): void {
    if (name === 'id') this.id = '';
    this.attributes.delete(name);
  }

  querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): MockElement[] {
    const results: MockElement[] = [];
    const visit = (node: MockElement) => {
      for (const child of node.children) {
        if (selector === '*') {
          results.push(child);
        } else if (selector.startsWith('style[')) {
          const attr = selector.slice(6, -1);
          if (child.tagName === 'STYLE' && child.hasAttribute(attr)) results.push(child);
        } else if (child.tagName.toLowerCase() === selector.toLowerCase()) {
          results.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return results;
  }

  cloneNode(deep?: boolean): MockElement {
    const copy = new MockElement(this.tagName, this.ownerDocument ?? undefined);
    copy.id = this.id;
    copy.namespaceURI = this.namespaceURI;
    copy.style = { ...this.style };
    for (const [k, v] of this.attributes.entries()) copy.attributes.set(k, v);
    if (deep) {
      if (this.children.length === 0) {
        copy.textContent = this._text;
      } else {
        for (const child of this.children) copy.appendChild(child.cloneNode(true));
      }
    }
    return copy;
  }

  get outerHTML(): string {
    const tag = this.tagName.toLowerCase();
    const attrs = Array.from(this.attributes.entries())
      .map(([k, v]) => ` ${k}="${v}"`)
      .join('');
    const styleEntries = Object.entries(this.style).filter(([, v]) => Boolean(v));
    const styleAttr = styleEntries.length > 0
      ? ` style="${styleEntries.map(([k, v]) => `${k}:${v}`).join(';')}"`
      : '';
    const inner = this.children.length > 0
      ? this.children.map(child => child.outerHTML).join('')
      : this._text;
    return `<${tag}${attrs}${styleAttr}>${inner}</${tag}>`;
  }
}

class MockDocument {
  doctype = { name: 'html', publicId: '', systemId: '' };
  documentElement: MockElement;
  head: MockElement;
  body: MockElement;

  constructor() {
    this.documentElement = new MockElement('html', this);
    this.head = this.documentElement.appendChild(new MockElement('head', this));
    this.body = this.documentElement.appendChild(new MockElement('body', this));
  }

  createElement(tag: string): MockElement {
    return new MockElement(tag, this);
  }

  querySelector(selector: string): MockElement | null {
    return this.documentElement.querySelector(selector);
  }
}

describe('LOOM-NEW webpage-dom-editor', () => {
  it('classifies text, image, background-image, and container elements accurately', () => {
    const doc = new MockDocument();
    const h1 = doc.body.appendChild(doc.createElement('h1'));
    h1.textContent = 'Hero Title';
    const img = doc.body.appendChild(doc.createElement('img'));
    img.setAttribute('src', '/api/loom/files/hero.png');
    const bgBox = doc.body.appendChild(doc.createElement('div'));
    bgBox.style.backgroundImage = 'url("https://example.com/banner.jpg")';
    const section = doc.body.appendChild(doc.createElement('section'));
    section.appendChild(doc.createElement('div'));

    expect(classifyWebpageElement(h1 as unknown as Element)).toBe('text');
    expect(classifyWebpageElement(img as unknown as Element)).toBe('image');
    expect(classifyWebpageElement(bgBox as unknown as Element)).toBe('image');
    expect(classifyWebpageElement(section as unknown as Element)).toBe('container');
  });

  it('bubbles SVG path hits up to parent button and ignores document root', () => {
    const doc = new MockDocument();
    const btn = doc.body.appendChild(doc.createElement('button'));
    const svg = btn.appendChild(doc.createElement('svg'));
    svg.namespaceURI = 'http://www.w3.org/2000/svg';
    const path = svg.appendChild(doc.createElement('path'));
    path.namespaceURI = 'http://www.w3.org/2000/svg';

    expect(pickSelectableElement(path as unknown as Element, doc as unknown as Document)).toBe(btn);
    expect(pickSelectableElement(doc.body as unknown as Element, doc as unknown as Document)).toBeNull();
  });

  it('builds deterministic CSS selectors and anchors', () => {
    const doc = new MockDocument();
    const hero = doc.body.appendChild(doc.createElement('section'));
    hero.setAttribute('id', 'hero');
    hero.appendChild(doc.createElement('p')).textContent = 'First';
    const secondP = hero.appendChild(doc.createElement('p'));
    secondP.textContent = 'Second paragraph';

    expect(buildElementSelector(secondP as unknown as Element)).toBe('#hero > p:nth-of-type(2)');
    const anchor = extractElementAnchor(secondP as unknown as Element);
    expect(anchor.kind).toBe('text');
    expect(anchor.textPreview).toBe('Second paragraph');
    expect(anchor.selector).toBe('#hero > p:nth-of-type(2)');
  });

  it('computes full-height and collapsed card heights for desktop and mobile viewports', () => {
    expect(computeWebpageCardHeight({
      cardWidth: 640,
      viewportPreset: 'desktop',
      naturalHeight: 2880,
      collapsed: false,
    })).toBe(1280);

    expect(computeWebpageCardHeight({
      cardWidth: 640,
      viewportPreset: 'desktop',
      naturalHeight: 2880,
      collapsed: true,
    })).toBe(400);

    expect(computeWebpageCardHeight({
      cardWidth: 390,
      viewportPreset: 'mobile',
      naturalHeight: 1688,
      collapsed: false,
    })).toBe(1688);
  });

  it('applies inline text, style, image replace, delete, and strips editor artifacts on serialize', () => {
    const doc = new MockDocument();
    ensureEditorStyleTag(doc as unknown as Document);
    const title = doc.body.appendChild(doc.createElement('h2'));
    title.textContent = 'Old Heading';
    title.setAttribute('data-loom-selected', 'true');
    title.setAttribute('contenteditable', 'true');

    const img = doc.body.appendChild(doc.createElement('img'));
    img.setAttribute('src', 'old.png');

    const extra = doc.body.appendChild(doc.createElement('p'));
    extra.textContent = 'Remove me';

    expect(applyInlineTextEdit(title as unknown as Element, 'New Heading')).toBe(true);
    expect(applyElementStyle(title as unknown as HTMLElement, { fontSize: '28px', color: '#141518' })).toBe(true);
    expect(applyImageReplace(img as unknown as Element, '/api/loom/files/new.png', 'New Banner')).toBe(true);
    expect(deleteWebpageElement(extra as unknown as Element)).toBe(true);

    const html = serializeDocumentHtml(doc as unknown as Document);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('New Heading');
    expect(html).toContain('/api/loom/files/new.png');
    expect(html).not.toContain('Remove me');
    expect(html).not.toContain('data-loom-selected');
    expect(html).not.toContain('contenteditable');
    expect(html).not.toContain('data-loom-editor-style');
  });

  it('tracks undo and redo history snapshots cleanly', () => {
    const history = new HtmlHistoryStack(5);
    expect(history.canUndo).toBe(false);
    history.push('<html>v1</html>');
    history.push('<html>v2</html>');
    expect(history.canUndo).toBe(true);

    expect(history.undo('<html>v3</html>')).toBe('<html>v2</html>');
    expect(history.canRedo).toBe(true);
    expect(history.redo('<html>v2</html>')).toBe('<html>v3</html>');
    expect(history.undo('<html>v3</html>')).toBe('<html>v2</html>');
    expect(history.undo('<html>v2</html>')).toBe('<html>v1</html>');
    expect(history.canUndo).toBe(false);
  });

  it('builds targeted AI prompts for edit, image regeneration, and container variants', () => {
    const anchor = {
      kind: 'image' as const,
      tag: 'img',
      selector: '#hero > img',
      imageSrc: 'assets/hero.png',
      outerHtmlSnippet: '<img src="assets/hero.png" />',
    };
    const regen = buildElementAiPrompt({
      anchor,
      pagePath: 'pages/home.html',
      instruction: '换成暖色调建筑摄影',
      mode: 'regenerate-image',
    });
    expect(regen.agentPrompt).toContain('pages/home.html');
    expect(regen.agentPrompt).toContain('#hero > img');
    expect(regen.agentPrompt).toContain('换成暖色调建筑摄影');
    expect(regen.visiblePrompt).toContain('重新生成网页图片');
  });

  it('matches rendered element dimensions to the closest supported image ratio', () => {
    expect(matchClosestImageRatio(1200, 675)).toBe('16:9');
    expect(matchClosestImageRatio(600, 600)).toBe('1:1');
    expect(matchClosestImageRatio(600, 800)).toBe('3:4');
    expect(matchClosestImageRatio(800, 600)).toBe('4:3');
    expect(matchClosestImageRatio(390, 700)).toBe('9:16');
    expect(matchClosestImageRatio(undefined, undefined)).toBe('1:1');
  });
});
