// What a key can do, in words, and how that is written in a keymap.
import { GONE, type Project } from "./model";

const KEYS: [string, string][] = [
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((c): [string, string] => [c, c]),
  ..."1234567890".split("").map((c): [string, string] => [`NUMBER_${c}`, c]),
  ...Array.from({ length: 24 }, (_, i): [string, string] => [`F${i + 1}`, `F${i + 1}`]),
];
const SYMBOLS: [string, string][] = [
  ["MINUS", "-"], ["EQUAL", "="], ["LEFT_BRACKET", "["], ["RIGHT_BRACKET", "]"], ["BACKSLASH", "\\"], ["SEMICOLON", ";"],
  ["SINGLE_QUOTE", "'"], ["GRAVE", "`"], ["COMMA", ","], ["PERIOD", "."], ["SLASH", "/"], ["EXCLAMATION", "!"], ["AT_SIGN", "@"],
  ["HASH", "#"], ["DOLLAR", "$"], ["PERCENT", "%"], ["CARET", "^"], ["AMPERSAND", "&"], ["ASTERISK", "*"], ["LEFT_PARENTHESIS", "("],
  ["RIGHT_PARENTHESIS", ")"], ["UNDERSCORE", "_"], ["PLUS", "+"], ["LEFT_BRACE", "{"], ["RIGHT_BRACE", "}"], ["PIPE", "|"],
  ["COLON", ":"], ["DOUBLE_QUOTES", "\""], ["TILDE", "~"], ["LESS_THAN", "<"], ["GREATER_THAN", ">"], ["QUESTION", "?"],
];
const ACTIONS: [string, string][] = [
  ["ESCAPE", "Esc"], ["TAB", "Tab"], ["BACKSPACE", "BS"], ["DELETE", "Del"], ["ENTER", "Enter"], ["SPACE", "Space"],
  ["LEFT_ARROW", "←"], ["DOWN_ARROW", "↓"], ["UP_ARROW", "↑"], ["RIGHT_ARROW", "→"], ["HOME", "Home"], ["END", "End"],
  ["PAGE_UP", "PgUp"], ["PAGE_DOWN", "PgDn"], ["INSERT", "Ins"], ["PRINTSCREEN", "PrtSc"], ["CAPSLOCK", "Caps"], ["K_CONTEXT_MENU", "メニュー"],
  ["LANGUAGE_1", "かな"], ["LANGUAGE_2", "英数"], ["INTERNATIONAL_4", "変換"], ["INTERNATIONAL_5", "無変換"], ["INTERNATIONAL_2", "カナ"], ["GLOBE", "Globe"],
  ["C_VOLUME_UP", "音＋"], ["C_VOLUME_DOWN", "音−"], ["C_MUTE", "消音"], ["C_PLAY_PAUSE", "再生"], ["C_PREVIOUS", "前の曲"], ["C_NEXT", "次の曲"],
  ["C_BRI_INC", "明るく"], ["C_BRI_DN", "暗く"], ["C_STOP", "停止"], ["C_FAST_FORWARD", "早送り"], ["C_REWIND", "巻戻し"], ["C_EJECT", "取出し"],
  ["SCROLLLOCK", "ScrLk"], ["PAUSE_BREAK", "Pause"], ["K_LOCK", "ロック"],
];
const PAD: [string, string][] = [
  ..."1234567890".split("").map((c): [string, string] => [`KP_NUMBER_${c}`, c]),
  ["KP_DOT", "."], ["KP_PLUS", "+"], ["KP_MINUS", "-"], ["KP_MULTIPLY", "*"], ["KP_DIVIDE", "/"], ["KP_EQUAL", "="], ["KP_ENTER", "Enter"], ["KP_NUMLOCK", "NumLk"],
];
const MODIFIERS: [string, string][] = [
  ["LEFT_CONTROL", "Ctrl"], ["LEFT_SHIFT", "Shift"], ["LEFT_ALT", "Alt"], ["LEFT_GUI", "Win"],
  ["RIGHT_CONTROL", "右Ctrl"], ["RIGHT_SHIFT", "右Shift"], ["RIGHT_ALT", "右Alt"], ["RIGHT_GUI", "右Win"],
];
const NAMES = new Map([...KEYS, ...SYMBOLS, ...ACTIONS, ...MODIFIERS, ...PAD.map(([k, l]): [string, string] => [k, `テンキー${l}`])]);
/** Other spellings ZMK accepts for keys of the lists above. */
const ALIASES: Record<string, string> = {
  ESC: "ESCAPE", BSPC: "BACKSPACE", BKSP: "BACKSPACE", DEL: "DELETE", RET: "ENTER", RETURN: "ENTER", LEFT: "LEFT_ARROW", RIGHT: "RIGHT_ARROW", UP: "UP_ARROW", DOWN: "DOWN_ARROW",
  PG_UP: "PAGE_UP", PG_DN: "PAGE_DOWN", INS: "INSERT", PSCRN: "PRINTSCREEN", CAPS: "CAPSLOCK", CLCK: "CAPSLOCK", LANG1: "LANGUAGE_1", LANG2: "LANGUAGE_2", LANG_KANA: "LANGUAGE_1", LANG_EISU: "LANGUAGE_2",
  INT_HENKAN: "INTERNATIONAL_4", INT4: "INTERNATIONAL_4", INT_MUHENKAN: "INTERNATIONAL_5", INT5: "INTERNATIONAL_5",
  DOT: "PERIOD", FSLH: "SLASH", BSLH: "BACKSLASH", SEMI: "SEMICOLON", SQT: "SINGLE_QUOTE", APOSTROPHE: "SINGLE_QUOTE", APOS: "SINGLE_QUOTE", LBKT: "LEFT_BRACKET", RBKT: "RIGHT_BRACKET",
  EXCL: "EXCLAMATION", AT: "AT_SIGN", POUND: "HASH", DLLR: "DOLLAR", PRCNT: "PERCENT", AMPS: "AMPERSAND", STAR: "ASTERISK", ASTRK: "ASTERISK", LPAR: "LEFT_PARENTHESIS", RPAR: "RIGHT_PARENTHESIS",
  UNDER: "UNDERSCORE", LBRC: "LEFT_BRACE", RBRC: "RIGHT_BRACE", DQT: "DOUBLE_QUOTES", LT: "LESS_THAN", GT: "GREATER_THAN", QMARK: "QUESTION",
  LCTRL: "LEFT_CONTROL", LCTL: "LEFT_CONTROL", LSHIFT: "LEFT_SHIFT", LSHFT: "LEFT_SHIFT", LSFT: "LEFT_SHIFT", LALT: "LEFT_ALT", LGUI: "LEFT_GUI", LCMD: "LEFT_GUI", LWIN: "LEFT_GUI", LEFT_WIN: "LEFT_GUI", LEFT_COMMAND: "LEFT_GUI",
  RCTRL: "RIGHT_CONTROL", RSHIFT: "RIGHT_SHIFT", RSHFT: "RIGHT_SHIFT", RALT: "RIGHT_ALT", RGUI: "RIGHT_GUI",
  C_VOL_UP: "C_VOLUME_UP", C_VOL_DN: "C_VOLUME_DOWN", C_PP: "C_PLAY_PAUSE", C_PREV: "C_PREVIOUS", C_BRI_UP: "C_BRI_INC", C_BRI_DEC: "C_BRI_DN", C_BRIGHTNESS_INC: "C_BRI_INC", C_BRIGHTNESS_DEC: "C_BRI_DN",
};
for (let n = 0; n <= 9; n++) ALIASES[`N${n}`] = `NUMBER_${n}`;

export type Mod = "LC" | "LS" | "LA" | "LG";
export const MODS: [Mod, string][] = [["LC", "Ctrl"], ["LS", "Shift"], ["LA", "Alt"], ["LG", "Win"]];
const OTHER_MODS: Record<string, string> = { RC: "右Ctrl", RS: "右Shift", RA: "右Alt", RG: "右Win" };

/** A plain key, possibly with modifiers and a second meaning when held. */
export interface KeyChoice { key: string; mods: Mod[]; hold: { mod: string } | { layer: number } | null }

const canonical = (k: string) => ALIASES[k] ?? k;

export function readKey(binding: string): KeyChoice | null {
  const m = /^&(kp|mt|lt) (?:(\w+) )?([\w()]+)$/.exec(binding);
  if (!m || (m[1] === "kp") !== !m[2]) return null;
  const mods: Mod[] = [];
  let key = m[3];
  for (let f = /^(L[CSAG])\((.+)\)$/.exec(key); f; f = /^(L[CSAG])\((.+)\)$/.exec(key)) { mods.push(f[1] as Mod); key = f[2]; }
  if (!/^\w+$/.test(key)) return null;
  const hold = m[1] === "mt" ? { mod: canonical(m[2]) } : m[1] === "lt" ? (/^\d+$/.test(m[2]) ? { layer: Number(m[2]) } : null) : null;
  return m[1] === "lt" && !hold ? null : { key: canonical(key), mods, hold };
}

export function writeKey(c: KeyChoice): string {
  const key = MODS.map(([m]) => m).filter((m) => c.mods.includes(m)).reduceRight((k, m) => `${m}(${k})`, c.key);
  return !c.hold ? `&kp ${key}` : "mod" in c.hold ? `&mt ${c.hold.mod} ${key}` : `&lt ${c.hold.layer} ${key}`;
}

const keyName = (k: string): string => {
  const f = /^([LR][CSAG])\((.+)\)$/.exec(k);
  if (f) return `${MODS.find(([m]) => m === f[1])?.[1] ?? OTHER_MODS[f[1]]}+${keyName(f[2])}`;
  return NAMES.get(canonical(k)) ?? k.replace(/_/g, " ");
};

const FIXED: Record<string, string> = {
  "&trans": "下の層と同じ", "&none": "なし", "&caps_word": "Caps Word", "&key_repeat": "くり返し", "&bootloader": "書き込みモード", "&sys_reset": "再起動",
  "&studio_unlock": "ロック解除", "&bt BT_CLR": "BTを消す", "&bt BT_CLR_ALL": "BTを全部消す", "&bt BT_NXT": "次のBT", "&bt BT_PRV": "前のBT",
  "&out OUT_TOG": "USB/BT切替", "&out OUT_USB": "USBへ", "&out OUT_BLE": "BTへ", "&mkp MB1": "左クリック", "&mkp MB2": "右クリック", "&mkp MB3": "中クリック", "&mkp MB4": "戻る", "&mkp MB5": "進む",
  "&gresc": "Esc、Shiftで`", "&mmv MOVE_UP": "カーソル↑", "&mmv MOVE_DOWN": "カーソル↓", "&mmv MOVE_LEFT": "カーソル←", "&mmv MOVE_RIGHT": "カーソル→",
  "&msc SCRL_UP": "スクロール↑", "&msc SCRL_DOWN": "スクロール↓", "&msc SCRL_LEFT": "スクロール←", "&msc SCRL_RIGHT": "スクロール→",
  "&mkp LCLK": "左クリック", "&mkp RCLK": "右クリック", "&mkp MCLK": "中クリック",
};
const SHORT: Record<string, string> = {
  "&trans": "", "&none": "×", "&bootloader": "書込", "&sys_reset": "再起動", "&studio_unlock": "解除", "&mkp MB1": "左", "&mkp MB2": "右", "&mkp MB3": "中", "&mkp LCLK": "左", "&mkp RCLK": "右", "&mkp MCLK": "中", "&bt BT_CLR": "BT消",
};

/** The keyboard's own behaviors, for wording. */
export interface Own { taps: Record<string, string[]>; holds: Record<string, string[]> }
export const NOTHING: Own = { taps: {}, holds: {} };
export const ownOf = (p: Project): Own => ({
  taps: Object.fromEntries(p.tapDances().map((t) => [`&${t.label}`, t.steps])),
  holds: Object.fromEntries(p.holdTaps().filter((h) => h.label !== "mt" && h.label !== "lt").map((h) => [`&${h.label}`, h.bindings])),
});

/** Full wording. `layers` are the layer names. */
export function describe(binding: string, layers: string[], own = NOTHING): string {
  if (FIXED[binding]) return FIXED[binding];
  const [head, ...rest] = binding.split(" ");
  const layer = (n: string) => layers[Number(n)] ?? (Number(n) === GONE ? "消した層" : `層${n}`);
  switch (head) {
    case "&kp": return keyName(rest[0]);
    case "&mt": return `${keyName(rest[1])}、長押しで${keyName(rest[0])}`;
    case "&lt": return `${keyName(rest[1])}、長押しで${layer(rest[0])}`;
    case "&mo": return `押す間${layer(rest[0])}`;
    case "&to": return `${layer(rest[0])}へ`;
    case "&tog": return `${layer(rest[0])}を入切`;
    case "&sl": return `次だけ${layer(rest[0])}`;
    case "&sk": return `次だけ${keyName(rest[0])}`;
    case "&kt": return `${keyName(rest[0])}を入切`;
    case "&bt": return rest[0] === "BT_SEL" ? `BT ${rest[1]}` : rest.join(" ");
    default:
      if (own.taps[head]) return own.taps[head].map((b, i) => `${i ? `${i + 1}回で` : ""}${describe(b, layers, { taps: {}, holds: own.holds })}`).join("、");
      if (own.holds[head]) return `${describe(`${own.holds[head][1]} ${rest[1]}`, layers)}、長押しで${heldName(own.holds[head][0], rest[0], layers)}`;
      return [head.slice(1), ...rest].join(" ");
  }
}

const heldName = (hold: string, param: string, layers: string[]) => (hold === "&mouse_gesture" ? "ジェスチャー" : describe(`${hold} ${param}`, layers));

/** Two short lines for a key cap: what it types, and what holding it does. */
export function cap(binding: string, layers: string[], own = NOTHING): { main: string; sub: string } {
  if (binding in SHORT) return { main: SHORT[binding], sub: "" };
  const [head, a, b] = binding.split(" ");
  const name = (k: string) => {
    const t = keyName(k);
    const m = /^(Ctrl|Shift|Alt|Win)\+(.)$/.exec(t);
    return m ? `${m[1][0]}+${m[2]}` : t;
  };
  if (head === "&kp") return { main: name(a), sub: "" };
  if (head === "&mt") return { main: name(b), sub: keyName(a).replace("右", "") };
  if (head === "&lt") return { main: name(b), sub: layers[Number(a)] ?? a };
  if (head === "&mo" || head === "&to" || head === "&tog" || head === "&sl") return { main: layers[Number(a)] ?? a, sub: "" };
  if (own.taps[head]) return { main: cap(own.taps[head][0], layers).main, sub: cap(own.taps[head][1], layers).main };
  if (own.holds[head]) return { main: cap(`${own.holds[head][1]} ${b}`, layers).main, sub: own.holds[head][0] === "&mouse_gesture" ? "動作" : cap(`${own.holds[head][0]} ${a}`, layers).main };
  if (head === "&sk" || head === "&kt") return { main: name(a).replace("右", ""), sub: head === "&sk" ? "次だけ" : "入切" };
  if (head === "&bt") return { main: `BT${b ?? ""}`, sub: "" };
  if (head === "&mkp") return { main: FIXED[binding] ?? a, sub: "" };
  return { main: head.slice(1).replace(/_/g, " "), sub: "" };
}

export interface Group { name: string; items: { binding: string; label: string }[]; keys: boolean }

export function groups(p: Project): Group[] {
  const layers = p.layers().map((l) => l.name), own = ownOf(p), taps = new Set(p.tapDances().map((t) => t.label));
  const keys = (name: string, list: [string, string][]): Group => ({ name, keys: true, items: list.map(([k, label]) => ({ binding: `&kp ${k}`, label })) });
  const items = (name: string, list: string[]): Group => ({ name, keys: false, items: list.map((b) => ({ binding: b, label: describe(b, layers, own) })) });
  return [
    keys("文字", KEYS.slice(0, 26)), keys("数字", KEYS.slice(26)), keys("記号", SYMBOLS), keys("操作", ACTIONS), keys("修飾", MODIFIERS), keys("テンキー", PAD),
    items("層", layers.flatMap((_, i) => (i ? [`&mo ${i}`, `&tog ${i}`, `&to ${i}`, `&sl ${i}`] : [`&to ${i}`]))),
    items("マウス", ["&mkp MB1", "&mkp MB2", "&mkp MB3", "&mkp MB4", "&mkp MB5", ...["UP", "DOWN", "LEFT", "RIGHT"].map((d) => `&msc SCRL_${d}`), ...["UP", "DOWN", "LEFT", "RIGHT"].map((d) => `&mmv MOVE_${d}`)]),
    items("BT", [...[0, 1, 2, 3, 4].map((n) => `&bt BT_SEL ${n}`), "&bt BT_NXT", "&bt BT_PRV", "&bt BT_CLR", "&out OUT_TOG", "&out OUT_USB", "&out OUT_BLE"]),
    items("マクロ", [...p.macros().map((m) => `&${m.label}`), ...p.customBehaviors().filter((l) => !taps.has(l)).map((l) => `&${l}`)]),
    items("ダブルタップ", [...taps].map((l) => `&${l}`)),
    items("その他", ["&trans", "&none", "&caps_word", "&key_repeat", ...MODIFIERS.slice(0, 4).map(([k]) => `&sk ${k}`), "&kt LEFT_SHIFT", "&gresc", "&studio_unlock", "&bootloader", "&sys_reset"]),
  ].filter((g) => g.items.length);
}

/** The key presses that type a text on a US layout. Throws on a character without a key. */
export function typing(text: string): string[] {
  const plain = new Map([...SYMBOLS, ...KEYS.slice(26, 36)].map(([k, c]) => [c, k]));
  return [...text].map((c) => {
    if (/[a-z]/.test(c)) return `&kp ${c.toUpperCase()}`;
    if (/[A-Z]/.test(c)) return `&kp LS(${c})`;
    const key = c === " " ? "SPACE" : plain.get(c);
    if (!key) throw new Error(`「${c}」は入力できません。英数字と記号だけ使えます`);
    return `&kp ${key}`;
  });
}

export const holdChoices = (layers: string[]): { label: string; hold: KeyChoice["hold"] }[] => [
  { label: "なし", hold: null },
  ...MODIFIERS.map(([mod, label]) => ({ label, hold: { mod } })),
  ...layers.map((label, layer) => ({ label, hold: { layer } })).slice(1),
];
