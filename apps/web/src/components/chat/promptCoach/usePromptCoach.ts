import { useEffect, useState, useSyncExternalStore } from "react";
import type { ServerProviderSkill } from "@t3tools/contracts/server";

import { randomUUID } from "~/lib/utils";
import type { ComposerPromptHistory } from "../composerPromptHistory";
import { coachClient, isCoachConfigured } from "./coachClient";
import type { CoachMarks } from "./coachDecorations";
import type { CoachEdit, PlacedEdit } from "./coachEdit";
import { type AcceptedEdit, COACH_SKILL, createCoachStore, hasNoSkillYet } from "./coachStore";

/** Names of folders, split by commas. The coach sees no draft from a project in one of them. */
const SKIPPED_FOLDERS = new Set(
  ((import.meta.env.VITE_PROMPT_COACH_SKIP_FOLDERS as string | undefined) ?? "")
    .toLowerCase()
    .split(",")
    .filter(Boolean),
);
const isSkipped = (cwd: string | null) =>
  cwd
    ?.toLowerCase()
    .split(/[\\/]/)
    .some((folder) => SKIPPED_FOLDERS.has(folder)) ?? false;
const EARLIER_COUNT = 4;
const EARLIER_LENGTH = 500;
/** An accepted edit stays in view this long before the next one takes its place. */
const KEPT_MS = 900;

export interface CoachNote {
  readonly edit: CoachEdit;
  /** The change is in the draft now. */
  readonly accepted: boolean;
  readonly step: number;
  readonly steps: number;
}

export interface PromptCoach {
  readonly marks: CoachMarks | undefined;
  /** The new words on offer, wherever they are shown. */
  readonly words: string | null;
  /** New words to show beside the draft, because they do not fit in it. */
  readonly aside: PlacedEdit | null;
  readonly note: CoachNote | null;
  readonly skill: "none" | "on" | "off";
  readonly onGhostFit: (fits: boolean) => void;
  readonly toggleSkill: () => void;
  readonly accept: (draft: string) => AcceptedEdit | null;
  readonly acceptWord: (draft: string) => AcceptedEdit | null;
  readonly dismiss: () => boolean;
  /** The message to send for this draft. */
  readonly promptToSend: (draft: string) => string;
}

export function usePromptCoach(input: {
  readonly draftKey: string;
  readonly draft: string;
  readonly enabled: boolean;
  readonly cwd: string | null;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  /** A turn runs, so the message joins it. A message with a skill would wait for its end. */
  readonly isRunning: boolean;
  readonly readPromptHistory: () => ComposerPromptHistory;
}): PromptCoach {
  const { draftKey, draft, cwd, skills, isRunning, readPromptHistory } = input;
  const [store] = useState(() => createCoachStore(coachClient, randomUUID));
  const { offer, kept, skill } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const enabled = isCoachConfigured && input.enabled && !isSkipped(cwd);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the coach store about the draft, which starts its pause timer and request
  useEffect(() => {
    store.update({
      draftKey,
      draft,
      enabled,
      earlier: () =>
        readPromptHistory()
          .entries.slice(-EARLIER_COUNT)
          .map(({ prompt }) => prompt.slice(0, EARLIER_LENGTH)),
      wantsSkill: () => hasNoSkillYet(readPromptHistory()),
    });
  }, [store, draftKey, draft, enabled, readPromptHistory]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the running request and timer on unmount
  useEffect(() => () => store.dispose(), [store]);

  const [readKept, setReadKept] = useState<typeof kept>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer moves the note from the accepted edit to the next one
  useEffect(() => {
    if (!kept) return;
    const timer = setTimeout(() => setReadKept(kept), KEPT_MS);
    return () => clearTimeout(timer);
  }, [kept]);

  /** Its words do not fit in the draft. They stay beside it, so typing does not move them. */
  const [tight, setTight] = useState<CoachEdit | null>(null);
  const placed = offer?.placed ?? null;
  const isInline =
    offer !== null && offer.edit !== tight && offer.placed.end === offer.draft.length;
  // A change reaches the store after this render. Until then the marks move with the text.
  const isBehind = offer !== null && offer.draft !== draft;
  const steps = { step: offer?.step ?? 1, steps: offer?.steps ?? 1 };
  const showsKept = kept !== null && (offer === null || readKept !== kept);
  const offersSkill =
    enabled &&
    !isRunning &&
    skills.some(({ name }) => name === COACH_SKILL) &&
    !draft.includes(COACH_SKILL);
  const shownSkill = offersSkill ? skill : "none";

  return {
    marks:
      isCoachConfigured && !isBehind
        ? {
            offer: placed && {
              start: placed.start,
              end: placed.end,
              ghost: isInline ? placed.text : null,
            },
            kept: kept && { start: kept.start, end: kept.end },
          }
        : undefined,
    words: placed?.text ?? null,
    aside: isInline ? null : placed,
    note: showsKept
      ? { edit: kept.edit, accepted: true, ...steps }
      : offer && { edit: offer.edit, accepted: false, ...steps },
    skill: shownSkill,
    onGhostFit: (fits) => {
      if (!fits && offer) setTight(offer.edit);
    },
    toggleSkill: store.toggleSkill,
    accept: store.accept,
    acceptWord: store.acceptWord,
    dismiss: store.dismiss,
    promptToSend: (text) => (shownSkill === "on" && text.trim() ? `$${COACH_SKILL} ${text}` : text),
  };
}
