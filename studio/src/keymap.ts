// Reads and edits the `bindings = <...>` of a ZMK .keymap file in place.
// Everything outside the edited bindings stays byte-for-byte identical.
import constants from "./constants.json";

/** A binding as Studio reports it: device-local behavior id and two cells. */
export interface DeviceBinding { b: number; p1: number; p2: number }
export interface DeviceBehavior { id: number; name: string }
/**
 * `def` is what the firmware was built with, `cur` what the device holds now.
 * `unsaved`: positions tried out just now. `saved`: positions with a value in
 * flash, which wins over `def` even after new firmware is written.
 */
export interface DeviceLayer { id: number; name: string; def: DeviceBinding[]; cur: DeviceBinding[]; unsaved?: number[]; saved?: number[] }
export interface DeviceKeymap { device: string; address?: string; layers: DeviceLayer[]; behaviors: DeviceBehavior[] }

export interface SourceBinding { start: number; end: number; text: string; label: string; params: string[] }
export interface SourceLayer { name: string; bindings: SourceBinding[] }

const CONSTANTS = constants as Record<string, number>;
const MODS: Record<string, number> = { LC: 0x01, LS: 0x02, LA: 0x04, LG: 0x08, RC: 0x10, RS: 0x20, RA: 0x40, RG: 0x80 };
/** Macros that expand to two cells. */
const PAIRS = new Set([
  "BT_CLR", "BT_NXT", "BT_PRV", "BT_CLR_ALL", "RGB_TOG", "RGB_ON", "RGB_OFF", "RGB_HUI", "RGB_HUD", "RGB_SAI",
  "RGB_SAD", "RGB_BRI", "RGB_BRD", "RGB_SPI", "RGB_SPD", "RGB_EFF", "RGB_EFR", "BL_ON", "BL_OFF", "BL_TOG",
  "BL_INC", "BL_DEC", "BL_CYCLE",
]);
/** Labels of ZMK's own behaviors by Studio display name, with cell count. */
const STANDARD: Record<string, [string, number]> = {
  "Key Press": ["kp", 1], "Momentary Layer": ["mo", 1], "Transparent": ["trans", 0], "None": ["none", 0],
  "Mod-Tap": ["mt", 2], "Layer-Tap": ["lt", 2], "Toggle Layer": ["tog", 1], "To Layer": ["to", 1],
  "Sticky Key": ["sk", 1], "Sticky Layer": ["sl", 1], "Key Toggle": ["kt", 1], "Bluetooth": ["bt", 2],
  "Output Selection": ["out", 1], "Underglow": ["rgb_ug", 2], "External Power": ["ext_power", 1],
  "Caps Word": ["caps_word", 0], "Grave/Escape": ["gresc", 0], "Key Repeat": ["key_repeat", 0],
  "Backlight": ["bl", 2], "Studio Unlock": ["studio_unlock", 0], "Reset": ["sys_reset", 0],
  "Bootloader": ["bootloader", 0], "Mouse Key Press": ["mkp", 1],
};

/** Same length as the input, comments and preprocessor lines blanked. */
function blank(text: string): string {
  const spaces = (s: string) => s.replace(/[^\n]/g, " ");
  return text
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"/g, (m) => (m[0] === '"' ? m : spaces(m)))
    .replace(/^[ \t]*#(?:[^\n]*\\\r?\n)*[^\n]*$/gm, (m) => (/^[ \t]*#[\w-]+-cells/.test(m) ? m : spaces(m)));
}

function matching(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '"') i = text.indexOf('"', i + 1);
    else if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i;
  }
  throw new Error("かっこの対応が取れません");
}

function parseBindings(text: string, from: number, to: number): SourceBinding[] {
  const tokens: { start: number; end: number }[] = [];
  let i = from;
  while (i < to) {
    if (/[\s<>,]/.test(text[i])) { i++; continue; }
    const start = i;
    let depth = 0;
    while (i < to && (depth > 0 || !/[\s<>,&]/.test(text[i]) || i === start)) {
      if (text[i] === "(") depth++;
      if (text[i] === ")") depth--;
      i++;
    }
    tokens.push({ start, end: i });
  }
  const result: SourceBinding[] = [];
  for (const { start, end } of tokens) {
    const word = text.slice(start, end);
    const last = result[result.length - 1];
    if (word[0] === "&") result.push({ start, end, text: "", label: word.slice(1), params: [] });
    else if (!last) throw new Error(`「${word}」を読めません（マクロで書かれたキーマップには未対応です）`);
    else { last.params.push(word); last.end = end; }
  }
  for (const b of result) b.text = text.slice(b.start, b.end);
  return result;
}

export function parseKeymap(source: string): SourceLayer[] {
  const text = blank(source);
  const nodes = [...text.matchAll(/\bkeymap\s*\{/g)].map((m) => {
    const open = m.index! + m[0].length - 1;
    return [open, matching(text, open)] as const;
  }).filter(([a, b]) => /compatible\s*=\s*"zmk,keymap"/.test(text.slice(a, b)));
  if (nodes.length !== 1) throw new Error(`キーマップの本体が${nodes.length}か所あり、書き換え先を決められません`);
  const [open, close] = nodes[0];
  const layers: SourceLayer[] = [];
  const child = /([\w-]+)\s*\{/g;
  child.lastIndex = open + 1;
  for (let m = child.exec(text); m && m.index < close; m = child.exec(text)) {
    const bodyOpen = m.index + m[0].length - 1;
    const bodyClose = matching(text, bodyOpen);
    const body = text.slice(bodyOpen, bodyClose);
    child.lastIndex = bodyClose;
    if (/status\s*=\s*"(disabled|reserved)"/.test(body)) continue;
    const found = /(?:^|[\s;{])bindings\s*=\s*(<[^;]*>)\s*;/.exec(body);
    if (!found) continue;
    const start = bodyOpen + found.index + found[0].indexOf("<");
    const name = /(?:display-name|label)\s*=\s*"([^"]*)"/.exec(body)?.[1] ?? m[1];
    layers.push({ name, bindings: parseBindings(text, start, start + found[1].length) });
  }
  return layers;
}

function sourceDefines(source: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const m of source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ").matchAll(/^[ \t]*#define[ \t]+(\w+)[ \t]+([^\n]+?)[ \t]*$/gm)) result[m[1]] = m[2];
  return result;
}

/** Value of one cell, or null when it uses something unknown. */
function evaluate(text: string, defines: Record<string, string>, depth = 0): number | null {
  const t = text.trim();
  if (depth > 20 || !t) return null;
  if (/^(0x[\da-f]+|\d+)$/i.test(t)) return Number(t) >>> 0;
  if (t in defines) return evaluate(defines[t], defines, depth + 1);
  if (Object.hasOwn(CONSTANTS, t)) return CONSTANTS[t] >>> 0;
  const call = /^(\w+)\s*\(([\s\S]*)\)$/.exec(t);
  if (call && call[1] in MODS) {
    const inner = evaluate(call[2], defines, depth + 1);
    return inner === null ? null : ((MODS[call[1]] << 24) | inner) >>> 0;
  }
  const paren = /^\(([\s\S]*)\)$/.exec(t);
  return paren ? evaluate(paren[1], defines, depth + 1) : null;
}

function cells(binding: SourceBinding, defines: Record<string, string>): (number | null)[] {
  return binding.params.flatMap((p) => {
    if (!PAIRS.has(p)) return [evaluate(p, defines)];
    const command = CONSTANTS[`${p}_CMD`];
    return [command ?? null, 0];
  });
}

/** Preferred spelling per HID usage: the first name in ZMK's keys.h. */
const KEY_NAMES = new Map<number, string>();
for (const [name, value] of Object.entries(CONSTANTS)) {
  if (value >= 0x10000 && !/^(MOVE|SCRL|MOD)_/.test(name) && !KEY_NAMES.has(value)) KEY_NAMES.set(value, name);
}

/** Spells a HID usage: exact name, else modifier functions around the base key. */
export function keyText(value: number, known: Map<number, string> = KEY_NAMES): string {
  const exact = known.get(value) ?? KEY_NAMES.get(value);
  if (exact) return exact;
  const mods = value >>> 24;
  const base = value & 0xffffff;
  let text = known.get(base) ?? KEY_NAMES.get(base) ?? `0x${base.toString(16)}`;
  for (const [name, bit] of Object.entries(MODS).reverse()) if (mods & bit) text = `${name}(${text})`;
  return text;
}

export interface Change { layer: number; layerName: string; position: number; before: string; after: string; unsaved: boolean; blocked: boolean }
export interface Mismatch { layer: number; position: number; source: string }
export interface Plan {
  changes: Change[];
  /** Positions where the repository differs from the firmware on the keyboard. */
  mismatches: Mismatch[];
  /** Changes that cannot be written; nothing may be committed while any exist. */
  problems: string[];
  text: string;
}

const same = (a: DeviceBinding, b: DeviceBinding) => a.b === b.b && a.p1 === b.p1 && a.p2 === b.p2;

export function planEdits(source: string, device: DeviceKeymap): Plan {
  const layers = parseKeymap(source);
  const defines = sourceDefines(source);
  const problems: string[] = [];
  const mismatches: Mismatch[] = [];
  const names = new Map(device.behaviors.map((b) => [b.id, b.name]));

  for (const layer of device.layers) {
    const own = layers[layer.id];
    if (!own) problems.push(`レイヤー「${layer.name}」がGitHubのキーマップにありません`);
    else if (own.bindings.length !== layer.def.length || layer.cur.length !== layer.def.length)
      problems.push(`レイヤー「${layer.name}」のキー数が違います（GitHub ${own.bindings.length} / 本体 ${layer.def.length}）`);
  }
  if (problems.length) return { changes: [], mismatches, problems, text: source };

  // Learn which label each device behavior id stands for by comparing the
  // firmware's built-in keymap with the source it was built from.
  const votes = new Map<number, Map<string, number>>();
  const cellCount = new Map<string, number>(Object.values(STANDARD));
  const spelling = new Map<number, string>();
  for (const layer of device.layers) {
    layers[layer.id].bindings.forEach((src, i) => {
      const def = layer.def[i];
      const values = cells(src, defines);
      cellCount.set(src.label, values.length);
      const vote = votes.get(def.b) ?? new Map<string, number>();
      vote.set(src.label, (vote.get(src.label) ?? 0) + 1);
      votes.set(def.b, vote);
      if (["kp", "mt", "lt", "sk", "kt"].includes(src.label)) {
        const text = src.params[src.params.length - 1];
        const value = values[values.length - 1];
        if (value != null && /^\w+$/.test(text) && !(text in defines) && !spelling.has(value)) spelling.set(value, text);
      }
    });
  }
  const labels = new Map<number, string>();
  for (const [id, name] of names) {
    const standard = STANDARD[name]?.[0];
    const best = [...(votes.get(id) ?? [])].sort((a, b) => b[1] - a[1]);
    if (standard) labels.set(id, standard);
    else if (best.length && (best.length === 1 || best[0][1] > best[1][1])) labels.set(id, best[0][0]);
  }

  const agrees = (src: SourceBinding, dev: DeviceBinding) => {
    if (labels.get(dev.b) !== src.label) return false;
    const values = cells(src, defines);
    return values.every((v, i) => v === null || v === ((i === 0 ? dev.p1 : dev.p2) >>> 0));
  };

  const write = (dev: DeviceBinding): string | null => {
    // Reuse a spelling that already exists in the file whenever there is one.
    for (const l of layers) for (const src of l.bindings) if (cells(src, defines).every((v) => v !== null) && agrees(src, dev)) return src.text.replace(/\s+/g, " ");
    const label = labels.get(dev.b);
    const count = label === undefined ? undefined : cellCount.get(label);
    if (label === undefined || count === undefined || count > 2) return null;
    const values = [dev.p1 >>> 0, dev.p2 >>> 0].slice(0, count);
    if (label === "bt" || label === "rgb_ug" || label === "bl") {
      const prefix = { bt: "BT_", rgb_ug: "RGB_", bl: "BL_" }[label];
      const command = Object.keys(CONSTANTS).find((n) => n.startsWith(prefix) && n.endsWith("_CMD") && CONSTANTS[n] === values[0]);
      const short = command?.slice(0, -4);
      if (short && PAIRS.has(short) && values[1] === 0) return `&${label} ${short}`;
      if (label === "bt" && short) return `&bt ${short} ${values[1]}`;
    }
    if (label === "mkp") {
      const button = ["MB1", "MB2", "MB3", "MB4", "MB5"].find((n) => CONSTANTS[n] === values[0]);
      if (button) return `&mkp ${button}`;
    }
    const isKey = (v: number) => v >= 0x10000 && v !== 0xffffffff;
    const keyCells = !["mmv", "msc", "mmv_input", "rgb_ug", "bl"].includes(label);
    return [`&${label}`, ...values.map((v) => (keyCells && isKey(v) ? keyText(v, spelling) : String(v)))].join(" ");
  };

  const changes: Change[] = [];
  const edits: { src: SourceBinding; after: string }[] = [];
  for (const layer of device.layers) {
    layers[layer.id].bindings.forEach((src, position) => {
      const def = layer.def[position];
      const cur = layer.cur[position];
      if (!agrees(src, def)) mismatches.push({ layer: layer.id, position, source: src.text });
      if (same(def, cur) || (agrees(src, cur) && cells(src, defines).every((v) => v !== null))) return;
      const after = write(cur);
      const layerName = layer.name || layers[layer.id].name;
      if (after === null) {
        problems.push(`${layerName} の${position}番: 「${names.get(cur.b) ?? cur.b}」の書き方が分かりません`);
        return;
      }
      changes.push({ layer: layer.id, layerName, position, before: src.text.replace(/\s+/g, " "), after, unsaved: layer.unsaved?.includes(position) ?? false,
        blocked: Boolean(layer.unsaved?.includes(position) && layer.saved?.includes(position)) });
      edits.push({ src, after });
    });
  }
  return { changes, mismatches, problems, text: problems.length ? source : applyEdits(source, edits) };
}

function applyEdits(source: string, edits: { src: SourceBinding; after: string }[]): string {
  let text = source;
  for (const { src, after } of [...edits].sort((a, b) => b.src.start - a.src.start)) {
    // Keep the columns of a hand-aligned keymap aligned where there is room.
    let end = src.end;
    let replacement = after;
    const gap = /^ */.exec(text.slice(end))![0].length;
    const atLineEnd = /^ *\r?(\n|$)/.test(text.slice(end));
    const difference = after.length - (src.end - src.start);
    if (!atLineEnd && gap > 1) {
      if (difference > 0) end += Math.min(difference, gap - 1);
      else replacement += " ".repeat(-difference);
    }
    text = text.slice(0, src.start) + replacement + text.slice(end);
  }
  return text;
}
