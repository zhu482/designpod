export type ImportableCanvasModality = 'image' | 'video' | 'page' | 'text';

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v']);
const PAGE_EXTS = new Set(['html', 'htm']);
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PLAIN_TEXT_EXTS = new Set(['md', 'markdown', 'txt', 'log']);
const CODE_EXT_TO_LANG: Record<string, string> = {
  ts: 'ts',
  tsx: 'tsx',
  js: 'js',
  jsx: 'jsx',
  py: 'python',
  css: 'css',
  sql: 'sql',
  yaml: 'yaml',
  yml: 'yaml',
  xml: 'xml',
};

function fileExt(fileName: string): string {
  const clean = fileName.split('?')[0]?.split('#')[0] ?? '';
  const dot = clean.lastIndexOf('.');
  return dot > 0 && dot < clean.length - 1 ? clean.slice(dot + 1).toLowerCase() : '';
}

export function classifyImportableFile(
  mimeType: string,
  fileName: string,
): ImportableCanvasModality | null {
  const mime = (mimeType || '').toLowerCase().split(';')[0]?.trim() ?? '';
  const ext = fileExt(fileName);

  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) return 'image';
  if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) return 'video';
  if (mime === 'text/html' || PAGE_EXTS.has(ext)) return 'page';
  if (
    mime === 'text/markdown' ||
    mime === 'text/plain' ||
    mime === 'text/csv' ||
    mime === 'text/tab-separated-values' ||
    mime === 'application/json' ||
    mime === DOCX_MIME ||
    ext === 'docx' ||
    ext === 'csv' ||
    ext === 'tsv' ||
    ext === 'json' ||
    PLAIN_TEXT_EXTS.has(ext) ||
    Boolean(CODE_EXT_TO_LANG[ext])
  ) {
    return 'text';
  }
  return null;
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([new Uint8Array(compressed)])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

async function extractZipEntryBytes(
  zipBytes: Uint8Array,
  targetPath: string,
): Promise<Uint8Array | null> {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  // Prefer Central Directory (EOCD signature 0x06054b50) so data-descriptor entries still work cleanly.
  let eocdOffset = -1;
  const minSearch = Math.max(0, zipBytes.length - 65557);
  for (let i = zipBytes.length - 22; i >= minSearch; i -= 1) {
    if (
      zipBytes[i] === 0x50 &&
      zipBytes[i + 1] === 0x4b &&
      zipBytes[i + 2] === 0x05 &&
      zipBytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset !== -1) {
    const cdSize = readUint32LE(zipBytes, eocdOffset + 12);
    const cdOffset = readUint32LE(zipBytes, eocdOffset + 16);
    const cdEnd = Math.min(zipBytes.length, cdOffset + cdSize);
    let cursor = cdOffset;
    while (cursor + 46 <= cdEnd) {
      if (readUint32LE(zipBytes, cursor) !== 0x02014b50) break;
      const method = readUint16LE(zipBytes, cursor + 10);
      const compSize = readUint32LE(zipBytes, cursor + 20);
      const nameLen = readUint16LE(zipBytes, cursor + 28);
      const extraLen = readUint16LE(zipBytes, cursor + 30);
      const commentLen = readUint16LE(zipBytes, cursor + 32);
      const localOffset = readUint32LE(zipBytes, cursor + 42);
      const entryName = decoder.decode(zipBytes.subarray(cursor + 46, cursor + 46 + nameLen));
      if (entryName === targetPath && localOffset + 30 <= zipBytes.length) {
        if (readUint32LE(zipBytes, localOffset) !== 0x04034b50) return null;
        const lNameLen = readUint16LE(zipBytes, localOffset + 26);
        const lExtraLen = readUint16LE(zipBytes, localOffset + 28);
        const dataStart = localOffset + 30 + lNameLen + lExtraLen;
        const slice = zipBytes.subarray(dataStart, Math.min(zipBytes.length, dataStart + compSize));
        if (method === 0) return slice;
        if (method === 8) return inflateRawBytes(slice);
        return null;
      }
      cursor += 46 + nameLen + extraLen + commentLen;
    }
  }

  // Fallback scan of local headers when EOCD is absent.
  let offset = 0;
  while (offset + 30 <= zipBytes.length) {
    if (readUint32LE(zipBytes, offset) !== 0x04034b50) break;
    const method = readUint16LE(zipBytes, offset + 8);
    const compSize = readUint32LE(zipBytes, offset + 18);
    const nameLen = readUint16LE(zipBytes, offset + 26);
    const extraLen = readUint16LE(zipBytes, offset + 28);
    const dataStart = offset + 30 + nameLen + extraLen;
    const entryName = decoder.decode(zipBytes.subarray(offset + 30, offset + 30 + nameLen));
    const slice = zipBytes.subarray(dataStart, Math.min(zipBytes.length, dataStart + compSize));
    if (entryName === targetPath) {
      if (method === 0) return slice;
      if (method === 8) return inflateRawBytes(slice);
      return null;
    }
    if (compSize === 0) break;
    offset = dataStart + compSize;
  }
  return null;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function docxXmlToMarkdown(xmlText: string): string {
  const lines: string[] = [];

  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
      const paragraphs = Array.from(doc.getElementsByTagName('w:p'));
      for (const p of paragraphs) {
        const text = Array.from(p.getElementsByTagName('w:t'))
          .map(node => node.textContent ?? '')
          .join('')
          .trim();
        if (!text) continue;
        const styleEl = p.getElementsByTagName('w:pStyle')[0];
        const styleVal = styleEl?.getAttribute('w:val') ?? '';
        if (/Heading1|Title/i.test(styleVal)) lines.push(`# ${text}`);
        else if (/Heading2|Subtitle/i.test(styleVal)) lines.push(`## ${text}`);
        else if (/Heading[3-6]/i.test(styleVal)) lines.push(`### ${text}`);
        else lines.push(text);
      }
      if (lines.length > 0) return lines.join('\n\n');
    } catch {
      // Fall back to regex extraction below.
    }
  }

  const pMatches = xmlText.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? [];
  for (const pXml of pMatches) {
    const tParts: string[] = [];
    for (const m of pXml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)) {
      if (m[1]) tParts.push(decodeXmlEntities(m[1]));
    }
    const text = tParts.join('').trim();
    if (!text) continue;
    const styleMatch = pXml.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/);
    const styleVal = styleMatch?.[1] ?? '';
    if (/Heading1|Title/i.test(styleVal)) lines.push(`# ${text}`);
    else if (/Heading2|Subtitle/i.test(styleVal)) lines.push(`## ${text}`);
    else if (/Heading[3-6]/i.test(styleVal)) lines.push(`### ${text}`);
    else lines.push(text);
  }
  return lines.join('\n\n');
}

function parseSeparatedRows(text: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some(cell => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some(cell => cell.length > 0)) rows.push(row);
  return rows;
}

function escapeMdCell(cell: string): string {
  return cell.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function csvToMarkdownTable(text: string, delimiter: ',' | '\t', title: string): string {
  const allRows = parseSeparatedRows(text, delimiter);
  if (allRows.length === 0) return '';
  const maxRows = 201; // header + 200 rows
  const sliced = allRows.slice(0, maxRows);
  const colCount = Math.max(...sliced.map(r => r.length));
  const normalize = (r: string[]) =>
    Array.from({ length: colCount }, (_, idx) => escapeMdCell(r[idx] ?? ''));

  const header = normalize(sliced[0]!);
  const separator = Array.from({ length: colCount }, () => '---');
  const lines = [
    `# ${title}`,
    '',
    `| ${header.join(' | ')} |`,
    `| ${separator.join(' | ')} |`,
    ...sliced.slice(1).map(r => `| ${normalize(r).join(' | ')} |`),
  ];
  if (allRows.length > maxRows) {
    lines.push('', `> 仅展示前 200 行（共 ${allRows.length - 1} 行数据）`);
  }
  return lines.join('\n');
}

export async function extractMarkdownFromBytes(
  bytes: Uint8Array,
  fileName: string,
  mimeType?: string,
): Promise<string> {
  const ext = fileExt(fileName);
  const mime = (mimeType || '').toLowerCase().split(';')[0]?.trim() ?? '';

  if (ext === 'docx' || mime === DOCX_MIME) {
    const xmlBytes = await extractZipEntryBytes(bytes, 'word/document.xml');
    if (xmlBytes) {
      const xml = new TextDecoder('utf-8', { fatal: false }).decode(xmlBytes);
      const md = docxXmlToMarkdown(xml).trim();
      if (md) return md;
    }
    return `# ${fileName}\n\n（DOCX 文档已上传，未能从压缩结构中提取正文文本）`;
  }

  const rawText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (ext === 'csv' || ext === 'tsv' || mime === 'text/csv' || mime === 'text/tab-separated-values') {
    const delimiter: ',' | '\t' = ext === 'tsv' || mime === 'text/tab-separated-values' ? '\t' : ',';
    return csvToMarkdownTable(rawText, delimiter, fileName) || rawText;
  }

  if (ext === 'json' || mime === 'application/json') {
    try {
      const pretty = JSON.stringify(JSON.parse(rawText), null, 2);
      return `# ${fileName}\n\n\`\`\`json\n${pretty}\n\`\`\``;
    } catch {
      return `\`\`\`json\n${rawText}\n\`\`\``;
    }
  }

  const lang = CODE_EXT_TO_LANG[ext];
  if (lang) {
    return `# ${fileName}\n\n\`\`\`${lang}\n${rawText}\n\`\`\``;
  }

  return rawText;
}
