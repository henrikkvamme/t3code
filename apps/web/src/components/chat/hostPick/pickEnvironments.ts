import { EnvironmentId } from "@t3tools/contracts/baseSchemas";

const ANSWER_WITHIN_MS = 1_000;
const DRAFT_LENGTH = 20_000;

/**
 * The machines that can do the work, the best one first. The service beside the prompt coach
 * decides. Empty when it does not answer in time, so a send never waits for it.
 */
export async function pickEnvironments(input: {
  readonly draft: string;
  readonly project: string;
}): Promise<readonly EnvironmentId[]> {
  const url = import.meta.env.VITE_PROMPT_COACH_URL as string | undefined;
  if (!url) return [];
  try {
    const response = await fetch(`${url.replace(/\/$/, "")}/pick`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...input, draft: input.draft.slice(0, DRAFT_LENGTH) }),
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
    });
    if (!response.ok) return [];
    const { environmentIds } = (await response.json()) as { environmentIds: string[] };
    return environmentIds.map((id) => EnvironmentId.make(id));
  } catch {
    return [];
  }
}

/** The first picked machine that can take the draft. Without one the draft stays where it is. */
export function firstUsable(
  picked: readonly EnvironmentId[],
  usable: readonly EnvironmentId[],
  current: EnvironmentId | null,
): EnvironmentId | null {
  return (
    picked.find((id) => usable.includes(id)) ??
    usable.find((id) => id === current) ??
    usable[0] ??
    null
  );
}
