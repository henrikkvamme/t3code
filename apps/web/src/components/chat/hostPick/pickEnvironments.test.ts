import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { firstUsable, pickEnvironments } from "./pickEnvironments";

const [a, b, c] = ["a", "b", "c"].map((id) => EnvironmentId.make(id)) as [
  EnvironmentId,
  EnvironmentId,
  EnvironmentId,
];
const input = { draft: "Render it in Blender", project: "Home" };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function service(answer: () => Promise<Response>) {
  vi.stubEnv("VITE_PROMPT_COACH_URL", "https://coach.test/");
  const fetch = vi.fn((_url: string, _init: RequestInit) => answer());
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("pickEnvironments", () => {
  it("returns the machines in the order of the service, and gives it a time limit", async () => {
    const fetch = service(async () => Response.json({ environmentIds: [b, a] }));
    expect(await pickEnvironments(input)).toEqual([b, a]);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://coach.test/pick");
    expect(JSON.parse(init.body as string)).toEqual(input);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ["down", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["too slow", () => Promise.reject(new DOMException("Timed out", "TimeoutError"))],
    ["older than this route", async () => new Response("Not found", { status: 404 })],
    ["answering nonsense", async () => Response.json({})],
  ])("picks nothing when the service is %s", async (_, answer) => {
    service(answer);
    expect(await pickEnvironments(input)).toEqual([]);
  });

  it("asks nobody when no service is set", async () => {
    const fetch = service(async () => Response.json({ environmentIds: [b] }));
    vi.stubEnv("VITE_PROMPT_COACH_URL", "");
    expect(await pickEnvironments(input)).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("firstUsable", () => {
  it.each([
    { picked: [b, a], usable: [a, b], current: a, expected: b },
    { picked: [c, b], usable: [a, b], current: a, expected: b },
    { picked: [], usable: [a, b], current: b, expected: b },
    { picked: [c], usable: [a, b], current: c, expected: a },
    { picked: [a], usable: [], current: a, expected: null },
  ])(
    "takes $expected from $picked with $usable usable",
    ({ picked, usable, current, expected }) => {
      expect(firstUsable(picked, usable, current)).toBe(expected);
    },
  );
});
