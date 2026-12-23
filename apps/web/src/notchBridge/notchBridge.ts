import { describe, type Failure, type Frame, hitInArea, hitInFrames, siblingOf } from "./pageProbe";

/**
 * Lets T3 Notch, a Mac app, ask which element of this window is under the pointer. Notch listens
 * on this Mac only (one port for its release, one for its development build) and asks a window
 * only about itself. Without Notch nothing answers, and the app works as always.
 */
const PORTS = [47823, 47824];
const PING_MS = 20_000;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 10_000;

interface Request {
  readonly id: number;
  readonly type: string;
  readonly x?: number;
  readonly y?: number;
  readonly url?: string;
  readonly area?: Frame;
  readonly frames?: readonly Frame[];
  readonly scale?: number;
  readonly window?: Frame;
  readonly title?: string;
  readonly handle?: number;
  readonly dir?: number;
}

/** How far this window is from the one Notch asks about, in screen points. */
const windowDistance = (frame: Frame) =>
  Math.abs(screenX - frame.x) +
  Math.abs(screenY - frame.y) +
  Math.abs(outerWidth - frame.w) +
  Math.abs(outerHeight - frame.h);

function isThisPage(url: string) {
  try {
    const { protocol, host } = new URL(url);
    return protocol === location.protocol && host === location.host;
  } catch {
    return false;
  }
}

function hit(request: Request) {
  const { x, y, area, frames, scale, window: frame } = request;
  if (x === undefined || y === undefined || !frame) return { fail: "bad request" };
  const score = windowDistance(frame);
  const titled = document.title !== "" && request.title?.startsWith(document.title) === true;
  const place = { tab: 1, score, exact: titled || score <= 4 };
  if (area) {
    if (request.url && !isThisPage(request.url)) return { fail: "another page" };
    if (!(area.w > 0)) return { fail: "bad request" };
    const found = hitInArea(x, y, area);
    return "fail" in found ? found : { ...found, ...place };
  }
  if (!frames || !scale) return { fail: "bad request" };
  const found = hitInFrames(x, y, frames, scale);
  return "fail" in found ? found : { ...found, ...place, host: location.host };
}

function answer(request: Request): object | Failure {
  switch (request.type) {
    case "hit":
      return hit(request);
    case "sibling": {
      const found = siblingOf(request.handle ?? 0, request.dir ?? 1);
      return "fail" in found ? found : { ...found, tab: 1 };
    }
    case "describe":
      return describe(request.handle ?? 0);
    default:
      return { fail: "unknown request" };
  }
}

export function respond(data: unknown): string | null {
  let request: Request;
  try {
    request = JSON.parse(String(data));
  } catch {
    return null;
  }
  if (typeof request?.id !== "number") return null;
  let result: object | Failure;
  try {
    result = answer(request);
  } catch (error) {
    result = { fail: error instanceof Error ? error.name : "error" };
  }
  return JSON.stringify(
    "fail" in result
      ? { id: request.id, ok: false, result: null, reason: result.fail }
      : { id: request.id, ok: true, result, reason: null },
  );
}

function connect(port: number, delay: number) {
  let retry = delay;
  let ping: ReturnType<typeof setInterval> | undefined;
  const socket = new WebSocket(`ws://127.0.0.1:${port}/t3notch`);
  socket.addEventListener("open", () => {
    retry = RETRY_MIN_MS;
    socket.send(
      JSON.stringify({ type: "hello", version: "1", browser: "T3 Code", client: "t3code" }),
    );
    ping = setInterval(() => socket.send('{"type":"ping"}'), PING_MS);
  });
  socket.addEventListener("message", (event) => {
    const reply = respond(event.data);
    if (reply && socket.readyState === WebSocket.OPEN) socket.send(reply);
  });
  socket.addEventListener("close", () => {
    clearInterval(ping);
    setTimeout(() => connect(port, Math.min(retry * 2, RETRY_MAX_MS)), retry);
  });
}

export function startNotchBridge() {
  if (!/^Mac/.test(navigator.platform)) return;
  for (const port of PORTS) connect(port, RETRY_MIN_MS);
}
