import "./promptCoach.css";

import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

/** What the coach draws in the editor. Positions are offsets in the Markdown draft. */
export interface CoachMarks {
  readonly offer: {
    readonly start: number;
    readonly end: number;
    /** New words drawn after the text; null when they are shown beside it. */
    readonly ghost: string | null;
  } | null;
  readonly kept: { readonly start: number; readonly end: number } | null;
}

interface DrawnMarks extends CoachMarks {
  /** Typing or deleting moved through the ghost, so its words are already on screen. */
  readonly still?: boolean;
  /** The text changed after these were drawn, so their positions are out of date. */
  readonly isMoved?: boolean;
}

interface CoachPluginState {
  readonly marks: DrawnMarks;
  readonly decorations: DecorationSet;
}

const NO_MARKS: DrawnMarks = { offer: null, kept: null };
const EMPTY: CoachPluginState = { marks: NO_MARKS, decorations: DecorationSet.empty };
const coachKey = new PluginKey<CoachPluginState>("prompt-coach");

/** Later words start later, up to a point: a long suggestion must not take longer to read. */
const wordDelay = (index: number) => `--coach-word:${Math.min(index, 14)}`;

function ghostElement(view: EditorView, text: string, still: boolean) {
  const { ownerDocument } = view.dom;
  const root = ownerDocument.createElement("span");
  root.className = still ? "coach-ghost coach-ghost-still" : "coach-ghost";
  root.setAttribute("aria-hidden", "true");
  // The space before the first word stays outside the colour.
  root.append(/^\s*/.exec(text)?.[0] ?? "");
  const added = ownerDocument.createElement("span");
  added.className = "coach-added";
  root.append(added);
  let index = 0;
  for (const part of text.trim().split(/(\s+)/)) {
    if (part.trim() === "") {
      added.append(part);
      continue;
    }
    const word = ownerDocument.createElement("span");
    word.style.cssText = wordDelay(index);
    word.textContent = part;
    added.append(word);
    index += 1;
  }
  const key = ownerDocument.createElement("kbd");
  key.style.cssText = wordDelay(index);
  key.textContent = "Tab";
  root.append(key);
  return root;
}

function insertionElement(view: EditorView) {
  const bar = view.dom.ownerDocument.createElement("span");
  bar.className = "coach-target coach-insert";
  return bar;
}

function decorate(doc: ProseMirrorNode, marks: DrawnMarks): CoachPluginState {
  const { kept, offer } = marks;
  const drawn: Decoration[] = [];
  if (kept) {
    doc.nodesBetween(kept.start, kept.end, (node, pos) => {
      if (!node.isText) return true;
      for (const match of (node.text ?? "").matchAll(/\S+\s*/g)) {
        const from = Math.max(kept.start, pos + match.index);
        const to = Math.min(kept.end, pos + match.index + match[0].length);
        if (from >= to) continue;
        drawn.push(
          Decoration.inline(from, to, { class: "coach-kept", style: wordDelay(drawn.length) }),
        );
      }
      return false;
    });
  }
  if (offer) {
    const { start, end, ghost } = offer;
    // A space that gives way to a full stop is not worth marking.
    if (doc.textBetween(start, end).trim() !== "") {
      drawn.push(Decoration.inline(start, end, { class: "coach-target coach-replaced" }));
    } else if (ghost === null) {
      drawn.push(Decoration.widget(end, insertionElement, { side: 1, key: "coach-insert" }));
    }
    if (ghost !== null) {
      // The editor can build the element again while typing goes on. Its words fade in once.
      let isStill = marks.still === true;
      const build = (view: EditorView) => {
        const element = ghostElement(view, ghost, isStill);
        isStill = true;
        return element;
      };
      drawn.push(
        Decoration.widget(end, build, {
          side: 1,
          key: `coach-ghost:${ghost}`,
          ignoreSelection: true,
        }),
      );
    }
  }
  return { marks, decorations: DecorationSet.create(doc, drawn) };
}

const sameMarks = (a: CoachMarks, b: CoachMarks) =>
  a.offer?.start === b.offer?.start &&
  a.offer?.end === b.offer?.end &&
  a.offer?.ghost === b.offer?.ghost &&
  a.kept?.start === b.kept?.start &&
  a.kept?.end === b.kept?.end;

export const PromptCoachExtension = Extension.create({
  name: "prompt-coach",
  addProseMirrorPlugins() {
    return [
      new Plugin<CoachPluginState>({
        key: coachKey,
        state: {
          init: () => EMPTY,
          apply(tr, current) {
            const next = tr.getMeta(coachKey) as DrawnMarks | undefined;
            if (next) return decorate(tr.doc, next);
            if (!tr.docChanged || current.marks === NO_MARKS) return current;
            // Typing the suggested words moves through them in the same frame.
            const { offer, isMoved } = current.marks;
            if (!isMoved && offer?.ghost && offer.start === offer.end) {
              const caret = tr.mapping.map(offer.end, 1);
              const typed = tr.doc.textBetween(offer.end, caret);
              if (typed && typed !== offer.ghost && offer.ghost.startsWith(typed)) {
                const ghost = offer.ghost.slice(typed.length);
                return decorate(tr.doc, {
                  offer: { start: caret, end: caret, ghost },
                  kept: null,
                  still: true,
                });
              }
            }
            // The rest moves along. The coach draws again when it has read the new draft.
            return {
              marks: { ...current.marks, isMoved: true },
              decorations: current.decorations.map(tr.mapping, tr.doc),
            };
          },
        },
        props: { decorations: (state) => coachKey.getState(state)?.decorations },
      }),
    ];
  },
});

/** Draws the marks, given in document positions. Returns false when nothing changed. */
export function drawCoachMarks(view: EditorView, marks: CoachMarks): boolean {
  const current = coachKey.getState(view.state);
  if (!current || (!current.marks.isMoved && sameMarks(current.marks, marks))) return false;
  const before = current.marks.offer?.ghost;
  const ghost = marks.offer?.ghost;
  const still = Boolean(before && ghost && (before.endsWith(ghost) || ghost.endsWith(before)));
  const drawn: DrawnMarks = { ...marks, still };
  view.dispatch(view.state.tr.setMeta(coachKey, drawn).setMeta("addToHistory", false));
  return true;
}

/** True when the suggested words do not make the editor taller. */
export function coachGhostFits(view: EditorView): boolean {
  const ghost = view.dom.querySelector<HTMLElement>(".coach-ghost");
  if (!ghost) return true;
  const height = view.dom.scrollHeight;
  // Out of the flow rather than hidden, which would start its animation again.
  ghost.style.position = "fixed";
  const without = view.dom.scrollHeight;
  ghost.style.position = "";
  return height <= without;
}
