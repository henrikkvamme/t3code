import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { CoachClient } from "./coachClient";
import { applyEdit, type CoachEdit, isWorthAsking, placeEdit } from "./coachEdit";
import { createCoachStore, hasNoSkillYet } from "./coachStore";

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
    expect(place("like https://a.no/b/", edit("", "show me three."))?.result).toBe(
      "like https://a.no/b/ show me three.",
    );
    expect(place("find a monitor ", edit("", "[budget?]"))).toMatchObject({
      start: 15,
      end: 15,
      text: "[budget?]",
    });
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

  const setup = (
    answer: readonly CoachEdit[] | ((draft: string) => readonly CoachEdit[]),
    wantsSkill = true,
  ) => {
    const asked: string[] = [];
    const signals: AbortSignal[] = [];
    const outcomes: string[] = [];
    let id = 0;
    const client: CoachClient = {
      suggest: async ({ draft }, signal, onEdit) => {
        asked.push(draft);
        signals.push(signal);
        for (const next of typeof answer === "function" ? answer(draft) : answer) onEdit(next);
      },
      outcome: (_id, { put }, outcome) => void outcomes.push(`${outcome}: ${put}`),
    };
    const store = createCoachStore(client, () => `id${(id += 1)}`);
    const type = (draft: string, enabled = true) =>
      store.update({
        draftKey: "a",
        draft,
        enabled,
        earlier: () => [],
        wantsSkill: () => wantsSkill,
      });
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

  it("goes back through added text when it is deleted", async () => {
    const { store, type, asked } = setup([edit("", "show me first.")]);
    type("clean up the old files");
    await vi.advanceTimersByTimeAsync(600);
    type("clean up the old files. sh");
    expect(store.getSnapshot().offer?.placed.text).toBe("ow me first.");
    type("clean up the old files. s");
    expect(store.getSnapshot().offer?.placed.text).toBe("how me first.");
    type("clean up the old files");
    expect(store.getSnapshot().offer?.placed.text).toBe(". show me first.");
    await vi.advanceTimersByTimeAsync(600);
    expect(asked).toHaveLength(1);
  });

  it("keeps the offer while typing goes on after it", async () => {
    const { store, type, outcomes } = setup([edit("reliable", "safe to run twice")]);
    type("make the import reliable");
    await vi.advanceTimersByTimeAsync(600);
    type("make the import reliable and nice");
    const { offer } = store.getSnapshot();
    expect(offer?.placed).toEqual({ start: 16, end: 24, text: "safe to run twice" });
    await vi.advanceTimersByTimeAsync(600);
    expect(store.getSnapshot().offer?.edit).toBe(offer?.edit);
    expect(outcomes).toEqual([]);
  });

  it("brings the offer back when the draft comes back", async () => {
    const { store, type, asked } = setup((draft) =>
      draft.endsWith("reliable") ? [edit("reliable", "safe to run twice")] : [],
    );
    type("make the import reliable");
    await vi.advanceTimersByTimeAsync(600);
    type("make the import reliablex");
    expect(store.getSnapshot().offer).toBeNull();
    type("make the import reliable");
    expect(store.getSnapshot().offer?.placed.text).toBe("safe to run twice");
    type("make the import reliabl");
    await vi.advanceTimersByTimeAsync(600);
    expect(store.getSnapshot().offer).toBeNull();
    type("make the import reliable");
    expect(store.getSnapshot().offer?.placed.text).toBe("safe to run twice");
    expect(asked).toEqual(["make the import reliable", "make the import reliabl"]);
    // The words typed by hand go through the offer, also past a draft that had none.
    type("make the import reliabl");
    type("make the import ");
    expect(store.getSnapshot().offer?.placed.text).toBe("safe to run twice");
    type("make the import safe");
    expect(store.getSnapshot().offer?.placed.text).toBe(" to run twice");
  });

  it("offers an accepted edit again after an undo, but not one turned down", async () => {
    const { store, type } = setup([edit("reliable", "safe to run twice")]);
    type("make the import reliable");
    await vi.advanceTimersByTimeAsync(600);
    store.accept("make the import reliable");
    type("make the import safe to run twice");
    type("make the import reliable");
    expect(store.getSnapshot().offer).not.toBeNull();
    store.dismiss();
    type("make the import reliabl");
    type("make the import reliable");
    await vi.advanceTimersByTimeAsync(600);
    expect(store.getSnapshot().offer).toBeNull();
  });

  it("drops the offer when the new answer does not have it", async () => {
    const { store, type, outcomes } = setup((draft) =>
      draft.includes("first") ? [] : [edit("", "show me the list.")],
    );
    type("clean up the old files");
    await vi.advanceTimersByTimeAsync(600);
    type("clean up the old files but ask me first");
    expect(store.getSnapshot().offer).not.toBeNull();
    await vi.advanceTimersByTimeAsync(600);
    expect(store.getSnapshot().offer).toBeNull();
    expect(outcomes).toEqual(["typed on: show me the list."]);
  });

  it("does not repeat the start of an edit that was typed in other words", async () => {
    const { store, type } = setup([edit("", "show me first.")]);
    type("clean up the old files");
    await vi.advanceTimersByTimeAsync(600);
    type("clean up the old files. show the list");
    expect(store.getSnapshot().offer).toBeNull();
  });

  it("asks about text that came in while the coach was off", async () => {
    const { type, asked } = setup([]);
    type("make the site faster by voice", false);
    type("make the site faster by voice");
    await vi.advanceTimersByTimeAsync(600);
    expect(asked).toHaveLength(1);
  });

  it("leaves the skill out where the thread has it, and still offers the edit", async () => {
    const { store, type } = setup([edit("", "", "POTETO"), edit("", "show me first.")], false);
    type("build the export page");
    await vi.advanceTimersByTimeAsync(600);
    expect(store.getSnapshot().skill).toBe("none");
    expect(store.getSnapshot().offer?.edit.put).toBe("show me first.");
  });

  it("knows when a thread has the skill", () => {
    const history = (prompts: readonly string[], isWhole = true) => ({
      entries: prompts.map((prompt, index) => ({
        id: `${index}`,
        prompt,
        mentions: { threadContexts: [], environmentContexts: [] },
      })),
      earlier: isWhole ? null : { cursor: "a", load: async () => {} },
    });
    expect(hasNoSkillYet(history([]))).toBe(true);
    expect(hasNoSkillYet(history(["what is poteto-mode?"]))).toBe(true);
    expect(hasNoSkillYet(history(["$poteto-mode build it", "and make it blue"]))).toBe(false);
    expect(hasNoSkillYet(history(["and make it blue"], false))).toBe(false);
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
