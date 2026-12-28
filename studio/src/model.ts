// Everything the app can change, expressed as edits of the keyboard's own
// source files. A Project holds the files as GitHub has them and as edited.
import { appendNode, blank, find, indentAt, parse, prop, removeNode, setProp, splice, value, walk, type Node } from "./dts";
import { HOSTS, SYSTEMS, hostName, hostsProblem, readHosts, writeHosts, type Hosts } from "./hosts";
import { applyEdits, evaluate, parseBindings, parseKeymap, sourceDefines } from "./keymap";

export interface Files { [path: string]: string }
export interface Key { x: number; y: number; w: number; h: number; r: number; rx: number; ry: number }
export interface Combo { id: string; positions: number[]; binding: string }
export interface Macro { label: string; steps: string[] }
export type Setting =
  | "cpi" | "scroll" | "mouseLayerTime" | "mouseLayer" | "inertia" | "sleep";
export interface Change { where: string; before: string; after: string }

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const OFF = "aerogu-app-off:";

export class Project {
  files: Files;
  constructor(readonly base: Files, readonly keymapPath: string, edited?: Files) {
    this.files = { ...base, ...edited };
  }

  get dirty(): string[] { return Object.keys(this.files).filter((p) => this.files[p] !== this.base[p]); }
  private get original(): Project { return new Project(this.base, this.keymapPath); }
  private get keymap(): string { return this.files[this.keymapPath]; }
  private set keymap(text: string) { this.files[this.keymapPath] = text; }
  private paths(pattern: RegExp) { return Object.keys(this.files).filter((p) => pattern.test(p)).sort(); }

  // --- keys ---------------------------------------------------------------
  layers(): { name: string; bindings: string[] }[] {
    return parseKeymap(this.keymap).map((l) => ({ name: l.name, bindings: l.bindings.map((b) => tidy(b.text)) }));
  }

  setKey(layer: number, position: number, binding: string) {
    this.check(binding);
    const src = parseKeymap(this.keymap)[layer].bindings[position];
    this.keymap = applyEdits(this.keymap, [{ src, after: binding }]);
  }

  /** Refuses anything that is not exactly one binding of a known behavior. */
  private check(binding: string) {
    const parsed = parseBindings(binding, 0, binding.length);
    if (parsed.length !== 1 || !/^&\w+( [\w()]+)*$/.test(binding)) throw new Error(`「${binding}」は使えません`);
  }

  /** Physical layout from the shield, or plain rows when there is none. */
  keys(count: number): Key[] {
    for (const path of this.paths(/\.(dtsi|overlay)$/)) {
      const text = blank(this.files[path]);
      const keys = [...text.matchAll(/&key_physical_attrs((?:\s+(?:-?\d+|\(\s*-?\d+\s*\))){7})/g)].map((m) => {
        const [w, h, x, y, r, rx, ry] = m[1].match(/-?\d+/g)!.map(Number);
        return { x: x / 100, y: y / 100, w: w / 100, h: h / 100, r: r / 100, rx: rx / 100, ry: ry / 100 };
      });
      if (keys.length === count) return keys;
    }
    for (const path of this.paths(/\.json$/)) {
      try {
        const layouts = Object.values(JSON.parse(this.files[path]).layouts) as { layout: Partial<Key>[] }[];
        const found = layouts.find((l) => l.layout.length === count)?.layout;
        if (found?.every((k) => Number.isFinite(k.x) && Number.isFinite(k.y))) return found.map((k) => ({ x: k.x!, y: k.y!, w: k.w ?? 1, h: k.h ?? 1, r: k.r ?? 0, rx: k.rx ?? 0, ry: k.ry ?? 0 }));
      } catch { /* another kind of file */ }
    }
    const per = 10;
    return Array.from({ length: count }, (_, i) => ({ x: (i % per) + (i % per >= per / 2 ? 1 : 0), y: Math.floor(i / per), w: 1, h: 1, r: 0, rx: 0, ry: 0 }));
  }

  // --- combos -------------------------------------------------------------
  private comboNode(): Node | undefined { return find(this.keymap, "zmk,combos")[0]; }

  combos(): Combo[] {
    const defines = sourceDefines(this.keymap);
    return (this.comboNode()?.children ?? []).map((n) => ({
      id: n.name,
      positions: (value(this.keymap, n, "key-positions") ?? "").replace(/[<>]/g, " ").trim().split(/\s+/).filter(Boolean).map((t) => evaluate(t, defines) ?? -1),
      binding: tidy((value(this.keymap, n, "bindings") ?? "").replace(/[<>]/g, " ")),
    }));
  }

  setCombo(id: string | null, positions: number[], binding: string) {
    this.check(binding);
    if (new Set(positions).size !== positions.length || positions.length < 2) throw new Error("キーを2つ以上選んでください");
    const same = (a: number[]) => [...a].sort().join() === [...positions].sort().join();
    if (this.combos().some((c) => c.id !== id && same(c.positions))) throw new Error("同じキーのコンボがすでにあります");
    if (id === null) {
      const parent = this.comboNode();
      const lines = [`${this.freeName("app_combo")} {`, `    bindings = <${binding}>;`, `    key-positions = <${positions.join(" ")}>;`, "    timeout-ms = <50>;", "    require-prior-idle-ms = <150>;", "};"];
      if (parent) this.keymap = appendNode(this.keymap, parent, lines);
      else this.newSection("combos", ['compatible = "zmk,combos";', "", ...lines]);
      return;
    }
    const node = () => this.comboNode()!.children.find((n) => n.name === id)!;
    const now = this.combos().find((c) => c.id === id)!;
    if (now.binding !== binding) this.keymap = setProp(this.keymap, node(), "bindings", `<${binding}>`);
    if (now.positions.join() !== positions.join()) this.keymap = setProp(this.keymap, node(), "key-positions", `<${positions.join(" ")}>`);
  }

  removeCombo(id: string) {
    this.keymap = removeNode(this.keymap, this.comboNode()!.children.find((n) => n.name === id)!);
  }

  private freeName(prefix: string): string {
    for (let n = 1; ; n++) if (!new RegExp(`\\b${prefix}_${n}\\b`).test(Object.values(this.files).join("\n"))) return `${prefix}_${n}`;
  }

  /** A new node right before the keymap node, inside the root node. */
  private newSection(name: string, lines: string[]) {
    const node = find(this.keymap, "zmk,keymap")[0];
    const indent = indentAt(this.keymap, node.start);
    const text = [`${name} {`, ...lines.map((l) => (l ? `    ${l}` : "")), "};", ""].map((l) => (l ? indent + l : "")).join("\n") + "\n";
    const at = this.keymap.lastIndexOf("\n", node.start - 1) + 1;
    this.keymap = splice(this.keymap, at, at, text);
  }

  // --- macros -------------------------------------------------------------
  macros(): Macro[] {
    return find(this.keymap, "zmk,behavior-macro").filter((n) => n.label).map((n) => ({
      label: n.label!,
      steps: parseBindings(...this.span(n)).map((b) => tidy(b.text)),
    }));
  }

  private span(n: Node): [string, number, number] {
    const p = prop(n, "bindings")!;
    return [blank(this.keymap), p.valueStart, p.valueEnd];
  }

  setMacro(label: string | null, steps: string[], name = ""): string {
    if (!steps.length) throw new Error("手順がありません");
    steps.forEach((s) => this.check(s));
    const text = (indent: string) => "\n" + steps.map((s) => `${indent}<${s}>`).join(",\n");
    if (label !== null) {
      const node = find(this.keymap, "zmk,behavior-macro").find((n) => n.label === label)!;
      this.keymap = setProp(this.keymap, node, "bindings", text(indentAt(this.keymap, node.start) + "        "));
      return label;
    }
    if (name && !/^[A-Za-z]\w{0,30}$/.test(name)) throw new Error("名前は英字で始まる英数字にしてください");
    if (name && new RegExp(`\\b${name}\\b`).test(Object.values(this.files).join("\n"))) throw new Error("その名前は使われています");
    const id = name || this.freeName("app_macro");
    const lines = [`${id}: ${id} {`, '    compatible = "zmk,behavior-macro";', "    #binding-cells = <0>;", `    bindings =${text("        ")};`, "};"].join("\n").split("\n");
    const parent = parse(this.keymap).children.flatMap((c) => c.children).find((c) => c.name === "macros");
    if (parent) this.keymap = appendNode(this.keymap, parent, ["", ...lines].slice(parent.children.length ? 0 : 1));
    else this.newSection("macros", lines);
    return id;
  }

  /** Where a behavior is used, so that nothing in use is ever deleted. */
  uses(label: string): number {
    return Object.values(this.files).reduce((n, t) => n + (blank(t).match(new RegExp(`&${label}\\b`, "g"))?.length ?? 0), 0);
  }

  removeMacro(label: string) {
    if (this.uses(label)) throw new Error("キーやコンボで使っているので消せません");
    this.keymap = removeNode(this.keymap, find(this.keymap, "zmk,behavior-macro").find((n) => n.label === label)!);
  }

  /** Behaviors defined in this keymap that take no parameters. */
  customBehaviors(): string[] {
    const macros = new Set(this.macros().map((m) => m.label));
    return [...walk(parse(this.keymap))].filter((n) => n.label && !macros.has(n.label) && value(this.keymap, n, "#binding-cells") === "<0>").map((n) => n.label!);
  }

  // --- gestures -----------------------------------------------------------
  private gestureNodes(): { path: string; node: Node; pattern: string }[] {
    return this.paths(/\.(overlay|dtsi|keymap)$/).flatMap((path) =>
      parse(this.files[path]).children.filter((n) => n.name === "&zip_mouse_gesture").flatMap((n) => n.children)
        .map((node) => ({ path, node, pattern: tidy((value(this.files[path], node, "pattern") ?? "").replace(/[<>]/g, " ")) })));
  }

  gestures(): { pattern: string; binding: string }[] {
    return this.gestureNodes().map(({ path, node, pattern }) => ({ pattern, binding: tidy((value(this.files[path], node, "bindings") ?? "").replace(/[<>]/g, " ")) }));
  }

  setGesture(pattern: string, binding: string) {
    this.check(binding);
    const { path, node } = this.gestureNodes().find((g) => g.pattern === pattern)!;
    this.files[path] = setProp(this.files[path], node, "bindings", `<${binding}>`);
  }

  // --- per connection -------------------------------------------------------
  private get west(): string | undefined { return this.paths(/(^|\/)west\.yml$/)[0]; }

  hosts(): Hosts { return readHosts(this.keymap); }
  hostsProblem(): string | null { return hostsProblem(this.keymap, this.files[this.west ?? ""]); }
  /** Whether the firmware can tell a Mac from the others by itself. */
  get detectsOs(): boolean { return this.paths(/\.conf$/).some((p) => /^\s*CONFIG_ZMK_OS_DETECTION=y/m.test(this.files[p])); }

  setHosts(h: Hosts) {
    const west = this.west ?? "";
    const done = writeHosts(this.keymap, this.files[west] ?? "", h);
    // Back to how GitHub has it: the modules are not worth a build of their own.
    if (JSON.stringify(h) === JSON.stringify(this.original.hosts()) && !this.base[this.keymapPath].includes("&aerogu_host")) return this.dropHosts();
    this.keymap = done.keymap;
    if (west && done.west !== this.files[west]) this.files[west] = done.west;
  }

  private dropHosts() {
    if (this.west) this.files[this.west] = this.base[this.west];
    this.keymap = this.keymap.replace(/#include <aerogu_host\.dtsi>\n\n\/\*[^*]*\*\/\n&aerogu_host \{[^}]*\};\n/, "");
  }

  // --- numbers and switches -------------------------------------------------
  /** One match over the overlays; ignores comments. Null when absent. */
  private spot(pattern: RegExp): { path: string; start: number; end: number; text: string }[] {
    return this.paths(/\.(overlay|dtsi|keymap)$/).flatMap((path) =>
      [...blank(this.files[path]).matchAll(pattern)].map((m) => {
        const start = m.index! + m[0].lastIndexOf(m[1]);
        return { path, start, end: start + m[1].length, text: m[1] };
      }));
  }

  private put(pattern: RegExp, text: string) {
    for (const s of this.spot(pattern).reverse()) this.files[s.path] = splice(this.files[s.path], s.start, s.end, text);
  }

  private static readonly CPI = /\b(?:res-)?cpi\s*=\s*<\s*(\d+)\s*>/g;
  private static readonly MOUSE_TIME = /&zip_temp_layer\s+\w+\s+(\d+)/g;
  private static readonly SCALE = /&zip_scroll_scaler\s+(\d+)\s+\d+/g;
  private static readonly SWITCHED = { mouseLayer: /(&zip_temp_layer\s+\w+\s+\d+)/g, inertia: /[<\s](&scroll_inertia_\w+)/g };

  private inertiaScale(): { path: string; node: Node }[] {
    return this.paths(/\.(overlay|dtsi|keymap)$/).flatMap((path) => find(this.files[path], "zmk,input-processor-scroll-inertia").map((node) => ({ path, node })));
  }

  private off(key: "mouseLayer" | "inertia"): { path: string; start: number; end: number; text: string }[] {
    const what = key === "mouseLayer" ? "&zip_temp_layer" : "&scroll_inertia_";
    return Object.keys(this.files).flatMap((path) =>
      [...this.files[path].matchAll(/\/\* aerogu-app-off: ([^*]+) \*\//g)].filter((m) => m[1].startsWith(what))
        .map((m) => ({ path, start: m.index!, end: m.index! + m[0].length, text: m[1] })));
  }

  /** Undefined: this keyboard has no such setting. Switches are 0 or 1. */
  get(key: Setting): number | undefined {
    const first = (r: RegExp) => { const s = this.spot(r)[0]; return s && Number(s.text); };
    switch (key) {
      case "cpi": return first(Project.CPI);
      case "scroll": return first(Project.SCALE);
      case "mouseLayerTime": {
        const off = this.off("mouseLayer")[0];
        return first(Project.MOUSE_TIME) ?? (off && Number(/(\d+)$/.exec(off.text)![1]));
      }
      case "mouseLayer": case "inertia":
        return this.spot(Project.SWITCHED[key]).length ? 1 : this.off(key).length ? 0 : undefined;
      case "sleep": {
        // Deep sleep without a wake-up pin would need the reset button.
        if (!this.paths(/\.(dtsi|overlay)$/).some((p) => /\bwakeup-source\s*;/.test(blank(this.files[p])))) return undefined;
        const confs = this.paths(/\.conf$/);
        if (!confs.length) return undefined;
        const read = (name: string) => new RegExp(`^\\s*${name}=(\\S+)`, "m").exec(this.files[confs[confs.length - 1]])?.[1];
        return read("CONFIG_ZMK_SLEEP") === "y" ? Math.round(Number(read("CONFIG_ZMK_IDLE_SLEEP_TIMEOUT") ?? 900000) / 60000) : 0;
      }
    }
  }

  set(key: Setting, n: number) {
    if (!Number.isInteger(n) || n < 0) throw new Error("値が正しくありません");
    switch (key) {
      case "cpi": return this.put(Project.CPI, String(n));
      case "scroll": {
        const old = this.get("scroll");
        this.put(Project.SCALE, String(n));
        // The glide uses its own copy of the factor and has to match.
        for (const { path, node } of this.inertiaScale()) {
          if (value(this.files[path], node, "scale") === `<${old}>`) this.files[path] = setProp(this.files[path], node, "scale", `<${n}>`);
        }
        return;
      }
      case "mouseLayerTime": {
        if (this.get("mouseLayer") !== 0) return this.put(Project.MOUSE_TIME, String(n));
        for (const o of this.off("mouseLayer").reverse()) this.files[o.path] = splice(this.files[o.path], o.start, o.end, `/* ${OFF} ${o.text.replace(/\d+$/, String(n))} */`);
        return;
      }
      case "mouseLayer": case "inertia": {
        if (this.get(key) === (n ? 1 : 0)) return;
        if (n) for (const o of this.off(key).reverse()) this.files[o.path] = splice(this.files[o.path], o.start, o.end, o.text);
        else for (const s of this.spot(Project.SWITCHED[key]).reverse()) this.files[s.path] = splice(this.files[s.path], s.start, s.end, `/* ${OFF} ${tidy(s.text)} */`);
        return;
      }
      case "sleep":
        for (const path of this.paths(/\.conf$/)) {
          this.files[path] = setConf(this.files[path], { CONFIG_ZMK_SLEEP: n ? "y" : "n", CONFIG_ZMK_IDLE_SLEEP_TIMEOUT: n ? String(n * 60000) : null });
        }
    }
  }

  /** Puts one setting back to exactly what GitHub has. */
  isChanged(key: Setting) { return this.get(key) !== this.original.get(key); }

  /** Both halves need new firmware when anything but the keymap side changed. */
  get needsBothHalves(): boolean { return this.isChanged("sleep"); }

  // --- summary --------------------------------------------------------------
  changes(place: (position: number) => string, label: (binding: string) => string, key = place): Change[] {
    const old = this.original, list: Change[] = [];
    const before = old.layers();
    this.layers().forEach((l, i) => l.bindings.forEach((b, p) => {
      if (b !== before[i].bindings[p]) list.push({ where: `${l.name}、${place(p)}`, before: label(before[i].bindings[p]), after: label(b) });
    }));
    const compare = <T>(kind: string, a: T[], b: T[], id: (t: T) => string, show: (t: T) => string) => {
      for (const x of b) {
        const o = a.find((y) => id(y) === id(x));
        if (!o) list.push({ where: `${kind}を追加`, before: "なし", after: show(x) });
        else if (JSON.stringify(o) !== JSON.stringify(x)) list.push({ where: kind, before: show(o), after: show(x) });
      }
      for (const x of a) if (!b.some((y) => id(y) === id(x))) list.push({ where: `${kind}を削除`, before: show(x), after: "なし" });
    };
    compare("コンボ", old.combos(), this.combos(), (c) => c.id, (c) => `${c.positions.map(key).join(" + ")}で${label(c.binding)}`);
    compare("マクロ", old.macros(), this.macros(), (m) => m.label, (m) => `${m.label}（${m.steps.filter((s) => !s.startsWith("&macro_")).map(label).join("、")}）`);
    const directions: Record<string, string> = { GESTURE_UP: "上", GESTURE_DOWN: "下", GESTURE_LEFT: "左", GESTURE_RIGHT: "右" };
    compare("ジェスチャー", old.gestures(), this.gestures(), (g) => g.pattern, (g) => `${directions[g.pattern] ?? g.pattern}で${label(g.binding)}`);
    const names: [Setting, string, (n: number) => string][] = [
      ["cpi", "カーソルの速さ", String], ["scroll", "スクロールの速さ", String],
      ["mouseLayer", "動かすとマウス層にする", (n) => (n ? "オン" : "オフ")], ["mouseLayerTime", "マウス層を保つ時間", (n) => `${n / 1000}秒`],
      ["inertia", "スクロールの慣性", (n) => (n ? "オン" : "オフ")], ["sleep", "スリープ", (n) => (n ? `${n}分` : "なし")],
    ];
    for (const [key, name, show] of names) if (this.isChanged(key)) list.push({ where: name, before: show(old.get(key)!), after: show(this.get(key)!) });
    const a = old.hosts(), b = this.hosts();
    const swap = (n: number) => ["そのまま", "入れ替え", "Macなら入れ替え"][n];
    const kind = ["US", "JIS", "OSに合わせる"];
    for (let i = 0; i < HOSTS; i++) {
      if (a.command[i] !== b.command[i]) list.push({ where: `${hostName(i)}、CtrlとCommand`, before: swap(a.command[i]), after: swap(b.command[i]) });
      if (a.jis[i] !== b.jis[i]) list.push({ where: `${hostName(i)}、配列`, before: kind[a.jis[i]], after: kind[b.jis[i]] });
    }
    SYSTEMS.forEach((name, i) => { if (a.osJis[i] !== b.osJis[i]) list.push({ where: `${name}のときの配列`, before: kind[Number(a.osJis[i])], after: kind[Number(b.osJis[i])] }); });
    return list;
  }
}

/** Sets or (null) drops Kconfig lines, leaving every other line alone. */
export function setConf(text: string, values: Record<string, string | null>): string {
  for (const [name, v] of Object.entries(values)) {
    const line = new RegExp(`^[ \\t]*${name}=.*(?:\\r?\\n|$)`, "m");
    if (line.test(text)) text = text.replace(line, v === null ? "" : `${name}=${v}\n`);
    else if (v !== null) text = text.replace(/\n?$/, "\n") + `${name}=${v}\n`;
  }
  return text;
}

