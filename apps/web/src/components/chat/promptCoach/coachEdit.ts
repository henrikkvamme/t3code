/** One change the coach proposes. An empty `find` adds to the end of the draft. */
export interface CoachEdit {
  readonly kind: string;
  readonly find: string;
  readonly put: string;
  readonly why: string;
}

/** Where an edit lands: draft[start, end) becomes `text`. */
export interface PlacedEdit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const isWordChar = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}]/u.test(char);
/** True when position `at` does not cut a word of `text` in two. */
const isWordEdge = (text: string, at: number) =>
  !(isWordChar(text[at - 1]) && isWordChar(text[at]));

function placeAtEnd(draft: string, put: string): PlacedEdit {
  const words = draft.trimEnd();
  if (draft.slice(words.length).includes("\n")) {
    return { start: draft.length, end: draft.length, text: put };
  }
  // A full stop would become part of a link, and a question to fill in is not a new sentence.
  const needsNoStop = /[.!?:,;…]$|\bhttps?:\/\/\S+$/.test(words) || put.startsWith("[");
  const joiner = words === "" ? "" : needsNoStop ? " " : ". ";
  if (draft.slice(words.length) === joiner) {
    return { start: draft.length, end: draft.length, text: put };
  }
  return { start: words.length, end: draft.length, text: joiner + put };
}

/**
 * Finds the smallest change in the current draft, so words that stay are not shown as replaced.
 * Null when the draft no longer has exactly one place for the edit.
 */
export function placeEdit(draft: string, edit: CoachEdit): PlacedEdit | null {
  if (edit.put.trim() === "") return null;
  if (edit.find === "") return placeAtEnd(draft, edit.put);
  let start = draft.indexOf(edit.find);
  if (start < 0 || draft.includes(edit.find, start + 1)) return null;
  let end = start + edit.find.length;
  if (!(isWordEdge(draft, start) && isWordEdge(draft, end))) return null;
  let text = edit.put;

  let same = 0;
  while (same < edit.find.length && edit.find[same] === text[same]) same += 1;
  while (same > 0 && !(isWordEdge(edit.find, same) && isWordEdge(text, same))) same -= 1;
  start += same;
  text = text.slice(same);
  const old = draft.slice(start, end);
  let tail = 0;
  while (tail < old.length && tail < text.length && old.at(-1 - tail) === text.at(-1 - tail)) {
    tail += 1;
  }
  while (
    tail > 0 &&
    !(isWordEdge(old, old.length - tail) && isWordEdge(text, text.length - tail))
  ) {
    tail -= 1;
  }
  end -= tail;
  text = text.slice(0, text.length - tail);
  return text === draft.slice(start, end) ? null : { start, end, text };
}

export const applyEdit = (draft: string, { start, end, text }: PlacedEdit) =>
  draft.slice(0, start) + text + draft.slice(end);

/**
 * Places an edit in a draft that changed since `origin`, where it was placed before. Typing the
 * words of an edit at the end moves through them, and deleting goes back through them.
 */
export function followEdit(
  draft: string,
  edit: CoachEdit,
  origin: string,
): { readonly placed: PlacedEdit; readonly origin: string } | null {
  const first = draft === origin ? null : placeEdit(origin, edit);
  if (first?.end === origin.length) {
    const target = applyEdit(origin, first);
    const at = draft.length;
    if (at >= first.start && at < target.length && target.startsWith(draft)) {
      return { placed: { start: at, end: at, text: target.slice(at) }, origin };
    }
    // Words of one's own in place of the rest: adding the whole edit again would repeat the start.
    const ownFrom = target.length - edit.put.length;
    if (edit.find === "" && draft.startsWith(target.slice(0, ownFrom + 1))) return null;
  }
  const placed = placeEdit(draft, edit);
  return placed && { placed, origin: draft };
}

/** The bracketed question in accepted text, so the answer can be typed over it. */
export function questionRange(text: string): { start: number; end: number } | null {
  const match = /\[[^[\]]+\]/.exec(text);
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}

/** The next word of a suggestion, with the space before it. */
export const firstWord = (text: string) => /^\s*\S+/.exec(text)?.[0] ?? text;

/** A draft worth a look: a few words of prose, not a command, a skill call or a paste. */
export function isWorthAsking(draft: string): boolean {
  const text = draft.trim();
  return (
    text.length >= 12 &&
    text.length <= 6_000 &&
    text.split(/\s+/).length >= 3 &&
    !/^\/\S/.test(text)
  );
}

export function parseCoachLine(line: string): CoachEdit | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { kind, find, put, why } = value as Record<string, unknown>;
  if (typeof kind !== "string") return null;
  return {
    kind,
    find: typeof find === "string" ? find : "",
    put: typeof put === "string" ? put : "",
    why: typeof why === "string" ? why : "",
  };
}
