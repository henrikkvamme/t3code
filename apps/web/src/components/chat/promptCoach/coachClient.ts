import { type CoachEdit, parseCoachLine } from "./coachEdit";

/** The coach runs outside T3 Code. Without this address the feature is off. */
const COACH_URL = (import.meta.env.VITE_PROMPT_COACH_URL as string | undefined)?.replace(/\/$/, "");

export const isCoachConfigured = Boolean(COACH_URL);

export interface CoachPrinciple {
  readonly kind: string;
  readonly title: string;
  readonly lesson: string;
  readonly example: { readonly before: string; readonly after: string };
  readonly source: { readonly label: string; readonly url: string };
}

export interface CoachClient {
  /** Calls `onEdit` for each edit as it arrives. */
  readonly suggest: (
    input: { readonly id: string; readonly draft: string; readonly earlier: readonly string[] },
    signal: AbortSignal,
    onEdit: (edit: CoachEdit) => void,
  ) => Promise<void>;
  /** Tells the coach what happened to an edit, so its prompt can be tuned on real choices. */
  readonly outcome: (id: string, edit: CoachEdit, outcome: string) => void;
}

const post = (path: string, body: object, init?: RequestInit) =>
  fetch(`${COACH_URL}${path}`, {
    ...init,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

export const coachClient: CoachClient = {
  async suggest(input, signal, onEdit) {
    const response = await post("/suggest", input, { signal });
    if (!response.ok || !response.body) return;
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = "";
    for (;;) {
      const { done, value } = await reader.read();
      pending += value ?? "";
      const lines = pending.split("\n");
      pending = done ? "" : lines.pop()!;
      for (const line of lines) {
        const edit = parseCoachLine(line);
        if (edit) onEdit(edit);
      }
      if (done) return;
    }
  },
  outcome(id, edit, outcome) {
    void post(
      "/outcome",
      { id, kind: edit.kind, put: edit.put, outcome },
      { keepalive: true },
    ).catch(() => {});
  },
};

let principles: Promise<ReadonlyMap<string, CoachPrinciple>> | null = null;

/** Loaded once; a failed load is tried again on the next call. */
export function loadPrinciples(): Promise<ReadonlyMap<string, CoachPrinciple>> {
  principles ??= fetch(`${COACH_URL}/principles`)
    .then((response) => response.json() as Promise<CoachPrinciple[]>)
    .then((list) => new Map(list.map((principle) => [principle.kind, principle])))
    .catch((error: unknown) => {
      principles = null;
      throw error;
    });
  return principles;
}
