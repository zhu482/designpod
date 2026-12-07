// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { AffineSchemas } from "@blocksuite/blocks";
import { DocCollection, Job, Schema, Text } from "@blocksuite/store";
import {
  decodeLinkedDocPageId,
  encodeLinkedDocPageId,
  extractAttachmentAssetPathsFromMarkdown,
  extractLinkedDocPathsFromMarkdown,
  LOOM_DOC_LINK_BASE_URL,
  LoomMarkdownAdapter,
} from "./markdown-codec";

function createTestCollection() {
  const schema = new Schema().register(AffineSchemas);
  const collection = new DocCollection({ schema });
  collection.meta.initialize();
  return collection;
}

async function roundTripDoc(
  setup: (doc: ReturnType<DocCollection["createDoc"]>, collection: DocCollection) => void | Promise<void>,
) {
  const collection = createTestCollection();
  const doc = collection.createDoc();
  doc.load();
  await setup(doc, collection);

  const exportJob = new Job({ collection });
  exportJob.adapterConfigs.set("docLinkBaseUrl", LOOM_DOC_LINK_BASE_URL);
  for (const meta of collection.meta.docMetas) {
    if (meta.title) {
      exportJob.adapterConfigs.set(`title:${meta.id}`, meta.title);
    }
  }
  const snapshot = exportJob.docToSnapshot(doc);
  expect(snapshot).toBeTruthy();

  const exportAdapter = new LoomMarkdownAdapter(exportJob);
  const { file: markdown } = await exportAdapter.fromDocSnapshot({
    snapshot: snapshot!,
    assets: exportJob.assetsManager,
  });

  const collection2 = createTestCollection();
  const importJob = new Job({ collection: collection2 });
  importJob.adapterConfigs.set("docLinkBaseUrl", LOOM_DOC_LINK_BASE_URL);
  const importAdapter = new LoomMarkdownAdapter(importJob);
  const importedSnapshot = await importAdapter.toDocSnapshot({
    file: markdown,
    assets: importJob.assetsManager,
  });
  expect(importedSnapshot).toBeTruthy();

  const importedDoc = await importJob.snapshotToDoc(importedSnapshot!);
  expect(importedDoc).toBeTruthy();
  importedDoc!.load();

  return { markdown, doc: importedDoc! };
}

describe("LoomMarkdownAdapter & codec", () => {
  it("encodes and decodes linked doc file paths losslessly including CJK and nested dirs", () => {
    const paths = [
      "notes/计划.md",
      "briefs/Q1 Launch Plan (Final).md",
      "未命名文档.md",
    ];
    for (const p of paths) {
      const id = encodeLinkedDocPageId(p);
      expect(id.startsWith("loomdoc_")).toBe(true);
      expect(decodeLinkedDocPageId(id)).toBe(p);
    }
    expect(decodeLinkedDocPageId("random-id")).toBeNull();
  });

  it("round-trips text color, background highlight, underline, and nested inline styles", async () => {
    const { markdown, doc } = await roundTripDoc((d) => {
      const root = d.addBlock("affine:page", { title: new Text("Rich Text") });
      d.addBlock("affine:surface", {}, root);
      const note = d.addBlock("affine:note", {}, root);
      d.addBlock(
        "affine:paragraph",
        {
          type: "text",
          text: new Text([
            { insert: "Plain " },
            { insert: "Red", attributes: { color: "var(--affine-text-highlight-foreground-red)" } },
            { insert: " " },
            { insert: "Highlight", attributes: { background: "var(--affine-text-highlight-yellow)" } },
            { insert: " " },
            { insert: "Underlined", attributes: { underline: true } },
            {
              insert: " " + "AllThree",
              attributes: {
                bold: true,
                italic: true,
                underline: true,
                color: "var(--affine-text-highlight-foreground-blue)",
                background: "var(--affine-text-highlight-green)",
              },
            },
            { insert: " end" },
          ] as unknown as ConstructorParameters<typeof Text>[0]),
        },
        note,
      );
    });

    expect(markdown).toContain('<span style="color: var(--affine-text-highlight-foreground-red, #c62222)">Red</span>');
    expect(markdown).toContain('<mark style="background-color: var(--affine-text-highlight-yellow, #fef3a1)">Highlight</mark>');
    expect(markdown).toContain("<u>Underlined</u>");
    expect(markdown).not.toContain("\\<u\\>");

    const paragraphs = doc.getBlocksByFlavour("affine:paragraph");
    expect(paragraphs.length).toBe(2);
    expect((paragraphs[0]!.model as unknown as { type: string; text: Text }).type).toBe("h1");
    const deltas = (paragraphs[1]!.model as unknown as { text: Text }).text.toDelta();
    expect(deltas).toEqual([
      { insert: "Plain " },
      { insert: "Red", attributes: { color: "var(--affine-text-highlight-foreground-red)" } },
      { insert: " " },
      { insert: "Highlight", attributes: { background: "var(--affine-text-highlight-yellow)" } },
      { insert: " " },
      { insert: "Underlined", attributes: { underline: true } },
      {
        insert: " AllThree",
        attributes: {
          bold: true,
          italic: true,
          underline: true,
          color: "var(--affine-text-highlight-foreground-blue)",
          background: "var(--affine-text-highlight-green)",
        },
      },
      { insert: " end" },
    ]);
  });

  it("handles all database/table column types including empty/undefined cells and Kanban view", async () => {
    const { markdown, doc } = await roundTripDoc((d) => {
      const root = d.addBlock("affine:page", { title: new Text("DB Doc") });
      d.addBlock("affine:surface", {}, root);
      const note = d.addBlock("affine:note", {}, root);
      const colTitle = "c_title";
      const colStatus = "c_status";
      const colTags = "c_tags";
      const colDone = "c_done";
      const colScore = "c_score";
      const colDate = "c_date";
      const colNote = "c_note";

      const dbId = d.addBlock(
        "affine:database",
        {
          title: new Text("Roadmap"),
          columns: [
            { id: colTitle, type: "title", name: "Task", data: {} },
            {
              id: colStatus,
              type: "select",
              name: "Status",
              data: {
                options: [
                  { id: "opt1", color: "var(--affine-tag-red)", value: "TODO" },
                  { id: "opt2", color: "var(--affine-tag-green)", value: "Done" },
                ],
              },
            },
            {
              id: colTags,
              type: "multi-select",
              name: "Tags",
              data: {
                options: [
                  { id: "t1", color: "var(--affine-tag-blue)", value: "UI" },
                  { id: "t2", color: "var(--affine-tag-purple)", value: "Core" },
                ],
              },
            },
            { id: colDone, type: "checkbox", name: "Checked", data: {} },
            { id: colScore, type: "number", name: "Points", data: {} },
            { id: colDate, type: "date", name: "Due", data: {} },
            { id: colNote, type: "rich-text", name: "Notes", data: {} },
          ],
          cells: {},
          views: [
            {
              id: "v1",
              name: "Board",
              mode: "kanban",
              columns: [{ id: colTitle, hide: false, width: 220 }],
              filter: { type: "group", op: "and", conditions: [] },
              groupBy: { columnId: colStatus, type: "groupBy", name: "select" },
              groupProperties: [],
              header: { titleColumn: colTitle, iconColumn: "type" },
            },
          ],
        } as never,
        note,
      );
      const row1 = d.addBlock("affine:paragraph", { type: "text", text: new Text("Task 1") }, dbId);
      const row2 = d.addBlock("affine:paragraph", { type: "text", text: new Text("Task 2") }, dbId);
      // Empty select / missing cells (simulates BlockSuite database template Task 4 bug)
      d.addBlock("affine:paragraph", { type: "text", text: new Text("Task 3") }, dbId);
      const dbModel = d.getBlock(dbId)!.model;
      d.updateBlock(dbModel, {
        cells: {
          [row1]: {
            [colStatus]: { columnId: colStatus, value: "opt1" },
            [colTags]: { columnId: colTags, value: ["t1", "t2"] },
            [colDone]: { columnId: colDone, value: true },
            [colScore]: { columnId: colScore, value: 42 },
            [colDate]: { columnId: colDate, value: Date.UTC(2026, 11, 7) },
            [colNote]: { columnId: colNote, value: new Text([{ insert: "Important", attributes: { bold: true } }]) },
          },
          [row2]: {
            [colStatus]: { columnId: colStatus, value: undefined },
            [colDone]: { columnId: colDone, value: false },
          },
        },
      });
    });

    expect(markdown).toMatch(/\|\s*Task\s*\|\s*Status\s*\|\s*Tags\s*\|\s*Checked\s*\|\s*Points\s*\|\s*Due\s*\|\s*Notes\s*\|/);
    expect(markdown).toContain("<!-- loom-db:");
    expect(markdown).not.toContain("undefined");

    const dbs = doc.getBlocksByFlavour("affine:database");
    expect(dbs.length).toBe(1);
    const dbProps = dbs[0]!.model as unknown as {
      title: Text;
      views: Array<{ mode: string; columns: Array<{ id: string; width: number }> }>;
      columns: Array<{ id: string; type: string; name: string; data: { options?: Array<{ id: string; value: string }> } }>;
      cells: Record<string, Record<string, { value: unknown }>>;
    };
    expect(dbProps.title.toString()).toBe("Roadmap");
    expect(dbProps.views[0]?.mode).toBe("kanban");
    expect(dbProps.columns.map((c) => c.type)).toEqual([
      "title",
      "select",
      "multi-select",
      "checkbox",
      "number",
      "date",
      "rich-text",
    ]);
    // Note children include `# DB Doc` (h1) + `affine:database`, and NO stray <!-- loom-db:... --> paragraph
    const note = doc.getBlocksByFlavour("affine:note")[0]!;
    expect(note.model.children.map((c) => c.flavour)).toEqual(["affine:paragraph", "affine:database"]);
  });

  it("imports plain GFM markdown tables cleanly without metadata comment", async () => {
    const collection = createTestCollection();
    const job = new Job({ collection });
    const adapter = new LoomMarkdownAdapter(job);
    const gfm = `| Name | Score | Extra |\n| --- | --- | --- |\n| Alpha | 10 |\n| Beta | 20 | ok | too-many |`;
    const snapshot = await adapter.toDocSnapshot({ file: gfm, assets: job.assetsManager });
    expect(snapshot).toBeTruthy();
    const doc = await job.snapshotToDoc(snapshot!);
    expect(doc).toBeTruthy();
    doc!.load();
    const db = doc!.getBlocksByFlavour("affine:database")[0]!;
    expect(db.model.children.length).toBe(2);
    const cols = (db.model as unknown as { columns: Array<{ id: string }> }).columns;
    const row0Id = db.model.children[0]!.id;
    const cells = (db.model as unknown as { cells: Record<string, Record<string, { value: unknown }>> }).cells;
    expect(cells[row0Id]?.[cols[1]!.id]?.value).toBeTruthy();
  });

  it("round-trips inline reference links, embed linked docs, and bookmarks without dropping nulls", async () => {
    const targetPageId = encodeLinkedDocPageId("sub/设计稿.md");
    const { markdown, doc } = await roundTripDoc((d, col) => {
      const stub = col.createDoc({ id: targetPageId });
      stub.load();
      col.meta.setDocMeta(targetPageId, { title: "设计稿" });

      const root = d.addBlock("affine:page", { title: new Text("Links") });
      d.addBlock("affine:surface", {}, root);
      const note = d.addBlock("affine:note", {}, root);
      d.addBlock(
        "affine:paragraph",
        {
          type: "text",
          text: new Text([
            { insert: "See " },
            { insert: " ", attributes: { reference: { type: "LinkedPage", pageId: targetPageId } } },
            { insert: " here" },
          ] as unknown as ConstructorParameters<typeof Text>[0]),
        },
        note,
      );
      d.addBlock(
        "affine:embed-linked-doc",
        { pageId: targetPageId, style: "horizontal", caption: null },
        note,
      );
      d.addBlock(
        "affine:bookmark",
        { url: "https://example.com/spec", title: null },
        note,
      );
    });

    expect(extractLinkedDocPathsFromMarkdown(markdown)).toEqual([
      { pageId: targetPageId, filePath: "sub/设计稿.md", titleHint: "设计稿" },
    ]);
    expect(markdown).toContain(`?embed=1)`);
    expect(markdown).toContain(`(https://example.com/spec "loom-bookmark")`);

    const note = doc.getBlocksByFlavour("affine:note")[0]!;
    const childFlavours = note.model.children.map((c) => c.flavour);
    expect(childFlavours).toEqual([
      "affine:paragraph",
      "affine:paragraph",
      "affine:embed-linked-doc",
      "affine:bookmark",
    ]);

    const embedModel = doc.getBlocksByFlavour("affine:embed-linked-doc")[0]!.model as unknown as {
      pageId: string;
    };
    expect(embedModel.pageId).toBe(targetPageId);

    const paraDeltas = (
      doc.getBlocksByFlavour("affine:paragraph")[1]!.model as unknown as { text: Text }
    ).text.toDelta();
    expect((paraDeltas as Array<{ attributes?: { reference?: { pageId?: string } } }>).some((d) => d.attributes?.reference?.pageId === targetPageId)).toBe(true);
  });

  it("extracts attachment asset paths from markdown and round-trips attachments", async () => {
    const collection = createTestCollection();
    const doc = collection.createDoc();
    doc.load();
    const blob = new Blob(["hello attachment"], { type: "text/plain" });
    const blobId = await doc.blobSync.set(blob);
    const root = doc.addBlock("affine:page", { title: new Text("Att") });
    doc.addBlock("affine:surface", {}, root);
    const note = doc.addBlock("affine:note", {}, root);
    doc.addBlock(
      "affine:attachment",
      { name: "brief.txt", size: blob.size, type: "text/plain", sourceId: blobId, embed: false },
      note,
    );

    const exportJob = new Job({ collection });
    const snapshot = exportJob.docToSnapshot(doc)!;
    const adapter = new LoomMarkdownAdapter(exportJob);
    const { file } = await adapter.fromDocSnapshot({ snapshot, assets: exportJob.assetsManager });
    expect(file).toContain('"loom-attachment"');
    const paths = extractAttachmentAssetPathsFromMarkdown(
      `[brief.txt](.loom/doc-assets/test.txt "loom-attachment")`,
    );
    expect(paths).toEqual([".loom/doc-assets/test.txt"]);

    const collection2 = createTestCollection();
    const importJob = new Job({ collection: collection2 });
    const assetName = Array.from(exportJob.assetsManager.getAssets().keys())[0]!;
    const exportedFile = exportJob.assetsManager.getAssets().get(assetName)!;
    importJob.assetsManager.getAssets().set(blobId, exportedFile);
    const relMatch = /\(([^)\s]+)\s+"loom-attachment"\)/.exec(file)!;
    importJob.assetsManager.getPathBlobIdMap().set(relMatch[1]!, blobId);

    const importAdapter = new LoomMarkdownAdapter(importJob);
    const importedSnap = await importAdapter.toDocSnapshot({ file, assets: importJob.assetsManager });
    const importedDoc = await importJob.snapshotToDoc(importedSnap!);
    expect(importedDoc?.getBlocksByFlavour("affine:attachment").length).toBe(1);
  });
});
