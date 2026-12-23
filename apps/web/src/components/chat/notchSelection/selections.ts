import type {
  ComposerContextRecord,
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
    // Notch clips the field at 7,900 characters, sometimes mid-string.
    return null;
  }
}

function nameOf(value: unknown) {
  return Predicate.isObject(value) && typeof value.name === "string" ? value.name.trim() : "";
}

export function parseSelection(element: ElementContextRecord, image: ImageContextRecord) {
  const index = /^element_[a-f0-9]{8}_(\d+)$/i.exec(element.contextId)?.[1];
  if (!index || image.name !== `selection-${index}.png`) return null;
  const line = DATA_LINE.exec(element.styles);
  if (!line) return null;
  const data = readData(line[1]!);
  if (typeof data?.image === "string" && data.image !== image.name) return null;
  const component = element.componentName?.split(" < ", 1)[0]?.trim();
  const label = image.label.trim();
  const name =
    nameOf(data?.dom) ||
    nameOf(data?.element) ||
    (!/^Selection( \d+)?$/.test(label) && label) ||
    component ||
    element.label.trim() ||
    element.tagName.replace(/^AX/, "");
  return {
    name,
    app: element.pageTitle?.split(" · ", 1)[0]?.trim(),
    record: { ...element, styles: element.styles.slice(0, line.index).trimEnd() },
    attachmentId: image.attachmentId,
  };
}

export type NotchSelection = NonNullable<ReturnType<typeof parseSelection>> & {
  number: number | null;
  copyMarkdown: string;
};

export function pairSelections(text: string, records: ReadonlyMap<string, ComposerContextRecord>) {
  if (!text.includes("/element/element_")) return null;
  const refs = collectComposerContextReferences(text);
  const items = new Map<string, NotchSelection>();
  const pairs: Array<{ start: number; end: number; mark: string }> = [];
  for (const [i, ref] of refs.entries()) {
    const before = refs[i - 1];
    if (
      ref.kind !== "element" ||
      before?.kind !== "image" ||
      text.slice(before.end, ref.start).trim()
    )
      continue;
    const element = records.get(ref.contextId);
    const image = records.get(before.contextId);
    if (
      element?.kind !== "element" ||
      "payload" in element ||
      image?.kind !== "image" ||
      "payload" in image
    )
      continue;
    const pick = parseSelection(element, image);
    if (!pick) continue;
    pairs.push({ start: before.start, end: ref.end, mark: ref.source });
    if (!items.has(ref.contextId)) {
      items.set(ref.contextId, {
        ...pick,
        number: items.size + 1,
        copyMarkdown: text.slice(before.start, ref.end),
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
