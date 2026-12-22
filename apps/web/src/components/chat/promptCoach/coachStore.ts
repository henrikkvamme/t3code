import type { ComposerPromptHistory } from "../composerPromptHistory";
import type { CoachClient } from "./coachClient";
import {
  applyEdit,
  type CoachEdit,
  firstWord,
  followEdit,
  isWorthAsking,
  type PlacedEdit,
  questionRange,
} from "./coachEdit";

/** Skill the coach puts in front of real work when the message is sent. */
export const COACH_SKILL = "poteto-mode";
const SKILL_KIND = "POTETO";
const NAMES_SKILL = new RegExp(`[$/]${COACH_SKILL}\\b`);

/**
 * The skill stays with a thread after one message that names it. Prompts that are not loaded may
 * name it too, so a long thread counts as one that has it.
 */
export const hasNoSkillYet = ({ entries, earlier }: ComposerPromptHistory) =>
  earlier === null && !entries.some(({ prompt }) => NAMES_SKILL.test(prompt));

/** Long enough to be a pause between thoughts, not between words. */
const PAUSE_MS = 420;
/** After this many times Escape a draft is left alone. */
const MAX_DECLINED = 3;

export interface CoachOffer {
  readonly id: string;
  readonly edit: CoachEdit;
  readonly placed: PlacedEdit;
  /** The draft it is placed in. */
  readonly draft: string;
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
  /** Whether this thread could still use the skill. Read when the coach asks for it. */
  readonly wantsSkill: () => boolean;
}

export interface AcceptedEdit {
  readonly placed: PlacedEdit;
  /** Selected after the accept, in the new draft. */
  readonly selection: { readonly start: number; readonly end: number } | null;
}

/** What the coach said about one draft. */
interface Answer {
  readonly id: string;
  readonly edits: readonly CoachEdit[];
  readonly skill: boolean;
}

const editKey = (edit: CoachEdit) => `${edit.kind}\u0000${edit.find}`;

/**
 * Follows one composer: asks when typing pauses, and holds what is on offer. An offer stays while
 * its edit still fits the draft, and comes back when the draft does.
 */
export function createCoachStore(client: CoachClient, newId: () => string) {
  let snapshot = IDLE;
  const listeners = new Set<() => void>();
  let draftKey = "";
  let draft = "";
  let enabled = false;
  let request: { id: string; controller: AbortController } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let answer: Answer | null = null;
  /** Edits of the current answer that were accepted or turned down. */
  let done = 0;
  /** The edit last shown and the draft it was placed in, to follow typing through its words. */
  let origin: { readonly edit: CoachEdit; readonly draft: string } | null = null;
  /** Complete answers by draft, so going back to a draft shows its offer at once. */
  let answers = new Map<string, Answer>();
  let declined = new Set<string>();
  let accepted = new Map<string, string>();

  const set = (next: Partial<CoachSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    for (const listener of listeners) listener();
  };

  const stopAsking = () => {
    clearTimeout(timer);
    request?.controller.abort();
    request = null;
  };

  const reset = () => {
    stopAsking();
    answer = null;
    done = 0;
    origin = null;
    answers = new Map();
    declined = new Set();
    accepted = new Map();
    if (snapshot !== IDLE) {
      snapshot = IDLE;
      for (const listener of listeners) listener();
    }
  };

  /** Turned down, or accepted and still in the draft. An accept that was undone is open again. */
  const isSettled = (edit: CoachEdit) => {
    const key = editKey(edit);
    const words = accepted.get(key);
    return declined.has(key) || (words !== undefined && draft.includes(words));
  };

  /** The first edit of the answer that is open and fits the draft. */
  const findOffer = (): CoachOffer | null => {
    if (!answer || !isWorthAsking(draft)) return null;
    const open = answer.edits.filter((edit) => !isSettled(edit));
    for (const edit of open) {
      const followed = followEdit(draft, edit, origin?.edit === edit ? origin.draft : draft);
      if (!followed) continue;
      origin = { edit, draft: followed.origin };
      const { placed } = followed;
      return { id: answer.id, edit, placed, draft, step: done + 1, steps: done + open.length };
    }
    return null;
  };

  const report = (offer: CoachOffer, outcome: string) =>
    client.outcome(offer.id, offer.edit, outcome);

  const take = (next: Answer) => {
    const { offer } = snapshot;
    if (next.id !== answer?.id) done = 0;
    // The same change in other words would only move what is being read.
    const edits = next.edits.map((edit) =>
      offer && edit.find !== "" && editKey(edit) === editKey(offer.edit) ? offer.edit : edit,
    );
    answer = { ...next, edits };
    const taken = findOffer();
    if (offer && taken?.edit !== offer.edit) report(offer, "typed on");
    set({ offer: taken });
  };

  const showSkill = (wanted: boolean) => {
    if (wanted && snapshot.skill === "none") set({ skill: "on" });
    if (!wanted && snapshot.skill === "on") set({ skill: "none" });
  };

  const ask = async ({ earlier, wantsSkill }: CoachInput) => {
    const current = { id: newId(), controller: new AbortController() };
    const asked = draft;
    request = current;
    let next: Answer = { id: current.id, edits: [], skill: false };
    try {
      await client.suggest(
        { id: current.id, draft: asked, earlier: earlier() },
        current.controller.signal,
        (edit) => {
          if (request !== current) return;
          if (edit.kind === SKILL_KIND) {
            if (!wantsSkill()) return;
            next = { ...next, skill: true };
            showSkill(true);
            return;
          }
          next = { ...next, edits: [...next.edits, edit] };
          take(next);
        },
      );
      if (request !== current) return;
      request = null;
      answers.set(asked, answer?.id === next.id ? answer : next);
      showSkill(next.skill);
      if (next.edits.length === 0) take(next);
    } catch {
      // Unreachable or cancelled. The composer works the same without a suggestion.
    }
  };

  /** Accept and Escape answer what is shown, so a newer question about the draft can stop. */
  const stopNewerQuestion = () => {
    clearTimeout(timer);
    if (request && request.id !== answer?.id) stopAsking();
  };

  /** The change to make in the composer, or null when nothing fits `current`. */
  const accept = (current: string): AcceptedEdit | null => {
    const { offer } = snapshot;
    if (!offer || !enabled || current !== draft) return null;
    const { placed, edit } = offer;
    report(offer, "accepted");
    stopNewerQuestion();
    draft = applyEdit(draft, placed);
    const question = questionRange(placed.text);
    // The answer replaces the question, so the words to look for later are not known.
    accepted.set(editKey(edit), question ? "" : edit.put.trim());
    done += 1;
    const selection = question && {
      start: placed.start + question.start,
      end: placed.start + question.end,
    };
    // The answer to a question changes the draft, so the edits behind it are out of date.
    if (question) {
      stopAsking();
      answer = null;
    }
    set({
      offer: findOffer(),
      kept: { edit, start: placed.start, end: placed.start + placed.text.length },
    });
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
      if (input.draft.trim() === "") {
        if (snapshot.offer) report(snapshot.offer, "sent");
        reset();
        draft = input.draft;
        enabled = input.enabled;
        return;
      }
      if (!input.enabled) {
        // The draft is compared again when the coach is back, so text from a menu or a voice counts.
        enabled = false;
        stopAsking();
        if (snapshot.offer || snapshot.kept) set({ offer: null, kept: null });
        return;
      }
      const wasEnabled = enabled;
      enabled = true;
      if (input.draft === draft) {
        if (!wasEnabled) set({ offer: findOffer() });
        return;
      }
      draft = input.draft;
      stopAsking();
      const known = answers.get(draft);
      if (known && known.edits.length > 0) {
        origin = null;
        answer = known;
        done = 0;
        showSkill(known.skill);
      }
      const offer = findOffer();
      if (offer || snapshot.offer || snapshot.kept) set({ offer, kept: null });
      const isFollowing = offer !== null && origin?.draft !== draft;
      if (isFollowing || declined.size >= MAX_DECLINED || !isWorthAsking(draft)) return;
      if (!known) {
        timer = setTimeout(() => void ask(input), PAUSE_MS);
      } else if (known.edits.length === 0) {
        // Only a pause here drops the offer; deleting often passes through such a draft.
        timer = setTimeout(() => {
          take(known);
          showSkill(known.skill);
        }, PAUSE_MS);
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
      stopNewerQuestion();
      draft = applyEdit(draft, step);
      set({ offer: findOffer() });
      return { placed: step, selection: null };
    },

    /** Turns the offer down, or closes the note about an accepted one. */
    dismiss(): boolean {
      const { offer, kept } = snapshot;
      if (!offer) {
        if (kept) set({ kept: null });
        return kept !== null;
      }
      report(offer, "dismissed");
      stopNewerQuestion();
      declined.add(editKey(offer.edit));
      done += 1;
      set({ offer: findOffer(), kept: null });
      return true;
    },

    toggleSkill() {
      if (snapshot.skill !== "none") set({ skill: snapshot.skill === "on" ? "off" : "on" });
    },

    dispose: stopAsking,
  };
}

export type CoachStore = ReturnType<typeof createCoachStore>;
