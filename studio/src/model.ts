// Everything the app can change, expressed as edits of the keyboard's own
// source files. A Project holds the files as GitHub has them and as edited.
import { appendNode, blank, dropProp, find, indentAt, parse, prop, removeNode, setProp, splice, value, walk, type Node } from "./dts";
import { BY_OS, HOSTS, SYSTEMS, hostName, hostsProblem, readHosts, writeHosts, type Hosts } from "./hosts";
import { applyEdits, evaluate, parseBindings, parseKeymap, sourceDefines } from "./keymap";

export interface Files { [path: string]: string }
export interface Key { x: number; y: number; w: number; h: number; r: number; rx: number; ry: number }
export interface Combo { id: string; positions: number[]; binding: string }
export interface Macro { label: string; steps: string[] }
/** What one key does when pressed once, twice, ... within `term` ms. */
export interface TapDance { label: string; steps: string[]; term: number }
/** ZMK's four ways of telling a tap from a hold. */
export const FLAVORS = ["hold-preferred", "balanced", "tap-preferred", "tap-unless-interrupted"] as const;
export interface HoldTiming { term: number; quick: number; idle: number; flavor: string }
export interface HoldTap extends HoldTiming { label: string; bindings: string[] }
/** `slow`: stays pressed until the last of its keys is up. */
export interface ComboTiming { timeout: number; idle: number; layers: number[]; slow: boolean }
/** Milliseconds between the steps of a macro, and that a key is held down. */
export interface MacroTiming { wait: number; tap: number }
/** ZMK's own: dts/behaviors/mod_tap.dtsi and layer_tap.dtsi. */
const BUILT_IN: HoldTap[] = [
  { label: "mt", bindings: ["&kp", "&kp"], term: 200, quick: 0, idle: 0, flavor: "hold-preferred" },
  { label: "lt", bindings: ["&mo", "&kp"], term: 200, quick: 0, idle: 0, flavor: "tap-preferred" },
];
export type Setting =
  | "cpi" | "scroll" | "mouseLayerTime" | "mouseLayer" | "inertia" | "sleep"
  /** Seconds until the keyboard rests. */
  | "idle"
  /** Switches, 0 or 1. */
  | "cursorX" | "cursorY" | "swapXY" | "scrollX" | "scrollY"
  /** Degrees, -180 to 180. */
  | "rotation"
  /** 0: free, 1: sideways only, 2: up and down only, until pushed hard the other way. */
  | "snap"
  | "snapPush" | "snapTime" | "friction" | "glide"
  | "deadzone" | "stroke" | "typingGuard";
type Turn = "cursorX" | "cursorY" | "swapXY" | "scrollX" | "scrollY";
const TURNS: Record<Turn, { flag: string; scroll: boolean }> = {
  cursorX: { flag: "INPUT_TRANSFORM_X_INVERT", scroll: false }, cursorY: { flag: "INPUT_TRANSFORM_Y_INVERT", scroll: false }, swapXY: { flag: "INPUT_TRANSFORM_XY_SWAP", scroll: false },
  scrollX: { flag: "INPUT_TRANSFORM_X_INVERT", scroll: true }, scrollY: { flag: "INPUT_TRANSFORM_Y_INVERT", scroll: true },
};
type Tuned = "rotation" | "snap" | "snapPush" | "snapTime" | "friction" | "glide" | "deadzone" | "stroke" | "typingGuard";
/** One number in one devicetree node. `before` is the module's own default. */
const TUNED: Record<Tuned, { name?: string; kind?: string; prop: string; before: number }> = {
  rotation: { name: "&mouse_runtime_input_processor", prop: "rotation-degrees", before: 0 },
  snap: { name: "&mouse_runtime_input_processor", prop: "axis-snap-mode", before: 0 },
  snapPush: { name: "&mouse_runtime_input_processor", prop: "axis-snap-threshold", before: 100 },
  snapTime: { name: "&mouse_runtime_input_processor", prop: "axis-snap-timeout-ms", before: 1000 },
  friction: { kind: "zmk,input-processor-scroll-inertia", prop: "friction", before: 35 },
  glide: { kind: "zmk,input-processor-scroll-inertia", prop: "decay-fast", before: 990 },
  deadzone: { kind: "zmk,input-processor-deadzone", prop: "threshold", before: 10 },
  stroke: { name: "&zip_mouse_gesture", prop: "stroke-size", before: 1000 },
  typingGuard: { name: "&zip_temp_layer", prop: "require-prior-idle-ms", before: 0 },
};
export interface Change { where: string; before: string; after: string }

export const TURN_NAMES: Record<Turn, string> = { cursorX: "カーソルの左右を反転", cursorY: "カーソルの上下を反転", swapXY: "カーソルの縦と横を入れ替え", scrollX: "スクロールの左右を反転", scrollY: "スクロールの上下を反転" };
export const SNAPS = ["しない", "横", "縦"];
export const FLAVOR_NAMES: Record<string, string> = { "hold-preferred": "長押し優先", balanced: "バランス", "tap-preferred": "タップ優先", "tap-unless-interrupted": "割り込みだけ長押し" };
export const holdName = (label: string) => ({ mt: "修飾キーの長押し", lt: "層の長押し", gesture_l: "ジェスチャーの長押し" } as Record<string, string>)[label] ?? label;
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const OFF = "aerogu-app-off:";
/** The number of a layer that is no more, only ever in what is compared with. */
export const GONE = 99;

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

  // --- adding and removing layers ---------------------------------------------
  /** The layers' own node names, in order. */
  layerIds(): string[] { return parseKeymap(this.keymap).map((l) => l.id); }

  private layerNode(id: string): Node { return find(this.keymap, "zmk,keymap")[0].children.find((n) => n.name === id)!; }

  private layerName(name: string): string {
    const n = tidy(name);
    if (!n || n.length > 20 || /["\\<>{};/*&]/.test(n)) throw new Error("層の名前は、記号を使わず20文字以内にしてください");
    return n;
  }

  /** On top of the others, so that no number changes. Every key falls through. */
  addLayer(name: string): number {
    const layers = parseKeymap(this.keymap), shown = this.layerName(name);
    if (layers.length >= 32) throw new Error("層は32までです");
    if (layers.some((l) => l.name === shown)) throw new Error("同じ名前の層があります");
    this.appendLayer(this.freeName("app_layer"), shown);
    return layers.length;
  }

  private appendLayer(id: string, shown: string) {
    const layers = parseKeymap(this.keymap), text = blank(this.keymap);
    const like = this.layerNode(layers[0].id), p = prop(like, "bindings")!;
    let keys = text.slice(p.valueStart, p.valueEnd).replace(/^<\s*|\s*>$/g, "");
    const from = text.indexOf(keys, p.valueStart);
    for (const b of [...layers[0].bindings].reverse()) keys = splice(keys, b.start - from, b.end - from, "&trans".padEnd(b.end - b.start));
    const lines = [`${id} {`, `    display-name = "${shown}";`, "    bindings = <", ...keys.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => `        ${l}`), "    >;", "};"];
    this.keymap = appendNode(this.keymap, find(this.keymap, "zmk,keymap")[0], ["", ...lines]);
  }

  renameLayer(index: number, name: string) {
    const layers = parseKeymap(this.keymap), shown = this.layerName(name);
    if (layers.some((l, i) => i !== index && l.name === shown)) throw new Error("同じ名前の層があります");
    const node = this.layerNode(layers[index].id);
    this.keymap = setProp(this.keymap, node, prop(node, "label") && !prop(node, "display-name") ? "label" : "display-name", `"${shown}"`);
  }

  /**
   * Every place that holds the number of a layer. `list`: one of several numbers,
   * the others may stay without it.
   */
  private layerRefs(): { path: string; start: number; end: number; text: string; owner: string; what: "key" | "combo" | "ball" | "host" | "other"; list: boolean }[] {
    const takes = new Set(["mo", "to", "tog", "sl", "lt"]);
    // A hold-tap of one's own hands its first number to the first behavior.
    const second = new Set<string>();
    for (const h of this.holdTaps()) {
      if (takes.has(h.bindings[0]?.slice(1))) takes.add(h.label);
      if (["mo", "to", "tog", "sl"].includes(h.bindings[1]?.slice(1))) second.add(h.label);
    }
    const ids = new Set(this.layerIds());
    return this.paths(/\.(overlay|dtsi|keymap)$/).flatMap((path) => {
      const text = blank(this.files[path]);
      return [...walk(parse(this.files[path]))].flatMap((n) => n.props.flatMap((p) => {
        const found: { at: number; text: string; list: boolean }[] = [], body = text.slice(p.valueStart, p.valueEnd);
        const layer = path === this.keymapPath && ids.has(n.name);
        if (p.name === "bindings") {
          for (const b of parseBindings(text, p.valueStart, p.valueEnd)) {
            const params = [...text.slice(b.start, b.end).matchAll(/\s([^\s]+)/g)].map((m) => ({ at: b.start + m.index! + m[0].length - m[1].length, text: m[1], list: false }));
            if (takes.has(b.label) && params[0]) found.push(params[0]);
            if (second.has(b.label) && params[1]) found.push(params[1]);
          }
        } else if (/^(layers|if-layers|then-layer|layer|temp-layer)$/.test(p.name)) {
          for (const m of body.matchAll(/[^\s<>,]+/g)) found.push({ at: p.valueStart + m.index!, text: m[0], list: p.name === "layers" });
        } else if (n.name === "&aerogu_host" && /^(os-)?first-layer$/.test(p.name)) {
          for (const m of body.matchAll(/\d+/g)) if (Number(m[0]) && Number(m[0]) !== BY_OS) found.push({ at: p.valueStart + m.index!, text: m[0], list: false });
        } else if (p.name === "input-processors") {
          for (const m of body.matchAll(/&zip_temp_layer\s+(\w+)/g)) found.push({ at: p.valueStart + m.index! + m[0].length - m[1].length, text: m[1], list: false });
        } else if (p.name === "active-layers" && !/^<\s*0\s*>$/.test(body)) found.push({ at: p.valueStart, text: body, list: false });
        const combo = path === this.keymapPath && !!this.comboNode()?.children.some((c) => c.start === n.start);
        return found.map((f) => ({ path, start: f.at, end: f.at + f.text.length, text: f.text, owner: n.name, what: layer ? "key" as const : combo ? "combo" as const : n.name === "&aerogu_host" ? "host" as const : p.name === "input-processors" || n.props.some((x) => x.name === "input-processors") || p.name === "layer" ? "ball" as const : "other" as const, list: f.list }));
      }));
    });
  }

  /** Why a layer cannot go, in words, or null. */
  layerProblem(index: number): string | null {
    const layers = parseKeymap(this.keymap), id = layers[index].id;
    if (!index) return "一番下の層は消せません";
    if (layers[index].bindings.some((b) => ["bootloader", "studio_unlock"].includes(b.label))) return "書き込みモードかロック解除のキーがある層なので消せません";
    const refs = this.layerRefs().filter((r) => r.owner !== id);
    if (refs.some((r) => !/^\d+$/.test(r.text))) return "このキーボードは層を番号ではなく名前で書いているので、アプリでは消せません";
    const mine = refs.filter((r) => Number(r.text) === index);
    if (mine.some((r) => r.what === "ball")) return "トラックボール（マウスかスクロール）が使う層なので消せません";
    const name = (o: string) => layers.find((l) => l.id === o)?.name ?? o;
    const keys = [...new Set(mine.filter((r) => r.what === "key").map((r) => name(r.owner)))];
    if (keys.length) return `「${keys.join("」「")}」の層に、この層へ移るキーがあります。先にそのキーを変えてください`;
    if (mine.some((r) => r.what === "host")) return "「ペアリングと配列」で、はじめの層に使っています。先にそちらを変えてください";
    if (mine.some((r) => r.what === "combo" && !r.list)) return "この層へ移るコンボがあります。先にコンボを変えてください";
    if (mine.some((r) => r.list && refs.filter((x) => x.path === r.path && x.owner === r.owner && x.list).length < 2)) return "この層だけで使うコンボがあります。先にコンボを変えてください";
    const rest = mine.filter((r) => !r.list && r.what !== "key" && r.what !== "combo");
    return rest.length ? `「${rest[0].owner}」がこの層を使っています。先にそちらを変えてください` : null;
  }

  removeLayer(index: number) {
    const problem = this.layerProblem(index);
    if (problem) throw new Error(problem);
    this.dropLayer(index);
  }

  /** Every higher number goes down by one. What still pointed here points nowhere. */
  private dropLayer(index: number) {
    const id = this.layerIds()[index];
    for (const r of this.layerRefs().filter((x) => /^\d+$/.test(x.text)).sort((a, b) => b.start - a.start)) {
      const n = Number(r.text);
      if (n < index) continue;
      const gone = n === index && r.list;
      const start = gone && /\s/.test(this.files[r.path][r.start - 1]) ? r.start - 1 : r.start;
      this.files[r.path] = splice(this.files[r.path], start, r.end, gone ? "" : String(n > index ? n - 1 : GONE));
    }
    this.keymap = removeNode(this.keymap, this.layerNode(id));
    const top = this.layerIds().length - 1;
    for (const path of this.paths(/\.conf$/)) {
      const max = /^\s*CONFIG_ZMK_DEFAULT_LAYER_MAX_INDEX=(\d+)/m.exec(this.files[path])?.[1];
      if (max && Number(max) > top) this.files[path] = setConf(this.files[path], { CONFIG_ZMK_DEFAULT_LAYER_MAX_INDEX: String(top) });
    }
  }

  /** One up (1) or down (-1). The lowest stays the lowest. */
  moveLayer(index: number, by: 1 | -1) {
    if (Math.min(index, index + by) < 1 || Math.max(index, index + by) >= this.layerIds().length) throw new Error("これ以上は動かせません");
    if (this.layerRefs().some((r) => !/^\d+$/.test(r.text))) throw new Error("このキーボードは層を番号ではなく名前で書いているので、アプリでは並べ替えられません");
    this.swapLayers(Math.min(index, index + by));
  }

  /** Swaps a layer with the next one, and their numbers everywhere. */
  private swapLayers(low: number) {
    this.renumber((n) => (n === low ? low + 1 : n === low + 1 ? low : n));
    const ids = this.layerIds(), a = this.layerNode(ids[low]), b = this.layerNode(ids[low + 1]), t = this.keymap;
    this.keymap = t.slice(0, a.start) + t.slice(b.start, b.end) + t.slice(a.end, b.start) + t.slice(a.start, a.end) + t.slice(b.end);
  }

  private renumber(to: (n: number) => number) {
    for (const r of this.layerRefs().filter((x) => /^\d+$/.test(x.text)).sort((a, b) => b.start - a.start)) {
      const n = to(Number(r.text));
      if (n !== Number(r.text)) this.files[r.path] = splice(this.files[r.path], r.start, r.end, String(n));
    }
  }

  /** What GitHub has, but with today's layers in today's order: for comparing. */
  baseline(): Project {
    const old = this.original, now = this.layerIds();
    if (now.join() === old.layerIds().join()) return old;
    for (let i = old.layerIds().length - 1; i > 0; i--) if (!now.includes(old.layerIds()[i])) old.dropLayer(i);
    const names = this.layers();
    now.forEach((id, i) => { if (!old.layerIds().includes(id)) old.appendLayer(id, names[i].name); });
    for (let i = 0; i < now.length; i++) for (let k = old.layerIds().indexOf(now[i]); k > i; k--) old.swapLayers(k - 1);
    return old;
  }
  /** Layers were added, removed or moved since GitHub's version. */
  get layersMoved(): boolean { return this.layerIds().join() !== this.original.layerIds().join(); }

  setKey(layer: number, position: number, binding: string) {
    this.check(binding);
    const src = parseKeymap(this.keymap)[layer].bindings[position];
    this.keymap = applyEdits(this.keymap, [{ src, after: binding }]);
  }

  /** Refuses anything that is not exactly one binding of a known behavior. */
  private check(binding: string) {
    const parsed = parseBindings(binding, 0, binding.length);
    if (parsed.length !== 1 || !/^&\w+( [\w()]+)*$/.test(binding)) throw new Error(`「${binding}」は使えません`);
    this.include(this.keymapPath, binding);
  }

  /** The names in some bindings come from a header the file may not have yet. */
  private include(path: string, binding: string) {
    const [want, header] = /^&out /.test(binding) ? [/zmk\/outputs\.h/, "outputs.h"] : /^&bt /.test(binding) ? [/zmk\/bt\.h/, "bt.h"] : /^&(mkp|mmv|msc) /.test(binding) ? [/zmk\/(pointing|mouse)\.h/, "pointing.h"] : [];
    const text = this.files[path];
    if (!want || want.test(text)) return;
    const last = [...text.matchAll(/^#include .*(?:\r?\n|$)/gm)].at(-1), at = last ? last.index! + last[0].length : 0;
    this.files[path] = splice(text, at, at, `#include <dt-bindings/zmk/${header}>\n`);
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
    this.makeRoom(steps);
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

  macroTiming(label: string): MacroTiming {
    const n = find(this.keymap, "zmk,behavior-macro").find((x) => x.label === label)!;
    return { wait: this.number(this.keymap, n, "wait-ms") ?? 15, tap: this.number(this.keymap, n, "tap-ms") ?? 30 };
  }

  setMacroTiming(label: string, t: MacroTiming) {
    if (![t.wait, t.tap].every((n) => Number.isInteger(n) && n >= 0 && n <= 2000)) throw new Error("時間が正しくありません");
    const now = this.macroTiming(label), node = () => find(this.keymap, "zmk,behavior-macro").find((x) => x.label === label)!;
    if (t.wait !== now.wait) this.keymap = setProp(this.keymap, node(), "wait-ms", `<${t.wait}>`);
    if (t.tap !== now.tap) this.keymap = setProp(this.keymap, node(), "tap-ms", `<${t.tap}>`);
  }

  /** The keyboard queues every press and release of a macro at once and drops what does not fit. */
  private makeRoom(steps: string[]) {
    const need = steps.filter((x) => !x.startsWith("&macro_")).length * 2 + 8;
    if (need > 512) throw new Error("手順が多すぎます。250までにしてください");
    const path = this.paths(/\.conf$/).pop();
    if (!path) { if (need > 64) throw new Error("このキーボードでは、手順は28までです"); return; }
    const now = Number(/^\s*CONFIG_ZMK_BEHAVIORS_QUEUE_SIZE=(\d+)/m.exec(this.files[path])?.[1] ?? 64);
    if (need > now) this.files[path] = setConf(this.files[path], { CONFIG_ZMK_BEHAVIORS_QUEUE_SIZE: String(Math.ceil(need / 64) * 64) });
  }

  /** Where a behavior is used, so that nothing in use is ever deleted. */
  uses(label: string): number {
    return Object.values(this.files).reduce((n, t) => n + (blank(t).match(new RegExp(`&${label}\\b`, "g"))?.length ?? 0), 0);
  }

  removeMacro(label: string) {
    if (this.uses(label)) throw new Error("キーやコンボで使っているので消せません");
    this.keymap = removeNode(this.keymap, find(this.keymap, "zmk,behavior-macro").find((n) => n.label === label)!);
  }

  // --- double tap -----------------------------------------------------------
  private tapNode(label: string): Node { return find(this.keymap, "zmk,behavior-tap-dance").find((n) => n.label === label)!; }

  tapDances(): TapDance[] {
    return find(this.keymap, "zmk,behavior-tap-dance").filter((n) => n.label && prop(n, "bindings")).map((n) => ({
      label: n.label!,
      steps: parseBindings(...this.span(n)).map((b) => tidy(b.text)),
      term: this.number(this.keymap, n, "tapping-term-ms") ?? 200,
    }));
  }

  private number(text: string, n: Node, name: string): number | undefined {
    const v = value(text, n, name);
    return v === undefined ? undefined : evaluate(v.replace(/[<>]/g, " "), sourceDefines(this.keymap)) ?? undefined;
  }

  setTapDance(label: string | null, steps: string[], term: number): string {
    if (steps.length < 2) throw new Error("1回と2回の両方を選んでください");
    for (const s of steps) {
      this.check(s);
      if (this.tapDances().some((t) => s === `&${t.label}`)) throw new Error("ダブルタップの中に、別のダブルタップは入れられません");
    }
    if (!(term >= 50 && term <= 1000)) throw new Error("待ち時間が正しくありません");
    const text = steps.map((s) => `<${s}>`).join(", ");
    if (label !== null) {
      const now = this.tapDances().find((t) => t.label === label)!;
      if (now.steps.join() !== steps.join()) this.keymap = setProp(this.keymap, this.tapNode(label), "bindings", text);
      if (now.term !== term) this.keymap = setProp(this.keymap, this.tapNode(label), "tapping-term-ms", `<${term}>`);
      return label;
    }
    const same = this.tapDances().find((t) => t.term === term && t.steps.join() === steps.join());
    if (same) return same.label;
    const id = this.freeName("app_tap");
    const lines = [`${id}: ${id} {`, '    compatible = "zmk,behavior-tap-dance";', "    #binding-cells = <0>;", `    tapping-term-ms = <${term}>;`, `    bindings = ${text};`, "};"];
    const parent = parse(this.keymap).children.flatMap((c) => c.children).find((c) => c.name === "behaviors");
    if (parent) this.keymap = appendNode(this.keymap, parent, ["", ...lines].slice(parent.children.length ? 0 : 1));
    else this.newSection("behaviors", lines);
    return id;
  }

  removeTapDance(label: string) {
    if (this.uses(label)) throw new Error("キーやコンボで使っているので消せません");
    this.keymap = removeNode(this.keymap, this.tapNode(label));
  }

  // --- hold and tap ---------------------------------------------------------
  /** `&mt { ... }` or the node of one's own. The last one counts. */
  private holdNode(label: string): Node | undefined {
    return find(this.keymap, "zmk,behavior-hold-tap").find((n) => n.label === label) ?? parse(this.keymap).children.filter((n) => n.name === `&${label}`).pop();
  }

  holdTaps(): HoldTap[] {
    const own = find(this.keymap, "zmk,behavior-hold-tap").filter((n) => n.label && prop(n, "bindings"))
      .map((n) => ({ label: n.label!, bindings: parseBindings(...this.span(n)).map((b) => tidy(b.text)), term: 200, quick: 0, idle: 0, flavor: "hold-preferred" }));
    return [...BUILT_IN, ...own].map((h) => {
      const n = this.holdNode(h.label);
      if (!n) return h;
      const number = (name: string, before: number) => Math.max(0, this.number(this.keymap, n, name) ?? before);
      return { ...h, term: number("tapping-term-ms", h.term), quick: number("quick-tap-ms", h.quick), idle: number("require-prior-idle-ms", h.idle), flavor: value(this.keymap, n, "flavor")?.replace(/"/g, "") ?? h.flavor };
    });
  }

  setHoldTap(label: string, t: HoldTiming) {
    if (!(FLAVORS as readonly string[]).includes(t.flavor)) throw new Error("判定のしかたが正しくありません");
    if (![t.term, t.quick, t.idle].every((n) => Number.isInteger(n) && n >= 0 && n <= 2000) || t.term < 50) throw new Error("時間が正しくありません");
    const now = this.holdTaps().find((h) => h.label === label)!;
    const props: [string, string][] = [];
    if (t.term !== now.term) props.push(["tapping-term-ms", `<${t.term}>`]);
    if (t.quick !== now.quick) props.push(["quick-tap-ms", `<${t.quick}>`]);
    if (t.idle !== now.idle) props.push(["require-prior-idle-ms", `<${t.idle}>`]);
    if (t.flavor !== now.flavor) props.push(["flavor", `"${t.flavor}"`]);
    if (!props.length) return;
    if (!this.holdNode(label)) {
      // The root node with the keymap in it: an override has to stand outside.
      const at = parse(this.keymap).children.find((n) => [...walk(n)].some((c) => value(this.keymap, c, "compatible") === '"zmk,keymap"'))!.start;
      this.keymap = splice(this.keymap, at, at, `&${label} {\n};\n\n`);
    }
    for (const [name, text] of props) this.keymap = setProp(this.keymap, this.holdNode(label)!, name, text);
    // Back to how it was: leaves nothing of this behind.
    const added = !this.original.holdNode(label);
    const before = this.original.holdTaps().find((h) => h.label === label);
    if (added && JSON.stringify(before) === JSON.stringify(this.holdTaps().find((h) => h.label === label))) this.keymap = removeNode(this.keymap, this.holdNode(label)!);
  }

  // --- combo timing -----------------------------------------------------------
  comboTiming(id: string): ComboTiming {
    const n = this.comboNode()!.children.find((c) => c.name === id)!;
    const layers = value(this.keymap, n, "layers")?.replace(/[<>]/g, " ").trim().split(/\s+/).filter(Boolean).map((t) => evaluate(t, sourceDefines(this.keymap)) ?? -1);
    return { timeout: this.number(this.keymap, n, "timeout-ms") ?? 50, idle: Math.max(0, this.number(this.keymap, n, "require-prior-idle-ms") ?? 0), layers: (layers ?? []).filter((l) => l >= 0), slow: !!prop(n, "slow-release") };
  }

  /** No layers: works on all of them. */
  setComboTiming(id: string, t: ComboTiming) {
    if (![t.timeout, t.idle].every((n) => Number.isInteger(n) && n >= 0 && n <= 2000) || t.timeout < 10) throw new Error("時間が正しくありません");
    const node = () => this.comboNode()!.children.find((c) => c.name === id)!;
    const now = this.comboTiming(id);
    if (t.timeout !== now.timeout) this.keymap = setProp(this.keymap, node(), "timeout-ms", `<${t.timeout}>`);
    if (t.idle !== now.idle) this.keymap = setProp(this.keymap, node(), "require-prior-idle-ms", `<${t.idle}>`);
    if (t.slow !== now.slow) {
      const n = node(), last = n.props[n.props.length - 1];
      this.keymap = t.slow ? splice(this.keymap, last.end, last.end, `\n${indentAt(this.keymap, last.start)}slow-release;`) : dropProp(this.keymap, n, "slow-release");
    }
    if (t.layers.join() === now.layers.join()) return;
    if (t.layers.length) this.keymap = setProp(this.keymap, node(), "layers", `<${t.layers.join(" ")}>`);
    else this.keymap = dropProp(this.keymap, node(), "layers");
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
    this.include(this.gestureNodes().find((g) => g.pattern === pattern)!.path, binding);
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

  /** Each chain's first `&zip_xy_transform`, told apart by whether that chain scrolls. */
  private turns(scroll: boolean): { path: string; start: number; end: number; flags: string[] }[] {
    return this.paths(/\.(overlay|dtsi|keymap)$/).flatMap((path) => {
      const text = blank(this.files[path]);
      return [...walk(parse(this.files[path]))].flatMap((n) => {
        const chain = prop(n, "input-processors");
        if (!chain) return [];
        const list = text.slice(chain.valueStart, chain.valueEnd);
        const m = /&zip_xy_transform\s+(\([^)]*\)|\w+)/.exec(list);
        if (!m || /scroll/i.test(list) !== scroll) return [];
        const end = chain.valueStart + m.index + m[0].length;
        return [{ path, start: end - m[1].length, end, flags: m[1].match(/INPUT_TRANSFORM_\w+/g) ?? [] }];
      });
    });
  }

  private tuned(key: Tuned): { path: string; node?: Node } | undefined {
    const { name, kind, prop: want } = TUNED[key], files = this.paths(/\.(overlay|dtsi|keymap)$/);
    for (const path of files) {
      const node = kind ? find(this.files[path], kind)[0] : parse(this.files[path]).children.filter((n) => n.name === name).pop();
      if (node && (kind || value(this.files[path], node, "status") !== '"disabled"')) return { path, node };
    }
    if (!name) return undefined;
    // Used by a listener, but nothing set yet.
    const path = files.find((f) => [...walk(parse(this.files[f]))].some((n) => new RegExp(`${name}\\b`).test(value(this.files[f], n, "input-processors") ?? "")));
    return path && want !== "stroke-size" ? { path } : undefined;
  }

  private setTuned(key: Tuned, n: number) {
    const { name, prop: which } = TUNED[key], at = () => this.tuned(key)!;
    if (!at().node) {
      const { path } = at(), root = parse(this.files[path]).children.find((c) => c.name === "/")!;
      this.files[path] = splice(this.files[path], root.start, root.start, `${name} {\n};\n\n`);
    }
    const { path, node } = at();
    this.files[path] = setProp(this.files[path], node!, which, `<${n}>`);
    const mine = at().node!, same = (Object.keys(TUNED) as Tuned[]).filter((k) => TUNED[k].name === name);
    const there = parse(this.base[path]).children.some((c) => c.name === name);
    if (name && !there && same.every((k) => this.get(k) === TUNED[k].before)) this.files[path] = removeNode(this.files[path], mine);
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
      case "cursorX": case "cursorY": case "swapXY": case "scrollX": case "scrollY": {
        const spot = this.turns(TURNS[key].scroll)[0];
        return spot && Number(spot.flags.includes(TURNS[key].flag));
      }
      case "rotation": case "snap": case "snapPush": case "snapTime": case "friction": case "glide": case "deadzone": case "stroke": case "typingGuard": {
        const at = this.tuned(key);
        if (!at) return undefined;
        const n = (at.node && this.number(this.files[at.path], at.node, TUNED[key].prop)) ?? TUNED[key].before;
        return key === "rotation" && n > 180 ? n - 360 : n;
      }
      case "idle": {
        const confs = this.paths(/\.conf$/);
        if (!confs.length) return undefined;
        return Math.round(Number(/^\s*CONFIG_ZMK_IDLE_TIMEOUT=(\d+)/m.exec(this.files[confs[confs.length - 1]])?.[1] ?? 30000) / 1000);
      }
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
    if (!Number.isInteger(n) || n < (key === "rotation" ? -180 : 0) || n > 1_000_000) throw new Error("値が正しくありません");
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
      case "cursorX": case "cursorY": case "swapXY": case "scrollX": case "scrollY": {
        const { flag, scroll } = TURNS[key];
        for (const t of this.turns(scroll).reverse()) {
          const all = Object.values(TURNS).map((x) => x.flag), flags = [...t.flags.filter((f) => f !== flag), ...(n ? [flag] : [])].sort((a, b) => all.indexOf(a) - all.indexOf(b));
          this.files[t.path] = splice(this.files[t.path], t.start, t.end, flags.length > 1 ? `(${flags.join(" | ")})` : flags[0] ?? "0");
        }
        return;
      }
      // Devicetree has no plain negative numbers: 350 degrees are the same turn as -10.
      case "rotation": return this.setTuned(key, (n + 360) % 360);
      case "snap": if (n > 2) throw new Error("値が正しくありません"); return this.setTuned(key, n);
      // One curve for fast, middle and slow, as the module's own defaults.
      case "glide":
        if (n < 900 || n > 999) throw new Error("値が正しくありません");
        this.setTuned(key, n);
        for (const name of ["decay-slow", "decay-tail"]) { const at = this.tuned(key)!; this.files[at.path] = setProp(this.files[at.path], at.node!, name, `<${n}>`); }
        return;
      case "snapPush": case "snapTime": case "friction": case "deadzone": case "stroke": case "typingGuard": return this.setTuned(key, n);
      case "idle":
        if (n < 5) throw new Error("値が正しくありません");
        for (const path of this.paths(/\.conf$/)) {
          const was = this.base[path] ?? "", text = setConf(this.files[path], { CONFIG_ZMK_IDLE_TIMEOUT: n === 30 && !/^\s*CONFIG_ZMK_IDLE_TIMEOUT=/m.test(was) ? null : String(n * 1000) });
          this.files[path] = text === `${was}\n` ? was : text;
        }
        return;
      case "sleep":
        for (const path of this.paths(/\.conf$/)) {
          this.files[path] = setConf(this.files[path], { CONFIG_ZMK_SLEEP: n ? "y" : "n", CONFIG_ZMK_IDLE_SLEEP_TIMEOUT: n ? String(n * 60000) : null });
        }
    }
  }

  /** Puts one setting back to exactly what GitHub has. */
  isChanged(key: Setting) { return this.get(key) !== this.original.get(key); }

  /** Both halves need new firmware when anything but the keymap side changed. */
  get needsBothHalves(): boolean { return this.isChanged("sleep") || this.isChanged("idle"); }

  // --- summary --------------------------------------------------------------
  changes(place: (position: number) => string, label: (binding: string) => string, key = place): Change[] {
    const old = this.baseline(), list: Change[] = [];
    const before = old.layers(), ids = this.layerIds(), known = this.original.layerIds();
    this.original.layers().forEach((l, i) => { if (!ids.includes(known[i])) list.push({ where: "層を削除", before: l.name, after: "なし" }); });
    this.layers().forEach((l, i) => {
      if (!known.includes(ids[i])) list.push({ where: "層を追加", before: "なし", after: l.name });
      else if (before[i].name !== l.name) list.push({ where: "層の名前", before: before[i].name, after: l.name });
    });
    const order = [...known.filter((x) => ids.includes(x)), ...ids.filter((x) => !known.includes(x))], nameOf = (x: string) => this.layers()[ids.indexOf(x)].name;
    if (order.join() !== ids.join()) list.push({ where: "層の順番", before: order.map(nameOf).join("、"), after: ids.map(nameOf).join("、") });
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
    compare("ダブルタップ", old.tapDances(), this.tapDances(), (t) => t.label, (t) => `${label(`&${t.label}`)}（${t.term / 1000}秒以内）`);
    const flavors: Record<string, string> = FLAVOR_NAMES;
    compare("長押しの判定", old.holdTaps(), this.holdTaps(), (h) => h.label, (h) => `${holdName(h.label)}、${h.term / 1000}秒、${flavors[h.flavor] ?? h.flavor}、連打${h.quick / 1000}秒、直前の入力から${h.idle / 1000}秒`);
    const layerNames = this.layers().map((l) => l.name);
    for (const c of this.combos()) {
      if (!old.combos().some((o) => o.id === c.id)) continue;
      const show = (t: ComboTiming) => `${t.timeout / 1000}秒以内、直前の入力から${t.idle / 1000}秒、${t.layers.length ? t.layers.map((l) => layerNames[l] ?? l).join("・") : "すべての層"}${t.slow ? "、最後のキーを離すまで" : ""}`;
      const a = show(old.comboTiming(c.id)), b = show(this.comboTiming(c.id));
      if (a !== b) list.push({ where: `コンボ（${c.positions.map(key).join(" + ")}）の効き方`, before: a, after: b });
    }
    for (const m of this.macros()) {
      if (!old.macros().some((o) => o.label === m.label)) continue;
      const show = (t: MacroTiming) => `押す長さ${t.tap / 1000}秒、間${t.wait / 1000}秒`, a = show(old.macroTiming(m.label)), b = show(this.macroTiming(m.label));
      if (a !== b) list.push({ where: `マクロ（${m.label}）の速さ`, before: a, after: b });
    }
    const directions: Record<string, string> = { GESTURE_UP: "上", GESTURE_DOWN: "下", GESTURE_LEFT: "左", GESTURE_RIGHT: "右" };
    compare("ジェスチャー", old.gestures(), this.gestures(), (g) => g.pattern, (g) => `${directions[g.pattern] ?? g.pattern}で${label(g.binding)}`);
    const names: [Setting, string, (n: number) => string][] = [
      ["cpi", "カーソルの速さ", String], ["scroll", "スクロールの速さ", String],
      ["mouseLayer", "動かすとマウス層にする", (n) => (n ? "オン" : "オフ")], ["mouseLayerTime", "マウス層を保つ時間", (n) => `${n / 1000}秒`],
      ["inertia", "スクロールの慣性", (n) => (n ? "オン" : "オフ")], ["sleep", "スリープ", (n) => (n ? `${n}分` : "なし")],
      ["idle", "休止までの時間", (n) => `${n}秒`],
      ...(["cursorX", "cursorY", "swapXY", "scrollX", "scrollY"] as const).map((k): [Setting, string, (n: number) => string] => [k, TURN_NAMES[k], (n) => (n ? "オン" : "オフ")]),
      ["rotation", "ボールの向きの補正", (n) => `${n}度`], ["snap", "まっすぐ動かす", (n) => SNAPS[n] ?? String(n)],
      ["snapPush", "横や縦から外れるのに要る動き", String], ["snapTime", "外れるまでを数える時間", (n) => `${n / 1000}秒`], ["friction", "慣性の止まりやすさ", String], ["glide", "慣性の伸び", String],
      ["deadzone", "動き始めの遊び", String], ["stroke", "ジェスチャーに要る長さ", String], ["typingGuard", "打った直後にマウス層にしない時間", (n) => `${n / 1000}秒`],
    ];
    for (const [key, name, show] of names) if (this.isChanged(key)) list.push({ where: name, before: show(old.get(key)!), after: show(this.get(key)!) });
    const a = old.hosts(), b = this.hosts();
    const swap = (n: number) => ["そのまま", "入れ替え", "Macなら入れ替え"][n];
    const kind = ["US", "JIS", "OSに合わせる"];
    const first = (n: number) => (n === BY_OS ? "OSに合わせる" : this.layers()[n]?.name ?? String(n));
    SYSTEMS.forEach((name, i) => { if (a.osFirst[i] !== b.osFirst[i]) list.push({ where: `${name}のときのはじめの層`, before: first(a.osFirst[i]), after: first(b.osFirst[i]) }); });
    for (let i = 0; i < HOSTS; i++) {
      if (a.command[i] !== b.command[i]) list.push({ where: `${hostName(i)}、CtrlとCommand`, before: swap(a.command[i]), after: swap(b.command[i]) });
      if (a.jis[i] !== b.jis[i]) list.push({ where: `${hostName(i)}、配列`, before: kind[a.jis[i]], after: kind[b.jis[i]] });
      if (a.first[i] !== b.first[i]) list.push({ where: `${hostName(i)}、はじめの層`, before: first(a.first[i]), after: first(b.first[i]) });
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

