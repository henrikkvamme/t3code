import type { CoachClient } from "./coachClient";
import {
  applyEdit,
  type CoachEdit,
  firstWord,
  isWorthAsking,
  type PlacedEdit,
  placeEdit,
  questionRange,
} from "./coachEdit";

/** Skill the coach puts in front of real work when the message is sent. */
export const COACH_SKILL = "poteto-mode";
const SKILL_KIND = "POTETO";
/** Long enough to be a pause between thoughts, not between words. */
const PAUSE_MS = 420;
/** After this many edits a draft is left alone. */
const MAX_OFFERS = 4;

export interface CoachOffer {
  readonly id: string;
  readonly edit: CoachEdit;
  readonly placed: PlacedEdit;
  /** Position among the edits of this answer, from 1. */
  readonly step: number;
  readonly steps: number;
}

export interface CoachSnapshot {
  readonly offer: CoachOffer | null;
  /** The edit just accepted. It stays readable until typing goes on. */
  readonly kept: { readonly edit: CoachEdit; readonly start: number; readonly end: number } | null;
  readonly skill: "none" | "on" | "off";
}

const IDLE: CoachSnapshot = { offer: null, kept: null, skill: "none" };

export interface CoachInput {
  readonly draftKey: string;
  readonly draft: string;
  readonly enabled: boolean;
  readonly earlier: () => readonly string[];
}

export interface AcceptedEdit {
  readonly placed: PlacedEdit;
  /** Selected after the accept, in the new draft. */
  readonly selection: { readonly start: number; readonly end: number } | null;
}

const editKey = (edit: CoachEdit) => `${edit.kind}\u0000${edit.find}`;

/** Follows one composer: asks when typing pauses, and holds what is on offer. */
export function createCoachStore(client: CoachClient, newId: () => string) {
  let snapshot = IDLE;
  const listeners = new Set<() => void>();
  let draftKey = "";
  let draft = "";
  let enabled = false;
  let request: { id: string; controller: AbortController } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Edits of the current answer that wait behind the one on offer. */
  let waiting: CoachEdit[] = [];
  let step = 1;
  let offers = 0;
  let settled = new Set<string>();

  const set = (next: Partial<CoachSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    for (const listener of listeners) listener();
  };

  const stopAsking = () => {
    clearTimeout(timer);
    request?.controller.abort();
    request = null;
    waiting = [];
  };

  const reset = () => {
    stopAsking();
    offers = 0;
    settled = new Set();
    if (snapshot !== IDLE) {
      snapshot = IDLE;
      for (const listener of listeners) listener();
    }
  };

  /** Puts the next edit that still fits the draft on offer. */
  const offerNext = (id: string) => {
    while (waiting.length > 0) {
      const edit = waiting.shift()!;
      const placed = settled.has(editKey(edit)) ? null : placeEdit(draft, edit);
      if (!placed) continue;
      offers += 1;
      set({ offer: { id, edit, placed, step, steps: step + waiting.length } });
      return;
    }
    set({ offer: null });
  };

  const ask = async (earlier: CoachInput["earlier"]) => {
    const current = { id: newId(), controller: new AbortController() };
    request = current;
    step = 1;
    let skill = false;
    try {
      await client.suggest(
        { id: current.id, draft, earlier: earlier() },
        current.controller.signal,
        (edit) => {
          if (request !== current) return;
          if (edit.kind === SKILL_KIND) {
            skill = true;
            if (snapshot.skill === "none") set({ skill: "on" });
            return;
          }
          waiting.push(edit);
          if (!snapshot.offer) offerNext(current.id);
          else set({ offer: { ...snapshot.offer, steps: step + waiting.length } });
        },
      );
      if (request === current && !skill && snapshot.skill === "on") set({ skill: "none" });
    } catch {
      // Unreachable or cancelled. The composer works the same without a suggestion.
    }
  };

  const settle = (outcome: string) => {
    const { offer } = snapshot;
    if (!offer) return;
    settled.add(editKey(offer.edit));
    client.outcome(offer.id, offer.edit, outcome);
  };

  /** The change to make in the composer, or null when nothing fits `current`. */
  const accept = (current: string): AcceptedEdit | null => {
    const { offer } = snapshot;
    if (!offer || !enabled || current !== draft) return null;
    const { placed, edit } = offer;
    settle("accepted");
    draft = applyEdit(draft, placed);
    const question = questionRange(placed.text);
    const selection = question && {
      start: placed.start + question.start,
      end: placed.start + question.end,
    };
    // The answer to a question changes the draft, so the edits behind it are out of date.
    if (question) stopAsking();
    step += 1;
    set({
      offer: null,
      kept: { edit, start: placed.start, end: placed.start + placed.text.length },
    });
    if (!question) offerNext(offer.id);
    return { placed, selection };
  };

  return {
    accept,

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => snapshot,

    update(input: CoachInput) {
      if (input.draftKey !== draftKey) {
        reset();
        // A draft that was already there is not one that someone is writing now.
        draftKey = input.draftKey;
        draft = input.draft;
        enabled = input.enabled;
        return;
      }
      if (!input.enabled) {
        enabled = false;
        draft = input.draft;
        stopAsking();
        if (snapshot.offer || snapshot.kept) set({ offer: null, kept: null });
        return;
      }
      enabled = true;
      const previous = draft;
      if (input.draft === previous) return;
      draft = input.draft;

      if (draft.trim() === "") {
        settle("sent");
        reset();
        return;
      }
      const { offer } = snapshot;
      const typed = draft.startsWith(previous) ? draft.slice(previous.length) : "";
      if (offer && typed && offer.placed.end === previous.length) {
        const { start, end, text } = offer.placed;
        // Typing the suggested words moves through them, like any ghost text.
        if (start === end && text.startsWith(typed) && text !== typed) {
          set({
            offer: {
              ...offer,
              placed: { start: draft.length, end: draft.length, text: text.slice(typed.length) },
            },
          });
          return;
        }
      }
      settle("typed on");
      stopAsking();
      if (snapshot.offer || snapshot.kept) set({ offer: null, kept: null });
      if (offers < MAX_OFFERS && isWorthAsking(draft)) {
        timer = setTimeout(() => void ask(input.earlier), PAUSE_MS);
      }
    },

    acceptWord(current: string): AcceptedEdit | null {
      const { offer } = snapshot;
      if (!offer || !enabled || current !== draft || offer.placed.end !== draft.length) {
        return null;
      }
      const { placed } = offer;
      if (draft.slice(placed.start).trim() !== "") return null;
      const word = firstWord(placed.text);
      if (word === placed.text) return accept(current);
      const step = { ...placed, text: word };
      draft = applyEdit(draft, step);
      set({
        offer: {
          ...offer,
          placed: { start: draft.length, end: draft.length, text: placed.text.slice(word.length) },
        },
      });
      return { placed: step, selection: null };
    },

    /** Turns the offer down, or closes the note about an accepted one. */
    dismiss(): boolean {
      const { offer, kept } = snapshot;
      if (!offer) {
        if (kept) set({ kept: null });
        return kept !== null;
      }
      settle("dismissed");
      step += 1;
      set({ kept: null });
      offerNext(offer.id);
      return true;
    },

    toggleSkill() {
      if (snapshot.skill !== "none") set({ skill: snapshot.skill === "on" ? "off" : "on" });
    },

    dispose: stopAsking,
  };
}

export type CoachStore = ReturnType<typeof createCoachStore>;
