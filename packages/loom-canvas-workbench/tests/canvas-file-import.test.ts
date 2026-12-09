import assert from 'node:assert/strict';
import {
  classifyImportableFile,
  extractMarkdownFromBytes,
  parseDelimitedTableData,
  parseSpreadsheetBytes,
} from '../src/workbench/canvas-file-import';
import { canvasTextDocumentPath, canvasTextFallbackPath } from '../src/workbench/model/canvas-text-files';

function buildStoredZip(files: Record<string, string | Uint8Array>): Uint8Array {
  const encoder = new TextEncoder();
  const localChunks: Uint8Array[] = [];
  const cdChunks: Uint8Array[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    const dataBytes = typeof content === 'string' ? encoder.encode(content) : content;

    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(dataBytes, 30 + nameBytes.length);
    localChunks.push(local);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true); // stored
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdChunks.push(cd);

    offset += local.length;
  }

  const cdOffset = offset;
  const cdSize = cdChunks.reduce((sum, c) => sum + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, cdChunks.length, true);
  ev.setUint16(10, cdChunks.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const total = new Uint8Array(cdOffset + cdSize + eocd.length);
  let pos = 0;
  for (const chunk of [...localChunks, ...cdChunks, eocd]) {
    total.set(chunk, pos);
    pos += chunk.length;
  }
  return total;
}

function buildOle2Container(streams: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const sectorSize = 512;
  const header = new Uint8Array(512);
  const hv = new DataView(header.buffer);
  header.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  hv.setUint16(24, 0x003e, true); // minor version
  hv.setUint16(26, 0x0003, true); // major version 3
  hv.setUint16(28, 0xfffe, true); // little-endian
  hv.setUint16(30, 9, true); // sectorShift = 512
  hv.setUint16(32, 6, true); // miniSectorShift = 64
  hv.setUint32(44, 1, true); // fatSectorCount = 1
  hv.setUint32(56, 0, true); // miniStreamCutoff = 0 (keep everything in regular sectors)
  hv.setUint32(60, 0xfffffffe, true); // no MiniFAT
  hv.setUint32(64, 0, true);
  hv.setUint32(68, 0xfffffffe, true); // no DIFAT chain
  hv.setUint32(72, 0, true);
  for (let i = 0; i < 109; i += 1) hv.setUint32(76 + i * 4, 0xffffffff, true);

  // Sector 0 = FAT, Sector 1 = Directory, Sector 2+ = Stream data
  hv.setUint32(76, 0, true); // FAT sector = 0
  hv.setUint32(48, 1, true); // Dir sector = 1

  const fat = new Uint8Array(sectorSize);
  const fv = new DataView(fat.buffer);
  for (let i = 0; i < 128; i += 1) fv.setUint32(i * 4, 0xffffffff, true);
  fv.setUint32(0, 0xfffffffd, true); // sector 0 = FATSECT
  fv.setUint32(4, 0xfffffffe, true); // sector 1 = ENDOFCHAIN (Dir)

  const dir = new Uint8Array(sectorSize);
  const writeDirEntry = (
    slot: number,
    name: string,
    objType: number,
    startSector: number,
    byteSize: number,
  ) => {
    const base = slot * 128;
    const dv = new DataView(dir.buffer, base, 128);
    for (let i = 0; i < name.length && i < 31; i += 1) {
      dv.setUint16(i * 2, name.charCodeAt(i), true);
    }
    dv.setUint16(64, (name.length + 1) * 2, true);
    dir[base + 66] = objType;
    dv.setUint32(116, startSector, true);
    dv.setUint32(120, byteSize, true);
  };
  writeDirEntry(0, 'Root Entry', 5, 0xfffffffe, 0);

  let nextSector = 2;
  const dataSectors: Uint8Array[] = [];
  streams.forEach((s, idx) => {
    const needed = Math.max(1, Math.ceil(s.data.length / sectorSize));
    const startSec = nextSector;
    for (let k = 0; k < needed; k += 1) {
      const sec = new Uint8Array(sectorSize);
      const slice = s.data.subarray(k * sectorSize, (k + 1) * sectorSize);
      sec.set(slice, 0);
      dataSectors.push(sec);
      fv.setUint32(
        nextSector * 4,
        k === needed - 1 ? 0xfffffffe : nextSector + 1,
        true,
      );
      nextSector += 1;
    }
    writeDirEntry(idx + 1, s.name, 2, startSec, s.data.length);
  });

  const out = new Uint8Array((3 + dataSectors.length) * sectorSize);
  out.set(header, 0);
  out.set(fat, sectorSize);
  out.set(dir, sectorSize * 2);
  dataSectors.forEach((sec, idx) => {
    out.set(sec, (3 + idx) * sectorSize);
  });
  return out;
}

function biffRecord(opcode: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + payload.length);
  const v = new DataView(out.buffer);
  v.setUint16(0, opcode, true);
  v.setUint16(2, payload.length, true);
  out.set(payload, 4);
  return out;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

async function main() {
  // 1. Direct canvas file drop classification
  assert.equal(classifyImportableFile('application/pdf', 'guide.pdf'), 'pdf');
  assert.equal(classifyImportableFile('', 'Guide.PDF'), 'pdf');
  assert.equal(classifyImportableFile('audio/mpeg', 'voice.mp3'), 'audio');
  assert.equal(classifyImportableFile('', 'effect.wav'), 'audio');
  assert.equal(classifyImportableFile('text/csv', 'metrics.csv'), 'table');
  assert.equal(classifyImportableFile('', 'metrics.tsv'), 'table');
  assert.equal(
    classifyImportableFile('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'report.xlsx'),
    'table',
  );
  assert.equal(classifyImportableFile('', 'budget.xlsm'), 'table');
  assert.equal(classifyImportableFile('application/vnd.ms-excel', 'legacy.xls'), 'table');
  assert.equal(
    classifyImportableFile('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'spec.docx'),
    'text',
  );
  assert.equal(classifyImportableFile('application/msword', 'legacy.doc'), 'text');
  assert.equal(classifyImportableFile('', 'memo.rtf'), 'text');
  assert.equal(classifyImportableFile('image/svg+xml', 'icon.svg'), 'image');
  assert.equal(classifyImportableFile('text/html', 'landing.html'), 'page');
  assert.equal(classifyImportableFile('', 'notes.md'), 'text');
  assert.equal(classifyImportableFile('application/zip', 'archive.zip'), null);

  // 2. Quoted CSV and TSV table parsing
  const parsedCsv = parseDelimitedTableData('\uFEFFName,Note\nAlice,"Hello, world"\nBob,Plain\n');
  assert.deepEqual(parsedCsv, {
    columns: ['Name', 'Note'],
    rows: [
      ['Alice', 'Hello, world'],
      ['Bob', 'Plain'],
    ],
  });

  const parsedTsv = parseDelimitedTableData('ColA\tColB\n1\t2\n');
  assert.deepEqual(parsedTsv, {
    columns: ['ColA', 'ColB'],
    rows: [['1', '2']],
  });

  // 3. Multi-sheet XLSX (sharedStrings + rich text + sparse C column + Excel dates + numeric/boolean)
  const xlsxZip = buildStoredZip({
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8"?>
      <workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <sheets>
          <sheet name="销售汇总" sheetId="1" r:id="rId1"/>
          <sheet name="明细表" sheetId="2" r:id="rId2"/>
        </sheets>
      </workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships>
        <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
        <Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/>
      </Relationships>`,
    'xl/sharedStrings.xml': `<sst>
      <si><t>产品</t></si>
      <si><r><t>金额</t></r><r><t>(元)</t></r></si>
      <si><t>日期</t></si>
      <si><t>Loom Pro</t></si>
      <si><t>渠道</t></si>
      <si><t>线上</t></si>
    </sst>`,
    'xl/styles.xml': `<styleSheet>
      <numFmts><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>
      <cellXfs>
        <xf numFmtId="0"/>
        <xf numFmtId="164"/>
      </cellXfs>
    </styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row>
      <row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>1280.5</v></c><c r="C2" t="b"><v>1</v></c><c r="D2" s="1"><v>45658</v></c></row>
    </sheetData></worksheet>`,
    'xl/worksheets/sheet2.xml': `<worksheet><sheetData>
      <row r="1"><c r="A1" t="s"><v>4</v></c><c r="B1" t="inlineStr"><is><t>订单数</t></is></c></row>
      <row r="2"><c r="A2" t="s"><v>5</v></c><c r="B2"><v>42</v></c></row>
    </sheetData></worksheet>`,
  });
  const parsedXlsx = await parseSpreadsheetBytes(xlsxZip, 'sales.xlsx');
  assert.ok(parsedXlsx);
  assert.equal(parsedXlsx.sheets?.length, 2);
  assert.equal(parsedXlsx.sheets?.[0]?.name, '销售汇总');
  assert.deepEqual(parsedXlsx.columns, ['产品', '金额(元)', '列 3', '日期']);
  assert.deepEqual(parsedXlsx.rows, [['Loom Pro', '1280.5', 'TRUE', '2025-01-01']]);
  assert.equal(parsedXlsx.sheets?.[1]?.name, '明细表');
  assert.deepEqual(parsedXlsx.sheets?.[1]?.columns, ['渠道', '订单数']);
  assert.deepEqual(parsedXlsx.sheets?.[1]?.rows, [['线上', '42']]);

  // 4. Legacy .xls (HTML table, SpreadsheetML, and binary OLE2 BIFF8)
  const htmlXls = new TextEncoder().encode(
    '<table><tr><th>部门</th><th colspan="2">季度预算</th></tr><tr><td>设计部</td><td>50000</td><td>Q1</td></tr></table>',
  );
  const parsedHtmlXls = await parseSpreadsheetBytes(htmlXls, 'budget.xls', 'application/vnd.ms-excel');
  assert.deepEqual(parsedHtmlXls, {
    columns: ['部门', '季度预算', '列 3'],
    rows: [['设计部', '50000', 'Q1']],
  });

  const smlXls = new TextEncoder().encode(`<?xml version="1.0"?>
    <Workbook xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
      <Worksheet ss:Name="概览"><Table>
        <Row><Cell><Data ss:Type="String">项目</Data></Cell><Cell ss:Index="3"><Data ss:Type="String">状态</Data></Cell></Row>
        <Row><Cell><Data ss:Type="String">Loom</Data></Cell><Cell ss:Index="3"><Data ss:Type="String">已上线</Data></Cell></Row>
      </Table></Worksheet>
    </Workbook>`);
  const parsedSmlXls = await parseSpreadsheetBytes(smlXls, 'overview.xls');
  assert.deepEqual(parsedSmlXls, {
    columns: ['项目', '列 2', '状态'],
    rows: [['Loom', '', '已上线']],
  });

  // Synthetic OLE2 BIFF8 .xls binary
  const encoder = new TextEncoder();
  const bof = biffRecord(0x0809, new Uint8Array(16));
  const sheetNameUtf16 = 'SheetA';
  const bsPayload = new Uint8Array(8 + sheetNameUtf16.length);
  const bsView = new DataView(bsPayload.buffer);
  const sstStr1 = '指标';
  const sstStr2 = '数值';
  const sstStr3 = '转化率';
  const encodeSstEntry = (txt: string) => {
    const buf = new Uint8Array(3 + txt.length * 2);
    const v = new DataView(buf.buffer);
    v.setUint16(0, txt.length, true);
    buf[2] = 0x01; // UTF-16LE
    for (let i = 0; i < txt.length; i += 1) v.setUint16(3 + i * 2, txt.charCodeAt(i), true);
    return buf;
  };
  const sstHeader = new Uint8Array(8);
  new DataView(sstHeader.buffer).setUint32(0, 3, true);
  new DataView(sstHeader.buffer).setUint32(4, 3, true);
  const sstRec = biffRecord(
    0x00fc,
    concatBytes([sstHeader, encodeSstEntry(sstStr1), encodeSstEntry(sstStr2), encodeSstEntry(sstStr3)]),
  );
  const eof = biffRecord(0x000a, new Uint8Array(0));
  // Compute sheet offset = globals length
  bsPayload[6] = sheetNameUtf16.length;
  bsPayload[7] = 0; // compressed 8-bit
  bsPayload.set(encoder.encode(sheetNameUtf16), 8);
  const placeholderBs = biffRecord(0x0085, bsPayload);
  const sheetOffset = bof.length + placeholderBs.length + sstRec.length + eof.length;
  bsView.setUint32(0, sheetOffset, true);
  const realBs = biffRecord(0x0085, bsPayload);

  const labelSst = (r: number, c: number, idx: number) => {
    const p = new Uint8Array(10);
    const v = new DataView(p.buffer);
    v.setUint16(0, r, true);
    v.setUint16(2, c, true);
    v.setUint32(6, idx, true);
    return biffRecord(0x00fd, p);
  };
  const rkRec = (r: number, c: number, intVal: number) => {
    const p = new Uint8Array(10);
    const v = new DataView(p.buffer);
    v.setUint16(0, r, true);
    v.setUint16(2, c, true);
    v.setInt32(6, (intVal << 2) | 0x02, true);
    return biffRecord(0x027e, p);
  };
  const workbookStream = concatBytes([
    bof,
    realBs,
    sstRec,
    eof,
    bof,
    labelSst(0, 0, 0),
    labelSst(0, 1, 1),
    labelSst(1, 0, 2),
    rkRec(1, 1, 35),
    eof,
  ]);
  const biffXlsBytes = buildOle2Container([{ name: 'Workbook', data: workbookStream }]);
  const parsedBiffXls = await parseSpreadsheetBytes(biffXlsBytes, 'legacy-biff.xls', 'application/vnd.ms-excel');
  assert.deepEqual(parsedBiffXls, {
    columns: ['指标', '数值'],
    rows: [['转化率', '35']],
  });

  // 5. Rich DOCX (headings, bold/italic, bullet list, hyperlink, embedded w:tbl in order)
  const docxZip = buildStoredZip({
    'word/document.xml': `<w:document><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>项目方案</w:t></w:r></w:p>
      <w:p>
        <w:r><w:t>包含</w:t></w:r>
        <w:r><w:rPr><w:b/></w:rPr><w:t>加粗</w:t></w:r>
        <w:r><w:t>与</w:t></w:r>
        <w:hyperlink r:id="rIdLink1"><w:r><w:t>官网链接</w:t></w:r></w:hyperlink>
      </w:p>
      <w:tbl>
        <w:tr>
          <w:tc><w:p><w:r><w:t>模块</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>负责人</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>画布</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Alice</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>完成闭环</w:t></w:r></w:p>
    </w:body></w:document>`,
    'word/_rels/document.xml.rels': `<Relationships>
      <Relationship Id="rIdLink1" Target="https://example.com/loom"/>
    </Relationships>`,
    'word/numbering.xml': `<w:numbering>
      <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>
      <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
    </w:numbering>`,
  });
  const docxMd = await extractMarkdownFromBytes(docxZip, 'plan.docx');
  assert.equal(
    docxMd,
    [
      '# 项目方案',
      '包含**加粗**与[官网链接](https://example.com/loom)',
      '| 模块 | 负责人 |\n| --- | --- |\n| 画布 | Alice |',
      '- 完成闭环',
    ].join('\n\n'),
  );

  // 5b. DOCX with embedded word/media image, bold Chinese section heading, and localized styles.xml
  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
  const docxWithImgZip = buildStoredZip({
    'word/document.xml': `<w:document><w:body>
      <w:p><w:pPr><w:pStyle w:val="CustomTitle"/></w:pPr><w:r><w:t>主文档标题</w:t></w:r></w:p>
      <w:p>
        <w:r><w:rPr><w:b/></w:rPr><w:t>一、项目管理，</w:t></w:r>
        <w:r><w:rPr><w:b/></w:rPr><w:t>本质是上下文的传递</w:t></w:r>
      </w:p>
      <w:p>
        <w:r><w:t>配图说明文字</w:t></w:r>
        <w:r><w:drawing><wp:docPr name="流程图" descr="架构流程图"/><a:blip r:embed="rIdImg1"/></w:drawing></w:r>
      </w:p>
    </w:body></w:document>`,
    'word/styles.xml': `<w:styles>
      <w:style w:type="paragraph" w:styleId="CustomTitle">
        <w:name w:val="标题 1"/>
        <w:pPr><w:outlineLvl w:val="0"/></w:pPr>
      </w:style>
    </w:styles>`,
    'word/_rels/document.xml.rels': `<Relationships>
      <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
    </Relationships>`,
    'word/media/image1.png': fakePng,
  });
  const capturedImgs: Array<{ fileName: string; mimeType: string; size: number; alt: string }> = [];
  const docxWithImgMd = await extractMarkdownFromBytes(
    docxWithImgZip,
    'pm.docx',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    {
      resolveImageUrl: async (img) => {
        capturedImgs.push({
          fileName: img.fileName,
          mimeType: img.mimeType,
          size: img.bytes.byteLength,
          alt: img.alt,
        });
        return '/api/files/docx-img-1.png';
      },
    },
  );
  assert.deepEqual(capturedImgs, [
    { fileName: 'image1.png', mimeType: 'image/png', size: fakePng.byteLength, alt: '架构流程图' },
  ]);
  assert.equal(
    docxWithImgMd,
    [
      '# 主文档标题',
      '## 一、项目管理，本质是上下文的传递',
      '配图说明文字',
      '![架构流程图](/api/files/docx-img-1.png)',
    ].join('\n\n'),
  );

  // 6. Legacy .doc (OLE2 FIB + PlcPcd with Chinese UTF-16LE & table, encrypted guard, HTML .doc, RTF)
  const docBodyText = '标题段落\r字段\x07状态\x07\x07完成\x07\x07';
  const wordDocStream = new Uint8Array(0x200 + docBodyText.length * 2);
  const wv = new DataView(wordDocStream.buffer);
  wv.setUint16(0x000a, 0x0200, true); // fWhichTblStm = 1Table
  wv.setUint32(0x004c, docBodyText.length, true); // ccpText
  wv.setUint32(0x01a2, 0, true); // fcClx = 0
  wv.setUint32(0x01a6, 25, true); // lcbClx = 1 + 4 + 2*4 + 8 = 21 (use >= 21)
  const fcStart = 0x200;
  for (let i = 0; i < docBodyText.length; i += 1) {
    wv.setUint16(fcStart + i * 2, docBodyText.charCodeAt(i), true);
  }
  const tableStream = new Uint8Array(32);
  const tv = new DataView(tableStream.buffer);
  tableStream[0] = 0x02; // Pcdt
  tv.setUint32(1, 16, true); // PlcPcd length = (1+1)*4 + 1*8 = 16
  tv.setUint32(5, 0, true); // cp0 = 0
  tv.setUint32(9, docBodyText.length, true); // cp1 = ccpText
  tv.setUint32(15, fcStart, true); // PCD.fc at offset 13+2 = 15 (UTF-16LE, bit 30 = 0)
  const docOleBytes = buildOle2Container([
    { name: 'WordDocument', data: wordDocStream },
    { name: '1Table', data: tableStream },
  ]);
  const extractedDocMd = await extractMarkdownFromBytes(docOleBytes, 'legacy.doc', 'application/msword');
  assert.equal(extractedDocMd, '标题段落\n\n| 字段 | 状态 |\n| --- | --- |\n| 完成 |  |');

  const encryptedWordDoc = new Uint8Array(0x200);
  new DataView(encryptedWordDoc.buffer).setUint16(0x000a, 0x0100, true);
  const encryptedOle = buildOle2Container([{ name: 'WordDocument', data: encryptedWordDoc }]);
  const encryptedMsg = await extractMarkdownFromBytes(encryptedOle, 'secret.doc');
  assert.ok(encryptedMsg.includes('已加密保护'));

  const htmlDoc = new TextEncoder().encode('<html><body><h1>周报</h1><p>内容<strong>重点</strong></p></body></html>');
  const htmlDocMd = await extractMarkdownFromBytes(htmlDoc, 'weekly.doc', 'application/msword');
  assert.equal(htmlDocMd, '# 周报\n\n内容**重点**');

  const rtfBytes = new TextEncoder().encode('{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\uc1 \\u27979?\\u35797?\\par 第二行}');
  const rtfMd = await extractMarkdownFromBytes(rtfBytes, 'notes.rtf', 'application/rtf');
  assert.equal(rtfMd, '测试\n\n第二行');

  // 7. Backing document path guard: Word uploads stay .md in BlockSuite instead of touching binary files
  assert.equal(
    canvasTextDocumentPath({ id: 'card-1', projectFilePath: 'inputs/attachments/brief.docx' }),
    canvasTextFallbackPath('card-1'),
  );
  assert.equal(
    canvasTextDocumentPath({ id: 'card-2', projectFilePath: 'inputs/attachments/legacy.doc' }),
    canvasTextFallbackPath('card-2'),
  );
  assert.equal(
    canvasTextDocumentPath({ id: 'card-3', projectFilePath: 'notes/draft.md' }),
    'notes/draft.md',
  );
}

await main();
console.log('canvas-file-import assertions passed');
