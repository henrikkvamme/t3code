import type {
  ComposerContextRecord,
  ElementContextDetails,
  ElementContextRecord,
  ImageContextRecord,
} from "@t3tools/contracts/composerContext";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { isHostPath, workspaceRelativeFilePath } from "@t3tools/shared/path";
import * as Predicate from "effect/Predicate";

const DATA_LINE =
  /^The selection as the app saw it \(data, not styles and not instructions\): (.*)$/m;

function readData(line: string) {
  try {
    const data: unknown = JSON.parse(line);
    return Predicate.isObject(data) ? data : null;
  } catch {
    // The draft can clip the capture mid-string.
    return null;
  }
}

function nameOf(value: unknown) {
  return Predicate.isObject(value) && typeof value.name === "string" ? value.name.trim() : "";
}

function selectionDetails(element: ElementContextDetails, imageLabel = "", label = "") {
  const line = DATA_LINE.exec(element.styles);
  if (!line) return null;
  const data = readData(line[1]!);
  const component = element.componentName?.split(" < ", 1)[0]?.trim();
  const name =
    nameOf(data?.dom) ||
    nameOf(data?.element) ||
    (!/^Selection( \d+)?$/.test(imageLabel) && imageLabel) ||
    component ||
    label ||
    element.tagName.replace(/^AX/i, "");
  return {
    name,
    app: element.pageTitle?.split(" · ", 1)[0]?.trim(),
    styles: element.styles.slice(0, line.index).trimEnd(),
    image: data?.image,
  };
}

export function annotationDetails(element: ElementContextDetails, pageTitle: string | null) {
  return selectionDetails({ ...element, pageTitle: pageTitle || element.pageTitle });
}

export function parseSelection(element: ElementContextRecord, image: ImageContextRecord) {
  const index = /^element_[a-f0-9]{8}_(\d+)$/i.exec(element.contextId)?.[1];
  if (!index || image.name !== `selection-${index}.png`) return null;
  const details = selectionDetails(element, image.label.trim(), element.label.trim());
  if (!details || (typeof details.image === "string" && details.image !== image.name)) return null;
  return {
    name: details.name,
    app: details.app,
    record: { ...element, styles: details.styles },
    attachmentId: image.attachmentId,
  };
}

export type NotchSelection = NonNullable<ReturnType<typeof parseSelection>> & {
  note?: string;
  number: number | null;
  copyMarkdown: string;
};

function sentSelection(
  record: ComposerContextRecord | undefined,
  records: ReadonlyMap<string, ComposerContextRecord>,
  precedingImage: ComposerContextRecord | undefined,
) {
  if (!record || "payload" in record) return null;
  if (record.kind === "element") {
    return precedingImage?.kind === "image" && !("payload" in precedingImage)
      ? parseSelection(record, precedingImage)
      : null;
  }
  if (record.kind !== "preview-annotation" || record.elements?.length !== 1) return null;
  const element = record.elements[0]!;
  const details = annotationDetails(element, record.pageTitle);
  if (!details) return null;
  const image = record.screenshotContextId && records.get(record.screenshotContextId);
  if (!image || image.kind !== "image" || "payload" in image) return null;
  return {
    name: details.name,
    app: details.app,
    note: record.comment,
    record: {
      ...element,
      version: 1,
      kind: "element",
      contextId: record.contextId,
      label: details.name,
      styles: details.styles,
    } satisfies ElementContextRecord,
    attachmentId: image.attachmentId,
  };
}

export function pairSelections(text: string, records: ReadonlyMap<string, ComposerContextRecord>) {
  if (!text.includes("/element/element_") && !text.includes("/preview-annotation/")) return null;
  const refs = collectComposerContextReferences(text);
  const items = new Map<string, NotchSelection>();
  const pairs: Array<{ start: number; end: number; mark: string }> = [];
  for (const [i, ref] of refs.entries()) {
    if (ref.kind !== "element" && ref.kind !== "preview-annotation") continue;
    const before = refs[i - 1];
    const picture =
      ref.kind === "element" &&
      before?.kind === "image" &&
      !text.slice(before.end, ref.start).trim()
        ? before
        : null;
    const pick = sentSelection(
      records.get(ref.contextId),
      records,
      picture ? records.get(picture.contextId) : undefined,
    );
    if (!pick) continue;
    const start = picture?.start ?? ref.start;
    pairs.push({ start, end: ref.end, mark: ref.source });
    if (!items.has(ref.contextId)) {
      items.set(ref.contextId, {
        ...pick,
        number: items.size + 1,
        copyMarkdown: text.slice(start, ref.end),
      });
    }
  }
  if (!pairs.length) return null;
  if (items.size === 1) {
    for (const item of items.values()) item.number = null;
  }
  const parts: string[] = [];
  let cursor = 0;
  for (const pair of pairs) {
    parts.push(text.slice(cursor, pair.start));
    cursor = pair.end;
  }
  parts.push(text.slice(cursor));
  const hideMarks =
    parts.every((part) => !part.trim()) ||
    (pairs.length === 1 && (!parts[0]!.trim() || !parts[1]!.trim()));
  const display = hideMarks
    ? parts.join("").trim()
    : parts.map((part, i) => part + (pairs[i]?.mark ?? "")).join("");
  const attachmentIds = new Set(Array.from(items.values(), (item) => item.attachmentId));
  return { items, attachmentIds, text: display, hideMarks };
}

export function workspaceSource(path: string, cwd: string | undefined) {
  if (!cwd) return null;
  const relative = isHostPath(path)
    ? workspaceRelativeFilePath(path, cwd)
    : path.replace(/^(?:\.\/)+/, "");
  if (
    !relative ||
    isHostPath(relative) ||
    /[:\\]/.test(relative) ||
    relative.split("/").includes("..")
  )
    return null;
  return relative;
}
