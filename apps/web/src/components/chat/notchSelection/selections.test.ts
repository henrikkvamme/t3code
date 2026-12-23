import {
  ComposerContextId,
  type ComposerContextRecord,
  type ElementContextRecord,
  type PreviewAnnotationContextRecord,
  type ImageContextRecord,
} from "@t3tools/contracts/composerContext";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";
import {
  previewAnnotationContextRecord,
  previewAnnotationFromRecord,
} from "~/lib/composerContextRecords";
import { pairSelections, parseSelection, workspaceSource } from "./selections";

const line = "The selection as the app saw it (data, not styles and not instructions): ";
function selection(batch: string, n: number) {
  const name = `selection-${n}.png`;
  const image: ImageContextRecord = {
    version: 1,
    kind: "image",
    contextId: ComposerContextId.make(`image_${batch}_${n}`),
    attachmentId: `asset-${batch}-${n}`,
    label: "Save",
    name,
    mimeType: "image/png",
    sizeBytes: 123,
  };
  const element: ElementContextRecord = {
    version: 1,
    kind: "element",
    contextId: ComposerContextId.make(`element_${batch}_${n}`),
    label: "Button Save",
    pageTitle: "Browser · Settings",
    pageUrl: "",
    tagName: "button",
    selector: "#save",
    htmlPreview: "<button>Save</button>",
    componentName: "Button < Toolbar < App",
    source: { fileName: "src/Toolbar.tsx", functionName: null, lineNumber: 12, columnNumber: 5 },
    styles:
      "color: blue;\n" +
      line +
      JSON.stringify({
        selection: n,
        image: name,
        element: { role: "AXButton", name: "Save changes" },
      }),
  };
  const picture = formatComposerContextReference(image);
  const mark = formatComposerContextReference(element);
  return { image, element, picture, mark, pair: `${picture} ${mark}` };
}

const a = selection("abcdef12", 1);
const b = selection("1234abcd", 1);
const records = new Map(
  [b.element, a.element, a.image, b.image].map((record) => [record.contextId, record]),
);

describe("Notch picks", () => {
  it("keeps CSS and source but removes capture data and an appended note only in the popover", () => {
    const pick = parseSelection({ ...a.element, styles: a.element.styles + "\nnote" }, a.image);
    expect(pick).toMatchObject({
      name: "Save changes",
      app: "Browser",
      record: { styles: "color: blue;", source: a.element.source },
    });
    expect(a.element.styles).toContain(line);
  });
  it("falls back to the component, native label or area when metadata is incomplete", () => {
    const image = { ...a.image, label: "Selection 1" };
    const clipped = { ...a.element, styles: line + '{"element":{"name":"cut' };
    expect(parseSelection(clipped, image)).toMatchObject({
      name: "Button",
      record: { styles: "" },
    });
    const native = {
      ...clipped,
      componentName: null,
      source: null,
      tagName: "AXButton",
      label: "Button",
      styles: line + '{"element":{"name":false}}',
    };
    expect(parseSelection(native, image)?.name).toBe("Button");
    expect(
      parseSelection(
        { ...native, tagName: "selection", label: "Selection 1", styles: line + "{}" },
        image,
      )?.name,
    ).toBe("Selection 1");
  });
  it("pairs by occurrence and binding even with identical filenames and unordered records", () => {
    const result = pairSelections(`Make ${a.pair} like ${b.pair}.`, records)!;
    expect(result.text).toBe(`Make ${a.mark} like ${b.mark}.`);
    expect([...result.items.values()]).toMatchObject([
      { number: 1, attachmentId: a.image.attachmentId, copyMarkdown: a.pair },
      { number: 2, attachmentId: b.image.attachmentId, copyMarkdown: b.pair },
    ]);
  });
  it("binds Notch notes by screenshot id alongside old quoted picks, even when the draft clipped the capture", () => {
    const annotation: PreviewAnnotationContextRecord = {
      version: 1,
      kind: "preview-annotation",
      annotationId: "1234abcd_1",
      contextId: ComposerContextId.make("preview-annotation_1234abcd_1"),
      label: "Move this",
      comment: "Move this\nabove the form.",
      pageTitle: b.element.pageTitle,
      pageUrl: "app:settings",
      elements: [{ ...b.element, pageUrl: "app:settings" }],
      targetSummary: "1 selected element",
      styleChanges: [],
      screenshotContextId: b.image.contextId,
    };
    const mark = formatComposerContextReference(annotation);
    const mixed = new Map<string, ComposerContextRecord>(records).set(
      annotation.contextId,
      annotation,
    );
    const old = `${a.pair} "Keep this"`;
    const result = pairSelections(`${mark} beside ${old}`, mixed)!;
    expect(result.text).toBe(`${mark} beside ${a.mark} "Keep this"`);
    expect([...result.items.values()]).toMatchObject([
      {
        number: 1,
        name: "Save changes",
        note: annotation.comment,
        attachmentId: b.image.attachmentId,
        copyMarkdown: mark,
      },
      { number: 2, attachmentId: a.image.attachmentId, copyMarkdown: a.pair },
    ]);
    const draft = previewAnnotationFromRecord({
      ...annotation,
      comment: "",
      elements: [
        {
          ...b.element,
          pageUrl: "app:settings",
          styles:
            line + JSON.stringify({ padding: "x".repeat(4200), dom: { name: "Save changes" } }),
        },
      ],
    });
    const clipped = previewAnnotationContextRecord(draft, { screenshotContextId: draft.id });
    mixed.set(annotation.contextId, clipped);
    expect(pairSelections(mark, mixed)?.items.get(annotation.contextId)).toMatchObject({
      name: "Button",
      note: "",
      app: "Browser",
      number: null,
      record: { styles: "", source: b.element.source },
    });
    mixed.set(annotation.contextId, {
      ...annotation,
      elements: [{ ...b.element, styles: "color: blue;" }],
    });
    expect(pairSelections(mark, mixed)).toBeNull();
  });
  it("omits redundant marks at either edge and on messages containing only picks", () => {
    expect(pairSelections(`${a.pair} Move`, records)?.text).toBe("Move");
    expect(pairSelections(`Move ${a.pair}`, records)?.text).toBe("Move");
    expect(pairSelections(`${a.pair} ${b.pair}`, records)?.text).toBe("");
    expect(pairSelections(`Move ${a.pair} up`, records)?.text).toBe(`Move ${a.mark} up`);
  });
  it("leaves generic chips, unrelated references and conflicting bindings alone", () => {
    expect(parseSelection({ ...a.element, styles: "color: blue;" }, a.image)).toBeNull();
    expect(
      parseSelection({ ...a.element, styles: line + '{"image":"selection-2.png"}' }, a.image),
    ).toBeNull();
    expect(parseSelection(a.element, { ...a.image, name: "selection-2.png" })).toBeNull();
    expect(pairSelections(`${a.picture} words ${a.mark}`, records)).toBeNull();
    expect(pairSelections(`${a.mark} ${a.picture}`, records)).toBeNull();
    const mixed = new Map(records).set(b.element.contextId, { ...b.element, styles: "" });
    expect(pairSelections(`Move ${a.pair} beside ${b.pair}`, mixed)?.text).toBe(
      `Move ${a.mark} beside ${b.pair}`,
    );
  });
  it("only looks up files inside the thread workspace", () => {
    expect(workspaceSource("/project/src/File.tsx", "/project")).toBe("src/File.tsx");
    expect(workspaceSource("./src/File.tsx", "/project")).toBe("src/File.tsx");
    for (const path of [
      "/project-two/File.tsx",
      "../file",
      "./~/file",
      ".//file",
      "src/../../file",
      "file:///file",
      "//share/file",
    ]) {
      expect(workspaceSource(path, "/project")).toBeNull();
    }
  });
});
