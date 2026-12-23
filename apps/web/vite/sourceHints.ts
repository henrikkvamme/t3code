// oxlint-disable effecttsgo/node-builtin-import -- A Vite plugin runs outside the Effect runtime.
import * as NodePath from "node:path";

import { parseSync, type Plugin } from "vite-plus";

import { SOURCE_HINT_ATTRIBUTE } from "../src/notchBridge/sourceHint";

/** These pass unknown props on to the element they draw, so the hint reaches the DOM. */
const FORWARDS_PROPS = /(?:^|\/)components\/ui\/|^\.\/ui\/|^\.\.\/ui\/|^@base-ui\/|^lucide-react$/;

interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";

const identifierName = (value: unknown) =>
  isNode(value) && value.type === "Identifier" ? String(value.name) : null;

/** The dotted name of a JSX tag, or null for a namespaced one. */
function tagName(node: Node): string | null {
  if (node.type === "JSXIdentifier") return String(node.name);
  if (node.type !== "JSXMemberExpression") return null;
  const object = isNode(node.object) ? tagName(node.object) : null;
  const property = isNode(node.property) ? tagName(node.property) : null;
  return object && property ? `${object}.${property}` : null;
}

/** Adds each JSX element's place in the code as an attribute. Lines keep their numbers. */
export function addSourceHints(code: string, file: string): string | null {
  const { program, errors } = parseSync(file, code);
  if (errors.length > 0) return null;

  const lineStarts = [0];
  for (let at = code.indexOf("\n"); at !== -1; at = code.indexOf("\n", at + 1)) {
    lineStarts.push(at + 1);
  }
  const place = (offset: number) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (lineStarts[middle]! <= offset) low = middle;
      else high = middle - 1;
    }
    return `${low + 1}:${offset - lineStarts[low]! + 1}`;
  };

  const forwarding = new Set<string>();
  const inserts: { readonly at: number; readonly text: string }[] = [];

  const visit = (node: Node, component: string) => {
    let owner = component;
    if (node.type === "ImportDeclaration") {
      const source = isNode(node.source) ? String(node.source.value) : "";
      if (!FORWARDS_PROPS.test(source)) return;
      for (const specifier of node.specifiers as readonly Node[]) {
        const local = identifierName(specifier.local);
        if (local) forwarding.add(local);
      }
      return;
    }
    if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression") {
      const name = identifierName(node.id);
      if (name && /^[A-Z]/.test(name)) owner = name;
    } else if (node.type === "VariableDeclarator") {
      const name = identifierName(node.id);
      if (name && /^[A-Z]/.test(name)) owner = name;
    } else if (node.type === "JSXOpeningElement" && isNode(node.name)) {
      const tag = tagName(node.name);
      const isHost = tag !== null && /^[a-z]/.test(tag) && !tag.includes(".");
      if (tag !== null && (isHost || forwarding.has(tag.split(".")[0]!))) {
        const after = isNode(node.typeArguments) ? node.typeArguments : node.name;
        const hint = [file, place(node.start), owner, isHost ? "" : tag].join("|");
        inserts.push({ at: after.end, text: ` ${SOURCE_HINT_ATTRIBUTE}="${hint}"` });
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) if (isNode(child)) visit(child, owner);
      } else if (isNode(value)) {
        visit(value, owner);
      }
    }
  };
  visit(program as unknown as Node, "");
  if (inserts.length === 0) return null;

  inserts.sort((a, b) => a.at - b.at);
  let out = "";
  let from = 0;
  for (const { at, text } of inserts) {
    out += code.slice(from, at) + text;
    from = at;
  }
  return out + code.slice(from);
}

/** React keeps no source places in a production build, so the build writes them down for T3 Notch. */
export function sourceHintsPlugin(): Plugin {
  const root = NodePath.join(import.meta.dirname, "..", "src");
  return {
    name: "t3code:source-hints",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      const [path = "", query] = id.split("?");
      if (!path.endsWith(".tsx") || /(?:^|&)(?:raw|url)\b/.test(query ?? "")) return;
      const file = NodePath.relative(root, path).replaceAll("\\", "/");
      if (file.startsWith("..") || /["{}|]/.test(file)) return;
      const hinted = addSourceHints(code, file);
      return hinted === null ? undefined : { code: hinted, map: null };
    },
  };
}
