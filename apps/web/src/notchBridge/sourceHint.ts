/** Written on elements by `vite/sourceHints.ts` as `file|line:column|component|tag`. */
export const SOURCE_HINT_ATTRIBUTE = "data-t3src";

const SOURCE_ROOT = "apps/web/src/";

interface SourceHint {
  readonly place: string;
  readonly component: string;
  /** The component the element was written as (`Button`), when it is not a plain element. */
  readonly tag: string;
}

function readHint(element: Element): SourceHint | null {
  const [file, place, component = "", tag = ""] =
    element.getAttribute(SOURCE_HINT_ATTRIBUTE)?.split("|") ?? [];
  return file && place ? { place: `${SOURCE_ROOT}${file}:${place}`, component, tag } : null;
}

export const parentAcrossShadow = (element: Element): Element | null =>
  element.parentElement ??
  (element.parentNode instanceof ShadowRoot ? element.parentNode.host : null);

/** The component an element was written as, such as `Button`, or null for a plain element. */
export const writtenAs = (element: Element) => readHint(element)?.tag || null;

/** Where an element comes from in the code, nearest component first. */
export function sourceOf(element: Element) {
  const components: string[] = [];
  const usedAt: string[] = [];
  let source: string | null = null;
  for (let at: Element | null = element; at && components.length < 8; at = parentAcrossShadow(at)) {
    const hint = readHint(at);
    if (!hint) continue;
    source ??= hint.place;
    for (const name of [hint.tag, hint.component]) {
      if (!name || components.at(-1) === name || components.length >= 8) continue;
      components.push(name);
      if (usedAt.length < 5) usedAt.push(`${name} at ${hint.place}`);
    }
  }
  return { components, source, usedAt };
}
