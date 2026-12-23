import { parentAcrossShadow, SOURCE_HINT_ATTRIBUTE, sourceOf, writtenAs } from "./sourceHint";

/**
 * What is under a point, for T3 Notch's select mode. The rules and answers are those of the
 * `page.js` in T3 Notch's browser extension, so the app treats both the same.
 */

const byHandle = new Map<number, WeakRef<Element>>();
const handles = new WeakMap<Element, number>();
let nextHandle = 1;

function handleOf(element: Element): number {
  const known = handles.get(element);
  if (known) return known;
  const handle = nextHandle++;
  handles.set(element, handle);
  byHandle.set(handle, new WeakRef(element));
  if (byHandle.size > 4000) {
    for (const [key, ref] of byHandle) if (!ref.deref()) byHandle.delete(key);
  }
  return handle;
}

const elementOf = (handle: number) => byHandle.get(handle)?.deref() ?? null;

function clip(text: string | null | undefined, max: number): string {
  const line = (text ?? "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

const INTERACTIVE_TAGS = new Set(
  "a button input select textarea label summary option video audio img canvas".split(" "),
);
const INTERACTIVE_ROLES = new Set(
  "button link checkbox radio tab menuitem option switch textbox combobox slider searchbox".split(
    " ",
  ),
);
const PLAIN_TAGS = new Set("div span section main article html body".split(" "));
const NAMED_BY_TEXT = new Set("a button h1 h2 h3 h4 label summary li p".split(" "));

const tagOf = (element: Element) => element.tagName.toLowerCase();
const roleOf = (element: Element) => element.getAttribute("role") || null;
const textOf = (element: Element) =>
  element instanceof HTMLElement ? element.innerText : element.textContent;

const nameOf = (element: Element) =>
  clip(
    element.getAttribute("aria-label") ||
      element.getAttribute("alt") ||
      element.getAttribute("title") ||
      (element instanceof HTMLInputElement ? element.placeholder : ""),
    80,
  ) || null;

/** "Button · Save", "a · Pricing", "div.card". */
function labelOf(element: Element): string {
  const tag = tagOf(element);
  const role = roleOf(element);
  const firstClass = element.getAttribute("class")?.match(/(?:^|\s)([a-z][\w-]*)(?=\s|$)/)?.[1];
  const component = writtenAs(element);
  let kind = component ?? (role ? `${tag}[${role}]` : tag);
  if (!component && !role) {
    if (element.id && element.id.length <= 24) kind += `#${element.id}`;
    else if (firstClass) kind += `.${firstClass.slice(0, 24)}`;
  }
  const name =
    nameOf(element) ||
    (element.children.length === 0 ? clip(element.textContent, 40) : "") ||
    (NAMED_BY_TEXT.has(tag) ? clip(textOf(element), 40) : "");
  return name ? `${kind} · ${name}` : kind;
}

const isInteractive = (element: Element) =>
  INTERACTIVE_TAGS.has(tagOf(element)) ||
  INTERACTIVE_ROLES.has(roleOf(element) ?? "") ||
  (element instanceof HTMLElement &&
    element.isContentEditable &&
    !element.parentElement?.isContentEditable);

export interface Failure {
  readonly fail: string;
}

/** The element and its ancestors, smallest first, in viewport CSS pixels. */
function chain(start: Element) {
  const nodes = [];
  for (
    let element: Element | null = start;
    element && nodes.length < 40;
    element = parentAcrossShadow(element)
  ) {
    const rect = element.getBoundingClientRect();
    const x = Math.max(rect.left, 0);
    const y = Math.max(rect.top, 0);
    const w = Math.min(rect.right, innerWidth) - x;
    const h = Math.min(rect.bottom, innerHeight) - y;
    if (w < 1 || h < 1) continue;
    nodes.push({
      id: handleOf(element),
      x,
      y,
      w,
      h,
      label: labelOf(element),
      tag: tagOf(element),
      interactive: isInteractive(element),
    });
  }
  // An icon in a button means the button; otherwise the smallest element that is not a bare box.
  let preferred = nodes.slice(0, 4).findIndex((node) => node.interactive);
  if (preferred < 0) {
    preferred = Math.max(
      0,
      nodes.findIndex((node) => !PLAIN_TAGS.has(node.tag) || node.label.includes("·")),
    );
  }
  const chosen = nodes[preferred];
  if (chosen && chosen.w * chosen.h > 0.8 * innerWidth * innerHeight) preferred = 0;
  return {
    nodes,
    preferred,
    innerWidth,
    innerHeight,
    url: location.href,
    title: document.title,
  };
}

function hitAt(x: number, y: number) {
  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) {
    return { fail: "the point is outside the viewport" };
  }
  let element = document.elementFromPoint(x, y);
  while (element?.shadowRoot) {
    const inner = element.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === element) break;
    element = inner;
  }
  if (!element) return { fail: "nothing at the point" };
  // The embedded page's own accessibility tree says more than its frame here.
  if (/^(?:WEBVIEW|IFRAME)$/.test(element.tagName)) return { fail: "an embedded page" };
  return chain(element);
}

export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** A hit when the app knows the frame of the page, in screen points. */
export const hitInArea = (px: number, py: number, area: Frame) => {
  const scale = innerWidth / area.w;
  return hitAt((px - area.x) * scale, (py - area.y) * scale);
};

/** A hit when the app only knows some frames around the point: the page's is the one of its size. */
export function hitInFrames(px: number, py: number, frames: readonly Frame[], screenScale: number) {
  if (visualViewport && Math.abs(visualViewport.scale - 1) > 0.01) {
    return { fail: "the page is pinch-zoomed" };
  }
  const zoom = devicePixelRatio / screenScale;
  const width = innerWidth * zoom;
  const height = innerHeight * zoom;
  const fits = frames
    .map((frame, area) => ({ frame, area }))
    .filter(({ frame }) => Math.abs(frame.w - width) <= 2 && Math.abs(frame.h - height) <= 2);
  const first = fits[0];
  if (!first) return { fail: "no frame has the viewport's size" };
  const { frame, area } = first;
  if (fits.some((fit) => Math.abs(fit.frame.x - frame.x) + Math.abs(fit.frame.y - frame.y) > 4)) {
    return { fail: "two frames have the viewport's size" };
  }
  const hit = hitInArea(px, py, frame);
  return "fail" in hit ? hit : { ...hit, area };
}

function isVisible(element: Element) {
  const rect = element.getBoundingClientRect();
  return (
    Math.min(rect.right, innerWidth) - Math.max(rect.left, 0) >= 4 &&
    Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0) >= 4
  );
}

export function siblingOf(handle: number, direction: number) {
  const step = (element: Element) =>
    direction < 0 ? element.previousElementSibling : element.nextElementSibling;
  const start = elementOf(handle);
  if (!start) return { fail: "the element is gone" };
  for (let next = step(start); next; next = step(next)) if (isVisible(next)) return chain(next);
  return { fail: "no visible sibling" };
}

function selectorOf(element: Element): string {
  const parts: string[] = [];
  for (let at: Element | null = element; at && parts.length < 12; at = at.parentElement) {
    const root = at.getRootNode() as Document | ShadowRoot;
    if (/^[A-Za-z][\w-]*$/.test(at.id) && root.querySelectorAll(`#${at.id}`).length === 1) {
      parts.unshift(`#${at.id}`);
      break;
    }
    const tag = tagOf(at);
    const { tagName } = at;
    if (tag === "html" || tag === "body") {
      parts.unshift(tag);
      break;
    }
    const alike = [...(at.parentElement?.children ?? [])].filter((e) => e.tagName === tagName);
    parts.unshift(alike.length > 1 ? `${tag}:nth-of-type(${alike.indexOf(at) + 1})` : tag);
  }
  return parts.join(" > ");
}

const DROPPED_ATTRIBUTES = new Set([
  "value",
  "style",
  "nonce",
  "srcset",
  "imagesrcset",
  SOURCE_HINT_ATTRIBUTE,
]);

/** An attribute as it may leave the app: no typed values, handlers, inline data or URL secrets. */
function safeAttribute({ name, value }: Attr): string | null {
  if (DROPPED_ATTRIBUTES.has(name.toLowerCase()) || name.startsWith("on")) return null;
  if (/^\s*(?:data|blob|javascript):/i.test(value)) return null;
  if (!/^\s*(?:https?|wss?):\/\//i.test(value)) return clip(value, 200);
  try {
    const url = new URL(value.trim());
    return clip(`${url.origin}${url.pathname}`, 200);
  } catch {
    return null;
  }
}

function safeHtml(element: Element, max: number): string {
  const copy = element.cloneNode(true) as Element;
  for (const part of [copy, ...copy.querySelectorAll("*")]) {
    if (part !== copy && /^(?:script|style|noscript|template)$/i.test(part.tagName)) {
      part.remove();
      continue;
    }
    if (tagOf(part) === "svg" || tagOf(part) === "textarea") part.replaceChildren();
    for (const attribute of Array.from(part.attributes)) {
      const value = safeAttribute(attribute);
      if (value === null) part.removeAttribute(attribute.name);
      else if (value !== attribute.value) part.setAttribute(attribute.name, value);
    }
  }
  const html = copy.outerHTML;
  return html.length > max ? `${html.slice(0, max - 1)}…` : html;
}

const SENSITIVE_NAME =
  /password|passwd|secret|token|api[_-]?key|bearer|cookie|credential|passcode|private[_-]?key|access[_-]?key|auth[_-]?code|authorization|\b(?:auth|key|pin|pwd|jwt|otp|cvv|cvc|ssn)\b/i;

const isSensitive = (element: Element) =>
  (element instanceof HTMLInputElement && element.type === "password") ||
  ["id", "name", "data-testid", "autocomplete"].some((name) =>
    SENSITIVE_NAME.test(element.getAttribute(name) ?? ""),
  );

const STYLE_PROPERTIES =
  "display position flex flex-direction align-items justify-content gap grid-template-columns padding margin border border-radius background-color color font-family font-size font-weight line-height text-align box-shadow opacity overflow z-index cursor".split(
    " ",
  );
const PLAIN_STYLES = new Set([
  ..."none normal auto 0px static visible start stretch row nowrap 0s baseline".split(" "),
  "rgba(0, 0, 0, 0)",
  "0 1 auto",
]);

function cssOf(element: Element): string {
  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  const css = [`width:${Math.round(rect.width)}px`, `height:${Math.round(rect.height)}px`];
  for (const property of STYLE_PROPERTIES) {
    const value = style.getPropertyValue(property);
    if (!value || value.length > 140 || PLAIN_STYLES.has(value)) continue;
    if (property === "opacity" && value === "1") continue;
    if (property === "border" && value.startsWith("0px")) continue;
    css.push(`${property}:${property === "font-family" ? value.split(",")[0] : value}`);
  }
  return css.join("; ");
}

export function describe(handle: number) {
  const element = elementOf(handle);
  if (!element) return { fail: "the element is gone" };
  const hidden = isSensitive(element);
  const attributes: Record<string, string> = {};
  for (const attribute of element.attributes) {
    const value = safeAttribute(attribute);
    if (value !== null) attributes[attribute.name] = value;
  }
  const path: string[] = [];
  for (let at = parentAcrossShadow(element); at && path.length < 30; at = parentAcrossShadow(at)) {
    path.unshift(labelOf(at));
  }
  const typed =
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement;
  const named = "[aria-label], [placeholder], [alt]";
  const hint = element.matches(named) ? element : element.querySelector(named);
  const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
  return {
    ...sourceOf(element),
    selector: selectorOf(element),
    tag: tagOf(element),
    role: roleOf(element),
    name: hidden ? null : nameOf(element),
    label: labelOf(element),
    text: hidden ? null : clip(textOf(element), 4000) || null,
    value: typed && !hidden ? clip(element.value, 2000) || null : null,
    html: hidden ? null : safeHtml(element, 6000),
    attributes,
    path,
    url: location.href,
    title: document.title,
    css: cssOf(element),
    viewport: `${innerWidth}x${innerHeight} px at ${devicePixelRatio}x, ${theme} theme`,
    ...(hint && !hidden
      ? {
          hint: clip(
            hint.getAttribute("aria-label") ||
              hint.getAttribute("placeholder") ||
              hint.getAttribute("alt"),
            120,
          ),
        }
      : {}),
    ...(isAppInterface(element) ? { devContext: devContext() } : {}),
  };
}

/** What a chat, page, terminal or file shows is not this app's code: a pick there stays with the chat. */
const CONTENT =
  "[data-timeline-root], [data-timeline-row-id], [data-preview-viewport], [data-terminal-owner], [data-diff-file-key], .xterm";

const isAppInterface = (element: Element) => {
  for (let at: Element | null = element; at; at = parentAcrossShadow(at)) {
    if (at.matches(CONTENT)) return false;
  }
  return true;
};

/** `T3DevContext v1`: tells T3 Notch that the pick is about this repository. */
const devContext = () => ({
  v: 1,
  repo: "t3code",
  branch: "prompt-tab",
  platform: "web",
  app: "T3 Code",
  // Without the ids of environments and threads, which say nothing about the code.
  route: `/${location.hash
    .replace(/^#|\?.*$/g, "")
    .split("/")
    .filter((part) => /^[a-z-]+$/.test(part))
    .join("/")}`,
});
