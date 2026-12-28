// A small devicetree reader that keeps source positions, so that edits touch
// only the characters they have to.
export interface Prop { name: string; start: number; end: number; valueStart: number; valueEnd: number }
export interface Node { name: string; label?: string; start: number; end: number; open: number; close: number; props: Prop[]; children: Node[] }

/** Same length as the input, comments and preprocessor lines blanked. */
export function blank(text: string): string {
  const spaces = (s: string) => s.replace(/[^\n]/g, " ");
  return text
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"/g, (m) => (m[0] === '"' ? m : spaces(m)))
    .replace(/^[ \t]*#(?:[^\n]*\\\r?\n)*[^\n]*$/gm, (m) => (/^[ \t]*#[\w-]+-cells/.test(m) ? m : spaces(m)));
}

export function parse(source: string): Node {
  const text = blank(source);
  let i = 0;
  const until = (stops: string) => {
    let depth = 0;
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === '"') { i = text.indexOf('"', i + 1); if (i < 0) throw new Error("引用符が閉じていません"); }
      else if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (!depth && stops.includes(c)) return c;
    }
    return "";
  };
  const body = (node: Node): void => {
    for (;;) {
      while (i < text.length && /[\s;]/.test(text[i])) i++;
      if (i >= text.length) { if (node.open >= 0) throw new Error("かっこが閉じていません"); node.close = i; return; }
      if (text[i] === "}") { node.close = i++; return; }
      const start = i;
      const stop = until("{;=}");
      const head = text.slice(start, i).trim();
      if (stop === "{") {
        const m = /^(?:([\w-]+)\s*:\s*)?(\S+)$/.exec(head.replace(/^(?:[\w-]+\s*:\s*)*(?=[\w-]+\s*:\s*\S+$)/, ""));
        const child: Node = { name: m?.[2] ?? head, label: m?.[1], start, end: 0, open: i++, close: 0, props: [], children: [] };
        body(child);
        child.end = i;
        node.children.push(child);
      } else if (stop === "=") {
        i++;
        const valueStart = i;
        if (until(";") !== ";") throw new Error(`${head} の終わりがありません`);
        let a = valueStart, b = i;
        while (a < b && /\s/.test(text[a])) a++;
        while (b > a && /\s/.test(text[b - 1])) b--;
        node.props.push({ name: head, start, end: ++i, valueStart: a, valueEnd: b });
      } else if (stop === ";") {
        i++;
        if (head) node.props.push({ name: head, start, end: i, valueStart: i - 1, valueEnd: i - 1 });
      } else throw new Error("devicetreeの形が読めません");
    }
  };
  const root: Node = { name: "", start: 0, end: text.length, open: -1, close: 0, props: [], children: [] };
  body(root);
  return root;
}

export function* walk(node: Node): Generator<Node> {
  yield node;
  for (const c of node.children) yield* walk(c);
}

export const prop = (node: Node, name: string) => node.props.find((p) => p.name === name);
export const value = (source: string, node: Node, name: string) => {
  const p = prop(node, name);
  return p && blank(source).slice(p.valueStart, p.valueEnd);
};
export const compatible = (source: string, node: Node) => value(source, node, "compatible")?.replace(/"/g, "");
export const find = (source: string, name: string) => [...walk(parse(source))].filter((n) => compatible(source, n) === name);
export const splice = (s: string, start: number, end: number, text: string) => s.slice(0, start) + text + s.slice(end);

/** Whitespace before the start of the line that holds `at`. */
export const indentAt = (s: string, at: number) => /^[ \t]*/.exec(s.slice(s.lastIndexOf("\n", at - 1) + 1))![0];

/** Removes a node with its indentation, its line break and one blank line. */
export function removeNode(s: string, node: Node): string {
  let start = node.start, end = node.end;
  while (/[ \t;]/.test(s[end] ?? "")) end++;
  if (s[end] === "\r") end++;
  if (s[end] === "\n") end++;
  while (/[ \t]/.test(s[start - 1] ?? "")) start--;
  const gap = /\n[ \t]*\r?\n$/.exec(s.slice(0, start));
  if (gap) start -= gap[0].length - 1;
  return s.slice(0, start) + s.slice(end);
}

/** Appends a child node before the closing brace, indented like its siblings. */
export function appendNode(s: string, parent: Node, lines: string[]): string {
  const outer = indentAt(s, parent.start);
  const inner = parent.children.length ? indentAt(s, parent.children[0].start) : outer + "    ";
  let at = parent.close;
  while (/[ \t]/.test(s[at - 1])) at--;
  return splice(s, at, parent.close, `\n${lines.map((l) => (l ? inner + l : "")).join("\n")}\n${outer}`);
}

export function setProp(s: string, node: Node, name: string, text: string): string {
  const p = prop(node, name);
  if (p) return splice(s, p.valueStart, p.valueEnd, text);
  const last = node.props[node.props.length - 1];
  const at = last ? last.end : node.open + 1;
  const indent = last ? indentAt(s, last.start) : indentAt(s, node.start) + "    ";
  return splice(s, at, at, `\n${indent}${name} = ${text};`);
}

/** Removes a property together with its line. */
export function dropProp(s: string, node: Node, name: string): string {
  const p = prop(node, name);
  return p ? removeNode(s, { ...node, start: p.start, end: p.end }) : s;
}
