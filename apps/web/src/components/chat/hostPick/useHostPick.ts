import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { type DraftId, useComposerDraftStore } from "../../../composerDraftStore";
import { readProject } from "../../../state/entities";
import { firstUsable, pickEnvironments } from "./pickEnvironments";

const pickForDraft = (draftId: DraftId) => {
  const { getComposerDraft, getDraftSession } = useComposerDraftStore.getState();
  const session = getDraftSession(draftId);
  const project = session && readProject(scopeProjectRef(session.environmentId, session.projectId));
  return pickEnvironments({
    draft: getComposerDraft(draftId)?.prompt ?? "",
    project: project?.title ?? "",
  });
};

// Keyed by the draft and not by its text, so typing asks nothing.
const pickAtom = Atom.family((draftId: DraftId) =>
  Atom.make(Effect.promise(() => pickForDraft(draftId))).pipe(Atom.setIdleTTL(0)),
);
const NOTHING_ASKED = Atom.make(AsyncResult.success<readonly EnvironmentId[]>([]));

/**
 * Asks once for a draft that has no machine yet. `askAgain` is for the send, when the text is
 * final and may name work that only one machine can do.
 */
export function useHostPick(
  draftId: DraftId | null,
  usable: readonly EnvironmentId[],
  current: EnvironmentId | null,
) {
  const asked = draftId !== null && usable.length > 0;
  const result = useAtomValue(asked ? pickAtom(draftId) : NOTHING_ASKED);
  return {
    pending: AsyncResult.isInitial(result) || result.waiting,
    environmentId: firstUsable(
      AsyncResult.getOrElse(result, () => []),
      usable,
      current,
    ),
    askAgain: pickForDraft,
  };
}
