import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { CoachClient } from "./coachClient";
import { applyEdit, type CoachEdit, isWorthAsking, placeEdit } from "./coachEdit";
import { createCoachStore } from "./coachStore";

const edit = (find: string, put: string, kind = "DONE"): CoachEdit => ({
  kind,
  find,
  put,
  why: "",
});
const place = (draft: string, change: CoachEdit) => {
  const placed = placeEdit(draft, change);
  return placed && { ...placed, result: applyEdit(draft, placed) };
};

describe("placeEdit", () => {
  it("joins added text to the end of the draft", () => {
    expect(place("make a logo", edit("", "show me three."))?.result).toBe(
      "make a logo. show me three.",
    );
    expect(place("make a logo! ", edit("", "show me three."))?.result).toBe(
      "make a logo! show me three.",
    );
    expect(place("make a logo\n", edit("", "show me three."))?.result).toBe(
      "make a logo\nshow me three.",
    );
  });

  it("keeps the words that do not change out of the edit", () => {
    expect(place("pair my app to kif", edit("to kif", "to kif [home wifi?]"))).toMatchObject({
      start: 18,
      end: 18,
      text: " [home wifi?]",
    });
    expect(place("make it reliable now", edit("reliable", "really quick"))).toMatchObject({
      start: 8,
      end: 16,
      text: "really quick",
    });
  });

  it("drops an edit with no single place in the draft", () => {
    expect(place("fast and fast", edit("fast", "quick"))).toBeNull();
    expect(place("slow", edit("fast", "quick"))).toBeNull();
    expect(place("fast", edit("fast", "fast"))).toBeNull();
  });
});

describe("isWorthAsking", () => {
  it("skips short replies and commands", () => {
    expect(isWorthAsking("yes merge it")).toBe(true);
    expect(isWorthAsking("yes please")).toBe(false);
    expect(isWorthAsking("/compact the thread now")).toBe(false);
  });
});

describe("coach store", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const setup = (answer: readonly CoachEdit[]) => {
    const asked: string[] = [];
    const signals: AbortSignal[] = [];
    const outcomes: string[] = [];
    const client: CoachClient = {
      suggest: async ({ draft }, signal, onEdit) => {
        asked.push(draft);
        signals.push(signal);
        for (const next of answer) onEdit(next);
      },
      outcome: (_id, { put }, outcome) => void outcomes.push(`${outcome}: ${put}`),
    };
    const store = createCoachStore(client, () => "id");
    const type = (draft: string, enabled = true) =>
      store.update({ draftKey: "a", draft, enabled, earlier: () => [] });
    type("");
    return { store, type, asked, signals, outcomes };
  };

  it("asks once, after typing pauses", async () => {
    const { type, asked } = setup([]);
    type("make the site");
    await vi.advanceTimersByTimeAsync(200);
    type("make the site faster");
    await vi.advanceTimersByTimeAsync(600);
    expect(asked).toEqual(["make the site faster"]);
  });

  it("walks through the edits with accept", async () => {
    const { store, type, outcomes } = setup([
      edit("reliable", "safe to run twice"),
      edit("", "show me first."),
    ]);
    type("make the import reliable");
    await vi.advanceTimersByTimeAsync(600);
    expect(store.getSnapshot().offer).toMatchObject({ step: 1, steps: 2 });
    expect(store.accept("make the import reliable")?.placed.text).toBe("safe to run twice");
    expect(store.getSnapshot().offer).toMatchObject({
      step: 2,
      steps: 2,
      placed: { text: ". show me first." },
    });
    expect(store.dismiss()).toBe(true);
    expect(store.getSnapshot().offer).toBeNull();
    expect(outcomes).toEqual(["accepted: safe to run twice", "dismissed: show me first."]);
  });

  it("does not ask again about the draft an accept produced", async () => {
    const { store, type, asked } = setup([edit("", "show me first.")]);
    type("clean up the old files");
    await vi.advanceTimersByTimeAsync(600);
    expect(store.accept("an older draft")).toBeNull();
    store.accept("clean up the old files");
    type("clean up the old files. show me first.");
    await vi.advanceTimersByTimeAsync(600);
    expect(asked).toHaveLength(1);
    expect(store.getSnapshot().kept?.edit.put).toBe("show me first.");
  });

  it("selects the question an accept put in the draft", async () => {
    const { store, type } = setup([edit("for me", "for me [budget?]", "ASK")]);
    type("find a monitor for me");
    await vi.advanceTimersByTimeAsync(600);
    const accepted = store.accept("find a monitor for me");
    expect(accepted?.selection).toEqual({ start: 22, end: 31 });
  });

  it("lets typing and single words move through added text", async () => {
    const { store, type } = setup([edit("", "show me first.")]);
    type("clean up the old files");
    await vi.advanceTimersByTimeAsync(600);
    type("clean up the old files.");
    expect(store.getSnapshot().offer?.placed.text).toBe(" show me first.");
    expect(store.acceptWord("clean up the old files.")?.placed.text).toBe(" show");
    type("clean up the old files. show");
    expect(store.getSnapshot().offer?.placed.text).toBe(" me first.");
    type("clean up the old files. show ");
    type("clean up the old files. show m");
    expect(store.getSnapshot().offer?.placed.text).toBe("e first.");
  });

  it("cancels the request and hides the offer when typing goes on", async () => {
    const { store, type, signals, outcomes } = setup([edit("", "show me first.")]);
    type("clean up the old files");
    await vi.advanceTimersByTimeAsync(600);
    type("clean up the old files and");
    expect(signals[0]?.aborted).toBe(true);
    expect(store.getSnapshot().offer).toBeNull();
    expect(outcomes).toEqual(["typed on: show me first."]);
  });

  it("keeps the skill off after it was turned off", async () => {
    const { store, type } = setup([edit("", "", "POTETO")]);
    type("build the export page");
    await vi.advanceTimersByTimeAsync(600);
    expect(store.getSnapshot().skill).toBe("on");
    store.toggleSkill();
    type("build the export page with csv");
    await vi.advanceTimersByTimeAsync(600);
    expect(store.getSnapshot().skill).toBe("off");
    type("");
    expect(store.getSnapshot().skill).toBe("none");
  });
});
