// The app's screens. State lives in `s`; every change redraws the screen.
import { connectNative, preferCable } from "./ble";
import { builtFrom, commitOf, enterBootloader, readBuild, readPairings, type Pairing, preferUsb, readConnections, selectHost, Silent } from "./bootloader";
import { COLORS, colorName, ICONS, lookText, toHex, toHsl, type Hsl, type Look } from "./look";
import { bounced, clearIncidents, openSwitches, readHealth, sinceStart, type Health, type Incident, type Switch } from "./diagnostics";
import type { ByteTransport } from "./guard";
import type { Host } from "./bootloader";
import { BY_OS, SYSTEMS, outcome, type Command, type Hosts, type Layout } from "./hosts";
import { FirmwareError, roleOf, serialDfu, uf2ToImage, type FirmwareImage } from "./firmware";
import {
  centralFile, commitFiles, commitMessage, concernsOnly, firmwareArtifact, FlowError, recentRuns, listKeymaps, listRepos, loadProject,
  otherFile, selectable, sideOf, waitForBuild, type Github, type Loaded, type Reply, type Repo, type Target,
} from "./flow";
import type { Mismatch } from "./keymap";
import { Live, LiveError } from "./live";
import { Project, type Change, type Files, type Key, type Macro, type Setting, FLAVOR_NAMES, FLAVORS, SNAPS, TURN_NAMES, holdName, type ComboTiming, type HoldTiming, type MacroTiming } from "./model";
import { cableStudio, decode, isBootloader, isKeyboard, isKnownBoard, Usb, type UsbDevice } from "./usb";
import { cap, describe, groups, holdChoices, MODS, NOTHING, ownOf, readKey, typing, writeKey } from "./picker";

/** Implemented by MainActivity.kt, and by desktop/src for Mac and Windows. */
interface NativeApp {
  info(): string;
  select(address: string, name: string): void;
  save(address: string, key: "target" | "job" | "project" | "versions" | "widget" | "hosts", json: string): void;
  setTheme(theme: Theme): void;
  /** Android: the background of the widgets, a picture of it (PNG, base64), the launcher icon. */
  setWidgetLook?(color: string, clear: number): void;
  widgetPicture?(color: string, clear: number): string;
  setIcon?(id: string): void;
  /** While on, every new battery value arrives in __aeroguBattery. */
  watch(on: boolean): void;
  /** Real-time widgets while the app is closed. */
  setWidgetTime(minutes: number): void;
  copy(text: string): void;
  setToken(token: string): void;
  openUrl(url: string): void;
  addWidget(size: string): void;
  openBluetooth(): void;
  keepAwake(on: boolean): void;
  /** Ends the wait for the bootloader's drive; a write under way goes on. */
  stopDrive(): void;
  askPermission(): void;
  /** Mac and Windows: whether the app starts with the computer. */
  setLogin?(on: boolean): void;
  call(id: number, kind: string, argument: string): void;
}
declare const AeroguApp: NativeApp;

interface Slot { label: string; percent: number | null; fresh: boolean; low: boolean; unstable: boolean; timeMs: number }
/** Survives closing the app, so that a running build is picked up again. */
interface Job { commit?: string; undo?: { files: Files; entries: Loaded["entries"] }; run?: number; title?: string; time?: string; halves?: Halves; clean?: boolean; flash?: Flash[] }
type Theme = "auto" | "light" | "dark";
type Side = "left" | "right";
type Halves = "both" | "central" | "other";
/** One half to write. `id`: the serial number of the half this was started on. */
interface Flash { file: string; central: boolean; id?: string }
/** What a half runs. `checked`: read back from the keyboard, not only written by this app. */
interface Version { sha: string; title: string; time: string; checked: boolean; id?: string }
interface Build { id: number; sha: string; title: string; time: string }
interface Saved { loaded: Loaded; edited: Files }
interface Info {
  /** Mac and Windows only. */
  system?: "Mac" | "Windows" | "Linux"; login?: boolean;
  /** The screen a widget's button asked for, told once. */
  open: string | null;
  /** Android only. */
  look?: Look; icon?: string;
  dark: boolean; theme: Theme; live: boolean; minutes: number;
  permission: boolean; bluetooth: boolean; devices: { address: string; name: string }[]; address: string | null; name: string;
  hasToken: boolean; slots: Slot[]; target: Target | null; job: Job | null; project: Saved | null;
  versions: Partial<Record<Side, Version>> | null;
  /** The connections as last read, and the user's own names for them by address. */
  hosts: { list?: Host[]; usbFirst?: boolean | null; names?: Record<string, string> } | null;
}
type Screen =
  | { at: "home" | "keys" | "combos" | "ball" | "devices" | "token" | "review" | "history" | "stored" | "sleep" | "file" | "widget" | "pairings" | "theme" | "live" | "hosts" | "health" | "switches" | "settings" | "icon" }
  /** `own`: the sliders for a color of one's own, kept here because black and white have no hue to read back. */
  | { at: "look"; own: Hsl | null }
  | { at: "layers"; pick: number | null; name: string }
  | { at: "hostname"; index: number }
  | { at: "update"; build: Build; halves: Halves; clean: boolean }
  | { at: "combo"; id: string | null; positions: number[]; binding: string | null; timing: ComboTiming }
  /** `target`: the key it was opened from, which gets the result. */
  | { at: "tap"; label: string | null; steps: (string | null)[]; term: number; pick: number; target: { layer: number; key: number } | null }
  | { at: "hold"; label: string; timing: HoldTiming; from: "keys" | "combos" }
  | { at: "macro"; label: string | null; name: string; steps: string[]; pick: number | null; timing: MacroTiming; text: string }
  | { at: "gesture"; pattern: string };

const waiting = new Map<number, (v: any) => void>();
let callId = 1;
(window as any).__aeroguApp = (id: number, result: unknown) => { waiting.get(id)?.(result); waiting.delete(id); };
const call = <T>(kind: string, argument: unknown = {}) => new Promise<T>((resolve) => { waiting.set(callId, resolve); AeroguApp.call(callId++, kind, JSON.stringify(argument)); });
const gh: Github = (method, path, body) => call<Reply>("github", { method, path, body: body === undefined ? null : JSON.stringify(body) });
const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

let info = JSON.parse(AeroguApp.info()) as Info;
(window as any).__aeroguTheme = (dark: boolean) => { document.documentElement.dataset.theme = dark ? "dark" : "light"; };
(window as any).__aeroguTheme(info.dark);
const s = {
  screen: { at: "home" } as Screen,
  layer: 0, key: 0, group: "文字", list: "コンボ" as "コンボ" | "マクロ" | "ダブルタップ" | "長押し",
  loading: "", error: "", notice: "", good: "", reading: false,
  live: "off" as "off" | "connecting" | "on" | "failed", liveNote: "",
  mismatches: null as Mismatch[] | null,
  repos: null as Repo[] | null, paths: null as { repo: Repo; paths: string[] } | null,
  runs: null as Build[] | null, versionRead: false, watching: false,
  hostsState: "" as "" | "reading" | "failed" | "missing" | "silent",
  /** Two commits, "old..new": the half without the keymap is the same in both. */
  unchanged: "",
  /** When GitHub last answered about builds, and was last asked. */
  checked: 0, tried: Date.now(),
  /** Titles: of the build under way, and of the newest one if it failed. */
  building: "", failed: "",
  /** There is a newer firmware than the files that are loaded. */
  behind: false,
  /** What the keyboard said about its firmware, until it is matched with a build. */
  running: null as { version: string; time: string } | null,
  pairings: null as Pairing[] | null,
  health: null as Health | null, healthState: "" as "" | "reading" | "failed" | "missing" | "silent",
  /** Asked once more before the log is cleared. */
  sure: false,
  /** `start`: the counts when the screen was opened. Presses since then are the test. */
  switches: null as { start: Switch[]; now: Switch[]; error: string } | null,
  files: null as { name: string; size: number; central: boolean }[] | null,
  progress: null as null | { step: number; title: string; detail: string; percent?: number; choices?: { label: string; run: () => void; main?: boolean }[]; done?: boolean },
};
let project: Project | null = null;
let loaded: Loaded | null = null;
let live: Live | null = null;
const usb = new Usb((kind, argument) => call(kind, argument));
/** What the app runs on, in words. */
const machine = info.system === "Mac" ? "Mac" : info.system ? "PC" : "スマホ", here = `この${machine}`;
document.documentElement.dataset.system = info.system ?? "Android";
/** Chosen over the cable, without Bluetooth: the address says so. */
const CABLE = "usb:";
const onCable = () => !!info.address?.startsWith(CABLE);
// A computer often has the keyboard on its cable. Then Studio's messages go that way, if the keyboard answers there.
if (info.system) preferCable(() => cableStudio(usb, info.name));
const allow = info.system ? "" : "「許可しますか」と出たら、OKを押してください。";

// --- drawing ----------------------------------------------------------------
type Child = Node | string | null | undefined | false | Child[];
function el(tag: string, props: Record<string, unknown> | null, ...children: Child[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === false) continue;
    if (k === "style") Object.assign(e.style, v);
    else if (k.startsWith("on")) (e as any)[k] = v;
    else if (k in e && !k.startsWith("aria")) (e as any)[k] = v;
    else e.setAttribute(k, String(v));
  }
  const add = (c: Child): void => { if (Array.isArray(c)) c.forEach(add); else if (c) e.append(c); };
  children.forEach(add);
  return e;
}
const div = (className: string, ...c: Child[]) => el("div", { className }, ...c);
const p = (text: string, className = "") => el("p", { className }, text);
const btn = (text: Child, onclick: () => void, className = "wide", extra: Record<string, unknown> = {}) => el("button", { type: "button", className, onclick, ...extra }, text);
const svg = (d: string) => { const t = document.createElement("template"); t.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`; return t.content.firstChild!; };
const go = (screen: Screen) => { s.screen = screen; s.notice = ""; s.good = ""; draw(true); void entered(); };
/** Screens that carry the app's name rather than a tool's. */
const brand = (eyebrow: string, title: string) => div("top brand", el("div", { className: `app-icon ${info.icon ?? ""}` }), div("", el("p", { className: "eyebrow" }, eyebrow), el("h1", null, title)));
const top = (eyebrow: string, title: string, action?: Child, lead?: string) => div("top", div("", el("p", { className: "eyebrow" }, eyebrow), el("h1", null, title), !!lead && p(lead, "lead")), action);
const label = (text: string) => div("section-label", text);
const chip = (text: string, tone = "") => el("span", { className: `chip ${tone}` }, text);
/** Which connection a screen needs. Told every time: the two are easily mixed up. */
const byCable = () => div("via usb", el("b", null, "USBケーブルが必要"), p("FWの書き込みは、Bluetoothではできません。", "note"));
const byBluetooth = () => (info.system
  ? div("via", el("b", null, onCable() ? "USBケーブルで読みます" : "Bluetoothでも、USBケーブルでも読めます"), p("読んでいる間は、ケーブルを抜き差ししないでください。", "note"))
  : div("via", el("b", null, "Bluetoothで読みます"), p("USBケーブルは不要です。さしてあると読めないことがあるので、先に抜いてください。読んでいる間は、抜き差ししないでください。", "note")));
const back = (to: Screen, title: string) => div("top sub-page", btn(svg('<path d="M15 5l-7 7 7 7"/>'), () => go(to), "back", { "aria-label": "戻る" }), el("h1", null, title));

const NAV: [Screen["at"], string, string][] = [
  ["home", "ホーム", '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>'],
  ["keys", "キー", '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>'],
  ["combos", "コンボ", '<rect x="3" y="5" width="7" height="7" rx="2"/><rect x="14" y="5" width="7" height="7" rx="2"/><path d="M6.500 16v1.500a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2V16"/>'],
  ["ball", "ボール", '<circle cx="12" cy="12" r="8"/><circle cx="9.500" cy="9.500" r="1.500"/>'],
  ["hosts", "ペアリング", '<path d="M7 7.500l10 9-5 4.500V3l5 4.500-10 9"/>'],
  ["settings", "設定", '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'],
];
const PARENT: Partial<Record<Screen["at"], Screen["at"]>> = { layers: "keys", switches: "health", tap: "combos", hold: "combos", combo: "combos", macro: "combos", gesture: "ball", hostname: "hosts", pairings: "hosts", health: "settings", look: "settings", icon: "settings", sleep: "settings", history: "settings", file: "settings", token: "settings", theme: "settings", live: "settings", widget: "settings" };
const hasBall = () => !!project && (project.get("cpi") !== undefined || project.gestures().length > 0);

let lastAt = "", awake = false;
function draw(top = false) {
  const app = document.getElementById("app")!;
  const at = s.screen.at;
  if (awake !== !!s.progress) AeroguApp.keepAwake(awake = !awake);
  const old = app.querySelector("main");
  const scroll = !top && lastAt === at ? old?.scrollTop ?? 0 : 0;
  const chips = [...app.querySelectorAll(".seg")].map((c) => c.scrollLeft);
  let content: Child[];
  try {
    content = s.progress ? progressView() : views[at]();
  } catch (e) {
    content = [p(e instanceof Error ? e.message : String(e), "notice bad"), btn("読み込み直す", () => void reload(true))];
  }
  let tab: Screen["at"] = at;
  while (PARENT[tab]) tab = PARENT[tab]!;
  if (!NAV.some(([n]) => n === tab)) tab = "home";
  app.replaceChildren(
    el("main", null, ...content),
    ...(s.progress ? [] : [el("nav", { "aria-label": "画面" }, NAV.filter(([n]) => n !== "ball" || !project || hasBall()).map(([n, label, icon]) =>
      btn([svg(icon), label], () => go({ at: n } as Screen), "", { "aria-current": n === tab && "page" })))]),
  );
  app.querySelector("main")!.scrollTop = scroll;
  if (lastAt === at) app.querySelectorAll(".seg").forEach((c, i) => { c.scrollLeft = chips[i] ?? 0; });
  // A row that is wider than the screen starts with what is chosen in view.
  else app.querySelectorAll<HTMLElement>(".seg").forEach((c) => {
    const on = c.querySelector<HTMLElement>("[aria-pressed=true]");
    if (on && c.scrollWidth > c.clientWidth && on.offsetLeft + on.offsetWidth > c.offsetLeft + c.clientWidth) c.scrollLeft = on.offsetLeft - c.offsetLeft - (c.clientWidth - on.offsetWidth) / 2;
  });
  lastAt = at;
  try { saveWidgetState(); } catch { /* the keymap cannot be read: the screen says so */ }
}

// --- shared pieces ------------------------------------------------------------
const layerNames = () => project!.layers().map((l) => l.name);
let ownText = "", ownNames = NOTHING;
/** Read once per version of the keymap: every key cap asks for it. */
const own = () => {
  const text = project?.files[info.target!.path] ?? "";
  if (text !== ownText) { ownText = text; ownNames = project ? ownOf(project) : NOTHING; }
  return ownNames;
};
const say = (binding: string) => describe(binding, layerNames(), own());

function board(keys: Key[], className: string, draw1: (i: number) => HTMLElement, gapPx: number) {
  const x0 = Math.min(...keys.map((k) => k.x)), y0 = Math.min(...keys.map((k) => k.y));
  const w = Math.max(...keys.map((k) => k.x + k.w)) - x0, h = Math.max(...keys.map((k) => k.y + k.h)) - y0;
  const b = div(`board ${className}`);
  b.style.aspectRatio = `${w} / ${h}`;
  keys.forEach((k, i) => {
    const e = draw1(i);
    Object.assign(e.style, {
      left: `${((k.x - x0) / w) * 100}%`, top: `${((k.y - y0) / h) * 100}%`,
      width: `calc(${(k.w / w) * 100}% - ${gapPx}px)`, height: `calc(${(k.h / h) * 100}% - ${gapPx}px)`,
    });
    if (k.r) { e.style.transformOrigin = `${((k.rx - k.x) / k.w) * 100}% ${((k.ry - k.y) / k.h) * 100}%`; e.style.transform = `rotate(${k.r}deg)`; }
    b.append(e);
  });
  return b;
}

/** The wide empty middle of a split keyboard drawn narrower, so keys get bigger. */
function compact(keys: Key[]): Key[] {
  const { left, right } = split(keys);
  if (!right.length) return keys;
  const gap = Math.min(...right.map((i) => keys[i].x)) - Math.max(...left.map((i) => keys[i].x + keys[i].w));
  const move = Math.max(0, gap - 0.35);
  return keys.map((k, i) => (right.includes(i) ? { ...k, x: k.x - move, rx: k.rx - move } : k));
}

function split(keys: Key[]): { left: number[]; right: number[] } {
  const middle = (Math.min(...keys.map((k) => k.x)) + Math.max(...keys.map((k) => k.x + k.w))) / 2;
  const left: number[] = [], right: number[] = [];
  keys.forEach((k, i) => (k.x + k.w / 2 < middle ? left : right).push(i));
  return { left, right };
}

const FALLBACK: Key[] = Array.from({ length: 34 }, (_, i) => {
  const [x, y] = i < 30 ? [(i % 10) + (i % 10 > 4 ? 3 : 0), Math.floor(i / 10)] : [[3, 4, 8, 9][i - 30], 3];
  return { x, y, w: 1, h: 1, r: 0, rx: 0, ry: 0 };
});
const allKeys = () => (project ? project.keys(project.layers()[0].bindings.length) : FALLBACK);

function place(position: number): string {
  const keys = allKeys(), side = split(keys), left = side.left.includes(position);
  const own = (left ? side.left : side.right).map((i) => keys[i]);
  const rows = [...new Set(own.map((k) => Math.round(k.y)))].sort((a, b) => a - b);
  const row = rows.indexOf(Math.round(keys[position].y));
  const name = row === rows.length - 1 && rows.length > 3 ? "親指" : `${row + 1}段目`;
  const n = own.filter((k) => Math.round(k.y) === rows[row]).sort((a, b) => a.x - b.x).indexOf(keys[position]) + 1;
  return `${left ? "左" : "右"}${name}の${n}番目`;
}
const keyLabel = (i: number) => cap(project!.layers()[0].bindings[i], layerNames(), own()).main || `${i}番`;

function capView(binding: string, state: string, i: number, onclick: () => void) {
  const { main: full, sub } = cap(binding, layerNames(), own());
  const main = full.length > 7 ? `${full.slice(0, 5)}…` : full; // the name of a macro
  const size = main.length > 5 ? 8 : main.length > 3 ? 10 : main.length > 1 ? 13 : 17;
  return btn([el("span", { style: { fontSize: `${size}px` } }, main), !!sub && el("small", null, sub)], onclick, `k ${main ? "" : "none"} ${state}`, { "aria-label": `${place(i)} ${say(binding)}` });
}

/** Chooses what a key, combo, gesture or macro step does. */
function picker(current: string | null, choose: (binding: string) => void, simple = false): Child[] {
  const all = groups(project!);
  const group = all.find((g) => g.name === s.group) ?? all[0];
  const key = current ? readKey(current) : null;
  const pressed = (on: boolean) => ({ "aria-pressed": on });
  return [
    div("seg", all.map((g) => btn(g.name, () => { s.group = g.name; draw(); }, "", pressed(g === group)))),
    div(`grid ${group.keys ? "" : "words"}`, group.items.map(({ binding, label }) => {
      const picked = readKey(binding);
      const on = picked && key ? picked.key === key.key : binding === current;
      return btn(label, () => choose(picked && key && !simple ? writeKey({ ...key, key: picked.key }) : binding), label.length > (/[^ -~]/.test(label) ? 3 : 4) && group.keys ? "small" : "", pressed(on));
    })),
    ...(key && group.keys ? [
      p("いっしょに押す", "note"),
      div("seg", MODS.map(([m, label]) => btn(label, () => choose(writeKey({ ...key, mods: key.mods.includes(m) ? key.mods.filter((x) => x !== m) : [...key.mods, m] })), "", pressed(key.mods.includes(m))))),
    ] : []),
    ...(key && group.keys && !simple ? [
      p("長押ししたとき", "note"),
      div("seg", holdChoices(layerNames()).map(({ label, hold }) => btn(label, () => choose(writeKey({ ...key, hold })), "", pressed(JSON.stringify(hold) === JSON.stringify(key.hold))))),
    ] : []),
  ];
}

/** Kept over redraws: only shows what the ball does, in the phone's own events. */
let ballBox: HTMLElement | null = null;
function tryBall(): HTMLElement {
  if (ballBox) return ballBox;
  let x = 0, y = 0, across = 0, down = 0;
  const shown = p("カーソル 横0 縦0　スクロール 横0 縦0", "note"), dot = div("dot"), area = div("ball-area", dot);
  const show = () => { shown.textContent = `カーソル 横${Math.round(x)} 縦${Math.round(y)}　スクロール 横${Math.round(across)} 縦${Math.round(down)}`; };
  area.addEventListener("pointermove", (e) => {
    x += e.movementX; y += e.movementY;
    const r = area.getBoundingClientRect();
    dot.style.left = `${e.clientX - r.left}px`; dot.style.top = `${e.clientY - r.top}px`;
    show();
  });
  area.addEventListener("wheel", (e) => { e.preventDefault(); across += e.deltaX; down += e.deltaY; area.style.backgroundPosition = `${-across}px ${-down}px`; show(); }, { passive: false });
  return (ballBox = div("", area, shown, btn("0に戻す", () => { x = y = across = down = 0; area.style.backgroundPosition = ""; show(); }, "ghost")));
}

const lists = () => div("seg", (["コンボ", "マクロ", "ダブルタップ", "長押し"] as const).map((t) => btn(t, () => { s.list = t; s.error = ""; draw(); }, "", { "aria-pressed": s.list === t })));

function msSlider(name: string, now: number, min: number, max: number, step: number, set: (n: number) => void) {
  const show = (n: number) => (n ? `${n / 1000}秒` : "なし");
  const shown = el("b", null, show(now));
  return el("label", { className: "slide" }, el("span", null, name, shown), el("input", {
    type: "range", min: Math.min(min, now), max: Math.max(max, now), step, value: now,
    oninput: (e: Event) => { const n = Number((e.target as HTMLInputElement).value); shown.textContent = show(n); set(n); },
  }));
}

function openTap(label: string | null, target: { layer: number; key: number } | null, first: string | null = null) {
  const t = label ? project!.tapDances().find((x) => x.label === label)! : { steps: [first, null], term: 200 };
  s.error = "";
  go({ at: "tap", label, steps: [...t.steps], term: t.term, pick: first ? 1 : 0, target });
}
function openHold(label: string, from: "keys" | "combos") {
  const { term, quick, idle, flavor } = project!.holdTaps().find((h) => h.label === label)!;
  s.error = "";
  go({ at: "hold", label, timing: { term, quick, idle, flavor }, from });
}
/** What else can be done with the key on the key screen. */
function more(binding: string): Child[] {
  const head = binding.split(" ")[0].slice(1);
  const target = { layer: s.layer, key: s.key };
  if (project!.tapDances().some((t) => t.label === head)) {
    const n = project!.uses(head);
    return [btn("ダブルタップを変える", () => openTap(head, null)), n > 1 && p(`このダブルタップは${n}か所で使っています。変えると、すべてに効きます。`, "note")];
  }
  return [
    !["trans", "none"].includes(head) && btn("2回押したときを足す", () => openTap(null, target, binding)),
    project!.holdTaps().some((h) => h.label === head) && btn("長押しの効き方", () => openHold(head, "keys")),
  ];
}

// --- editing ------------------------------------------------------------------
function edit(change: () => void): boolean {
  const before = { ...project!.files };
  try {
    change();
    s.error = "";
  } catch (e) {
    project!.files = before;
    s.error = e instanceof Error ? e.message : String(e);
    draw();
    return false;
  }
  persist();
  draw();
  return true;
}
function persist() {
  const edited = Object.fromEntries(project!.dirty.map((f) => [f, project!.files[f]]));
  info.project = { loaded: loaded!, edited };
  AeroguApp.save(info.address!, "project", JSON.stringify(info.project));
}
const changes = (): Change[] => (project ? project.changes(place, say, keyLabel) : []);

async function tryKey(layer: number, position: number) {
  if (!live?.open || project!.layersMoved) return;
  try {
    const ok = await live.tryKey(layer, position, project!.layers()[layer].bindings[position], project!.files[info.target!.path]);
    s.liveNote = ok ? "" : "これは、FWに反映したあとに使えます。";
  } catch (e) { s.liveNote = e instanceof LiveError ? e.message : ""; }
  if (s.screen.at === "keys") draw();
}

function unwatch() { AeroguApp.watch(false); s.watching = false; }
function stopLive() { unwatch(); quiet?.abort(); quiet = null; live?.close(); live = null; if (s.live !== "failed") s.live = "off"; }

async function startLive() {
  if (live?.open || s.live === "connecting" || !project || !info.address || !info.permission) return;
  s.live = "connecting"; s.liveNote = ""; draw();
  const mine = project;
  let next: Live | null = null;
  try {
    next = await Live.connect();
    live = next;
    const base = new Project(mine.base, info.target!.path);
    s.mismatches = await next.load(mine.base[info.target!.path]);
    const before = base.layers();
    // The keyboard still has the old layers: the numbers would not fit.
    if (!mine.layersMoved) for (const [i, l] of mine.layers().entries()) for (const [k, b] of l.bindings.entries()) if (b !== before[i].bindings[k]) await next.tryKey(i, k, b, mine.files[info.target!.path]);
    s.live = "on";
    await next.stream((position) => { if (s.screen.at === "keys" && position < mine.layers()[0].bindings.length) { s.key = position; if (!mine.layersMoved) s.layer = Math.min(next!.layer, mine.layers().length - 1); draw(); } }).catch(() => {});
  } catch (e) {
    // Leaving the screen closes the link on purpose; that is not a failure.
    if (live !== next && next) return;
    next?.close(); live = null;
    s.live = "failed";
    s.liveNote = e instanceof Error ? e.message : String(e);
  }
  if (s.screen.at === "keys" || s.screen.at === "home") draw();
}

async function entered() {
  s.sure = false;
  if (s.screen.at === "keys") { unwatch(); void startLive(); } else stopLive();
  if (s.screen.at === "home") { void readBattery(); if (s.behind && !s.loading) void catchUp(); }
  if (s.screen.at === "pairings") void loadPairings();
  if (s.screen.at === "hosts") void loadHosts();
  if (s.screen.at === "health" && !s.health) void loadHealth();
  if (s.screen.at === "switches") void watchSwitches();
  if (s.screen.at === "history" && info.target) {
    s.error = "";
    try { await loadBuilds(); } catch (e) { s.error = message(e); }
    draw();
  }
}

// --- loading --------------------------------------------------------------------
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function restore() {
  project = null; loaded = null;
  if (!info.project || !info.target) return;
  loaded = info.project.loaded;
  project = new Project(loaded.files, info.target.path, info.project.edited);
}

/** Fetches the files. Edits survive when GitHub still has the same versions. */
async function reload(dropEdits = false) {
  if (!info.hasToken || !info.address || s.loading) return;
  const mine = info; // replaced when the user switches keyboards meanwhile
  s.loading = "GitHubから読み込み中"; s.error = ""; draw();
  try {
    if (!info.target) {
      const { repos, match } = await listRepos(gh, info.name);
      if (info !== mine) return;
      if (!match) { s.repos = repos; s.loading = ""; if (!repos.length) s.error = "ZMKのリポジトリが見つかりません。アクセスキーで「All repositories」を選んだか確認してください。"; draw(); return; }
      if (!(await useRepo(match))) return;
    }
    const fresh = await loadProject(gh, info.target!);
    if (info !== mine) return;
    const edited = info.project?.edited ?? {};
    // GitHub already holds exactly these edits: its answer to the commit got lost.
    const there = Object.keys(edited).length > 0 && Object.keys(edited).every((f) => fresh.files[f] === edited[f]);
    const moved = !there && Object.keys(edited).some((f) => fresh.entries[f]?.sha !== info.project!.loaded.entries[f]?.sha);
    loaded = fresh;
    project = new Project(fresh.files, info.target!.path, dropEdits || moved || there ? {} : edited);
    project.layers(); // fails here, not in the middle of a screen
    if (there) s.notice = "変更はGitHubに入っています。FWができたら（数分）、「最新にする」でキーボードに書き込んでください。";
    if (moved && !dropEdits) s.notice = "GitHubのファイルがほかで変わっていたため、反映前の変更を取り消しました。";
    persist();
    await loadBuilds().catch(() => {});
    if (info !== mine) return;
  } catch (e) { if (info !== mine) return; s.error = message(e); }
  s.loading = ""; draw();
}

/** While the app is in front: every 5 minutes, and every minute while GitHub is building. */
const LOOK_MS = 5 * 60_000, LOOK_BUILDING_MS = 60_000;
let away = false, looking = false;
async function lookForFirmware() {
  if (away || looking || !info.hasToken || !info.target || !loaded || s.loading || s.progress || info.job) return;
  // Not quite the whole time: the timer runs once a minute.
  if (Date.now() - s.tried < (s.building ? LOOK_BUILDING_MS : LOOK_MS) - 5000) return;
  looking = true; s.tried = Date.now();
  const mine = info, before = latest()?.sha;
  try {
    await loadBuilds();
    if (info !== mine) return;
    if (before && latest()?.sha !== before) { s.behind = true; s.notice = "新しいFWができています。"; }
    // Only screens without anything half typed or half chosen are drawn anew.
    if (s.progress || !["home", "settings", "history"].includes(s.screen.at)) return;
    if (s.behind && s.screen.at === "home") await catchUp(); else draw();
  } catch { /* the next time */ } finally { looking = false; }
}
/** Somebody else's change made that firmware: the keymap here is older now. */
async function catchUp() {
  // Reading the files again could drop edits that are not in the firmware yet: that is for the user to ask.
  if (changes().length) return draw();
  s.behind = false; const told = s.notice; await reload(); s.notice ||= told; draw();
}

/** At once, because the user asked. */
async function checkNow() {
  if (s.loading) return;
  const last = s.checked;
  s.notice = s.good = ""; s.behind = false;
  await reload();
  s.tried = Date.now();
  if (s.error || s.notice || !info.target) { /* told already */ }
  else if (s.checked === last) s.error = "GitHubに聞けませんでした。電波を確かめて、もう一度押してください。";
  else if (!s.building && !s.failed) s.good = isLatest(centralSide()) && (!isSplit() || isLatest(other(centralSide()))) ? "確かめました。キーボードに入っているFWが最新です。" : `確かめました。GitHubで一番新しいFWは ${latest()?.sha.slice(0, 7) ?? "ありません"} です。`;
  draw();
}

async function useRepo(repo: Repo): Promise<boolean> {
  const mine = info;
  const maps = await listKeymaps(gh, repo, info.name);
  if (info !== mine) return false;
  if (!maps.match) { s.repos = null; s.paths = { repo, paths: maps.paths }; s.loading = ""; if (!maps.paths.length) { s.paths = null; s.error = `${repo.full_name} にキーマップがありません`; } draw(); return false; }
  setTarget({ repo: repo.full_name, branch: repo.default_branch, path: maps.match });
  return true;
}
function setTarget(t: Target | null) { info.target = t; s.repos = null; s.paths = null; AeroguApp.save(info.address!, "target", JSON.stringify(t)); }
function setJob(j: Job | null) { info.job = j; AeroguApp.save(info.address!, "job", JSON.stringify(j)); }

/** ZMK reports the half without the keymap as L; until a file was chosen the other one is the right. */
const centralSide = (): Side => sideOf(info.target?.file ?? "") ?? "right";
const other = (x: Side): Side => (x === "left" ? "right" : "left");
const sideWord = (x: Side) => (!isSplit() ? "キーボード" : x === "left" ? "左手" : "右手");
const isSplit = () => info.slots.length !== 1;
function setVersion(side: Side, v: Version) { info.versions = { ...info.versions, [side]: v }; AeroguApp.save(info.address!, "versions", JSON.stringify(info.versions)); }

/** Newest first. Failing is fine: everything else works without it. */
async function loadBuilds() {
  const mine = info;
  const { good, building, failed } = await recentRuns(gh, info.target!);
  if (info !== mine) return;
  s.checked = Date.now(); s.building = building?.display_title ?? ""; s.failed = failed?.display_title ?? "";
  s.runs = good.map((x) => ({ id: x.id, sha: x.head_sha, title: x.display_title, time: x.created_at }));
  settleVersion();
  const side = other(centralSide()), from = info.versions?.[side]?.sha, to = latest()?.sha;
  if (!isSplit() || !from || !to || same(from, to) || s.unchanged === `${from}..${to}`) return;
  const only = await concernsOnly(gh, info.target!.repo, from, to, centralSide()).catch(() => false);
  if (info === mine) s.unchanged = only ? `${from}..${to}` : "";
}

async function loadHosts() {
  if (!info.permission || s.progress || s.hostsState === "reading") return;
  const mine = info, on = () => info === mine && s.screen.at === "hosts";
  s.hostsState = "reading"; draw();
  let link: AbortController | null = null;
  try {
    const transport = await connectNative();
    link = transport.abortController;
    if (on()) {
      quiet = link;
      const found = await readConnections(transport);
      if (info === mine) { s.hostsState = found ? "" : "missing"; if (found) saveHosts(found); }
    }
  } catch (e) { if (info === mine) s.hostsState = e instanceof Silent ? "silent" : "failed"; }
  link?.abort();
  if (quiet === link) quiet = null;
  if (info === mine && s.hostsState === "reading") s.hostsState = "";
  if (on()) draw();
}

/** Moves the keyboard to another device, or to USB or Bluetooth first. The same as pressing its key. */
async function connection(what: (t: ByteTransport) => Promise<boolean | null>) {
  if (s.hostsState === "reading") return;
  const mine = info;
  s.hostsState = "reading"; s.error = ""; draw();
  let done: boolean | null = false;
  try {
    const transport = await connectNative();
    quiet = transport.abortController;
    done = await what(transport);
    transport.abortController.abort(); quiet = null;
  } catch { /* told below */ }
  if (info !== mine) return;
  s.hostsState = "";
  if (!done) s.error = "切り替えられませんでした。キーボードのキーで切り替えてください。";
  if (s.screen.at !== "hosts") return;
  draw();
  if (done) { await sleep(600); if (s.screen.at === "hosts") void loadHosts(); }
}

async function loadHealth() {
  if (!info.permission || s.healthState === "reading") return;
  const mine = info, on = () => info === mine && s.screen.at === "health";
  s.healthState = "reading" as typeof s.healthState; draw();
  let link: AbortController | null = null, state: "" | "failed" | "missing" | "silent" = "failed";
  try {
    const transport = await connectNative();
    link = transport.abortController;
    if (on()) {
      quiet = link;
      const found = await readHealth(transport);
      if (info === mine) { state = found ? "" : "missing"; s.health = found ?? s.health; }
    }
  } catch (e) { if (e instanceof Silent) state = "silent"; }
  link?.abort();
  if (quiet === link) quiet = null;
  if (info === mine) s.healthState = state;
  if (on()) draw();
}

async function clearLog() {
  const mine = info;
  try {
    const transport = await connectNative();
    quiet = transport.abortController;
    const done = await clearIncidents(transport);
    transport.abortController.abort(); quiet = null;
    if (info !== mine) return;
    if (done) s.health = null; else s.healthState = "failed";
  } catch { if (info === mine) s.healthState = "failed"; }
  if (s.screen.at === "health") { draw(); await sleep(600); if (s.screen.at === "health") void loadHealth(); }
}

/** Counts key presses for as long as the screen is open. */
async function watchSwitches() {
  if (!info.permission || !project) return;
  const mine = info, on = () => info === mine && s.screen.at === "switches";
  s.switches = null; draw();
  let link: AbortController | null = null, error = `キーボードから読めません。${machine}につないで、もう一度開いてください。`;
  try {
    const transport = await connectNative();
    link = transport.abortController;
    if (!on()) throw new Error();
    quiet = link;
    const read = await openSwitches(transport, project.layers()[0].bindings.length);
    if (!read) error = "このキーボードのFWは、キーの回数を数えていません。";
    for (let start: Switch[] | null = null; read && on();) {
      const now = await read();
      if (!now) break;
      start ??= now;
      const before = JSON.stringify(s.switches?.now);
      s.switches = { start, now, error: "" };
      if (on() && before !== JSON.stringify(now)) draw();
      await sleep(400);
    }
  } catch { /* told below */ }
  link?.abort();
  if (quiet === link) quiet = null;
  if (!on()) return;
  s.switches = { ...(s.switches ?? { start: [], now: [] }), error };
  draw();
}

const duration = (sec: number) => (sec < 60 ? `${Math.round(sec)}秒` : sec < 3600 ? `${Math.round(sec / 60)}分` : sec < 86400 ? `${Math.floor(sec / 3600)}時間${Math.round((sec % 3600) / 60)}分` : `${Math.floor(sec / 86400)}日${Math.round((sec % 86400) / 3600)}時間`);
const INCIDENTS = { freeze: "固まったので再起動した", fatal: "エラーで止まって再起動した", reset: "思わぬ再起動" };

/** For whoever helps with a problem. Holds no addresses and no names of paired devices. */
function report(): string {
  const h = s.health!, d = h.device;
  const half = (name: string, all: Incident[] | null) => [`■ ${name}の記録: ${all ? `${all.length}件` : "読めない"}`, ...(all ?? []).map((i) => `#${i.id} ${INCIDENTS[i.kind]} 起動から${sinceStart(i.uptimeS)} ${i.detail}`)];
  const chatter = s.switches?.now.flatMap((k, n) => (bounced(k) ? [`${place(n)}: ${k.presses}回中、5ms未満${k.soon[0]} 10ms未満${k.soon[1]} 20ms未満${k.soon[2]}`] : []));
  return [
    `${info.name} aerogu Studio`,
    ...(d ? [`FW ${d.version}（${d.built}）`, `ZMK ${d.zmk} / Zephyr ${d.zephyr} / ${d.board}`, `起動から ${duration(d.uptimeMs / 1000)}`, `前回の起動の理由 ${d.resets.join("、") || "不明"}`, ...(d.failed.length ? [`動いていない部品 ${d.failed.join("、")}`] : [])] : []),
    ...half("右手", h.incidents.right), ...half("左手", h.incidents.left),
    ...(chatter ? ["■ 二重入力の疑い", ...(chatter.length ? chatter : ["なし"])] : []),
  ].join("\n");
}

const saveHosts = (part: Partial<NonNullable<Info["hosts"]>>) => { info.hosts = { ...info.hosts, ...part }; AeroguApp.save(info.address!, "hosts", JSON.stringify(info.hosts)); };
/** Names belong to the device, not to the number it happens to have. */
const hostKey = (i: number) => info.hosts?.list?.[i].address || `#${i}`;
const hostNick = (i: number) => info.hosts?.names?.[hostKey(i)] ?? "";
function hostTitle(i: number): string {
  if (!i) return "USBケーブル";
  const list = info.hosts?.list, host = list?.[i];
  if (hostNick(i)) return hostNick(i);
  if (host?.name) return host.name;
  // This device is connected by itself, or it is the only one with its system among the connected.
  const on = list?.map((h, n) => ({ ...h, n })).filter((h) => h.n && h.connected) ?? [], alike = on.filter((h) => h.os === (info.system ?? "Android"));
  if ((on.length === 1 && !onCable() ? on[0] : alike.length === 1 ? alike[0] : null)?.n === i) return here;
  return host?.os ? `${host.os}の機器` : `${i}番の機器`;
}
function outcomeText(i: number, os: string): string {
  const o = outcome(project!.hosts(), i, os);
  return `${o.jis ? "JIS" : "US"}${o.swap ? "、CtrlとCommandを入れ替え" : ""}`;
}

/** The letter on the key in the first layer, whatever else it does when held. */
function keyLetter(position: number): string {
  const last = project!.layers()[0].bindings[position].split(" ").slice(1).at(-1);
  return last && !/^\d+$/.test(last) ? describe(`&kp ${last}`, layerNames()) : place(position);
}
/** How to get to a layer from the first one: "SPACEとBACKSPACE". */
function layerKeys(layer: number): string {
  const combo = project!.combos().find((c) => c.binding === `&mo ${layer}`);
  if (combo) return combo.positions.map(keyLetter).join("と");
  const at = project!.layers()[0].bindings.findIndex((b) => b === `&mo ${layer}` || b.startsWith(`&lt ${layer} `));
  return at < 0 ? "" : keyLetter(at);
}
/** The keys that choose a Bluetooth profile, from the keymap. */
function switchKey(profile: number): string {
  for (const [n, l] of (project?.layers() ?? []).entries()) {
    const at = l.bindings.lastIndexOf(`&bt BT_SEL ${profile}`);
    if (at < 0) continue;
    const hold = n ? layerKeys(n) : "";
    return n && !hold ? `${l.name}層の「${keyLetter(at)}」` : `${hold ? `${hold}を押したまま` : ""}「${keyLetter(at)}」`;
  }
  return "";
}
/** Connected, yet no answer: it answers only the device it types to. */
function silentText(): string {
  const key = switchKey(0);
  return `キーボードから返事がありません。入力先がほかの機器やUSBになっていると、こうなります。${here}に文字が打てないときは、入力先を${here}の番号に戻してください${key ? `（1番なら、キーボードで${key}）` : ""}。文字が打てるときは、${sideWord(centralSide())}の電源を入れ直してください。`;
}
/** The keys next to them that remove pairings. */
function clearKeys(): string {
  for (const l of project?.layers() ?? []) {
    const find = (b: string) => l.bindings.flatMap((x, i) => (x === b ? [`「${keyLetter(i)}」`] : []));
    const one = find("&bt BT_CLR"), all = find("&bt BT_CLR_ALL");
    if ((one.length || all.length) && l.bindings.some((b) => b.startsWith("&bt BT_SEL"))) return `同じ操作の${[one.length && `${one.join("")}は今の番号のペアリング`, all.length && `${all.join("")}は全部のペアリング`].filter(Boolean).join("、")}を消すので、押さないでください。`;
  }
  return "";
}

let quiet: AbortController | null = null;
/** Asks the connected half which firmware it runs, and compares with what was written last. */
async function readVersion() {
  if (s.versionRead || s.screen.at !== "home" || s.progress || !(onCable() || info.slots.some((x) => x.fresh))) return;
  const mine = info;
  try {
    const transport = await connectNative();
    if (info !== mine || s.screen.at !== "home" || s.progress) return transport.abortController.abort();
    quiet = transport.abortController;
    const b = await readBuild(transport);
    quiet.abort(); quiet = null;
    if (!b || info !== mine) return;
    s.versionRead = true;
    s.running = b;
    settleVersion();
    if (s.screen.at === "home" && !s.progress) draw();
  } catch { /* not connected right now: the last known version stays */ }
}

/** Matches what the keyboard said with GitHub's builds, whichever of the two arrives last. */
function settleVersion() {
  const b = s.running, side = centralSide();
  if (!b) return;
  const commit = commitOf(b.version), before = info.versions?.[side];
  // Without a commit only the list of builds can tell; until it is there the last known version stays.
  if (!commit && !s.runs) return;
  const known = commit ? s.runs?.find((x) => same(x.sha, commit)) : builtFrom(b.time, s.runs!);
  const sha = commit ?? known?.sha ?? "";
  if (s.runs) s.running = null;
  // Without a commit and without a matching build nothing can be said about the last write.
  if (sha && before && !before.checked && before.sha) {
    s.notice = same(before.sha, sha) ? "" : `${sideWord(side)}はまだ前の版（${b.version || sha.slice(0, 7)}）で動いています。もう一度書き込んでください。`;
    s.good = same(before.sha, sha) ? `${sideWord(side)}が新しい版で動いていることを、キーボードから読んで確かめました。` : "";
  }
  setVersion(side, { sha, title: known?.title ?? b.version, time: known?.time ?? b.time, checked: true, id: before?.id });
}

async function readBattery(tries = 0) {
  if (s.reading || !info.address || !info.permission) return;
  s.reading = true;
  const mine = info;
  const r = await call<{ slots: Slot[]; error: string | null }>("battery");
  if (info !== mine) return;
  s.reading = false; info.slots = r.slots;
  // The widget is reading right now: its values are here in a moment.
  if (r.error === "読み取り中です" && tries < 3) return void setTimeout(() => { if (info === mine && s.screen.at === "home" && !s.progress) void readBattery(tries + 1); }, 3000);
  if (s.screen.at === "home") { draw(); if (!s.progress) AeroguApp.watch(true); }
  void readVersion();
}
/** Told by the phone whenever the keyboard has something new, at least once a minute. */
(window as any).__aeroguBattery = (r: { slots: Slot[]; error: string | null }) => {
  info.slots = r.slots; s.watching = !r.error;
  if (s.screen.at === "home" && !s.progress) draw();
};

/** Changes to another keyboard. */
function choose(address: string, name: string) {
  AeroguApp.select(address, name);
  info = JSON.parse(AeroguApp.info()) as Info;
  Object.assign(s, { mismatches: null, repos: null, paths: null, layer: 0, key: 0, error: "", live: "off", loading: "", reading: false, progress: null, notice: "", runs: null, versionRead: false, running: null, files: null, health: null, healthState: "", switches: null, hostsState: "" });
  restore(); go({ at: "home" }); void reload();
}
async function useCable() {
  s.error = ""; draw();
  const link = await cableStudio(usb, null);
  link?.abortController.abort();
  if (link) choose(CABLE + link.label, link.label);
  else { s.error = "USBケーブルのキーボードが見つからないか、返事がありません。データ通信できるケーブルで、ボールのある側をつないでください。キーボードの入力先が別の機器のときは、USBに切り替えてください。"; draw(); }
}
/** Mac and Windows: another keyboard has connected or left. */
(window as any).__aeroguDevices = () => {
  const now = JSON.parse(AeroguApp.info()) as Info;
  Object.assign(info, { bluetooth: now.bluetooth, devices: now.devices });
  if (!s.progress && (s.screen.at === "devices" || !info.address)) draw();
};

// --- screens --------------------------------------------------------------------
function batteryView() {
  const sides = split(allKeys());
  const half = (ids: number[], slot: Slot | undefined, side: string, name: string, version: Side | null) => {
    const pct = slot ? slot.percent : null;
    return div(`half ${slot && !slot.fresh ? "old" : ""}`,
      div("half-head", el("span", { className: "label" }, side), slot?.unstable ? chip("ゆれています", "warn") : pct !== null && slot!.low ? chip("要充電", "danger") : slot && !slot.fresh ? chip("前回の値") : null),
      !!ids.length && picture(ids, pct ?? 0, !!slot?.low),
      div("half-foot", el("strong", null, name)),
      el("span", { className: "pct" }, pct === null ? "--" : `${slot!.unstable ? "約" : ""}${pct}%`),
      div(`bar ${slot?.low ? "low" : ""}`, el("div", { style: { width: `${pct ?? 0}%` } })),
      info.hasToken && version && versionView(version));
  };
  const named = (letter: string) => info.slots.find((x) => x.label === letter);
  if (info.slots.length === 1 && !named("L") && !named("R")) return div("halves one", half(allKeys().map((_, i) => i), info.slots[0], "BATTERY", "キーボード", centralSide()));
  // Two or more that the keyboard gives no names: which hand is which is unknown.
  if (info.slots.length && !named("L") && !named("R")) return div("halves", info.slots.map((x) => half([], x, `BATTERY ${x.label}`, `${x.label}つ目`, null)));
  return div("halves", half(sides.left, named("L"), "LEFT", "左手", "left"), half(sides.right, named("R"), "RIGHT", "右手", "right"));
}

const latest = (): Build | null => s.runs?.[0] ?? null;
const same = (a: string, b: string) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));
/** The other half's firmware is older, but nothing since then concerns that half. */
const unchanged = (side: Side) => { const v = info.versions?.[side], l = latest(); return side !== centralSide() && !!v?.sha && !!l && s.unchanged === `${v.sha}..${l.sha}`; };
const isLatest = (side: Side) => { const v = info.versions?.[side], l = latest(); return !!v && !!l && (same(v.sha, l.sha) || unchanged(side)); };
const day = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }); };
function versionView(side: Side) {
  const v = info.versions?.[side];
  return div("version",
    div("half-head", el("span", { className: "label" }, "FW"), v && latest() ? (unchanged(side) ? chip("変更なし", "ok") : isLatest(side) ? chip("最新", "ok") : v.sha ? chip("新しい版あり", "now") : null) : null),
    el("span", { className: "note" }, v ? [day(v.time) || v.title, v.sha && ` · ${v.sha.slice(0, 7)}`] : "まだ分かりません"));
}

/** One half in its case. Lit from the thumb row upwards, like a glass filling up. */
function picture(ids: number[], pct: number, low = false) {
  const keys = allKeys();
  const order = [...ids].sort((a, b) => Math.round(keys[b].y) - Math.round(keys[a].y) || keys[a].x - keys[b].x);
  const lit = new Set(order.slice(0, Math.max(pct ? 1 : 0, Math.round((pct / 100) * ids.length))));
  return div("case", board(ids.map((i) => keys[i]), "gauge", (n) => div(lit.has(ids[n]) ? (low ? "low" : "lit") : ""), 3));
}

/** The paired devices on the home screen, as last read. */
const row = (name: string, value: string, onclick: () => void) => btn([el("span", { className: "names" }, name), el("span", null, value)], onclick, "row");

const views: Record<Screen["at"], () => Child[]> = {
  home() {
    if (!info.permission) return [brand("ZMK Keyboard", "aerogu Studio"), div("card", p("キーボードとつなぐために、「付近のデバイス」の許可が必要です。"), btn("許可する", () => AeroguApp.askPermission(), "wide primary"))];
    if (!info.address) return views.devices();
    const time = Math.max(0, ...info.slots.map((x) => x.timeMs));
    const fresh = info.slots.some((x) => x.fresh);
    const clock = time ? new Date(time).toLocaleTimeString("ja-JP", { hour: "numeric", minute: "2-digit" }) : "";
    const n = changes().length;
    const status = onCable() ? chip("USB") : s.reading && !time ? chip("読み取り中") : fresh ? chip("接続中", "ok") : chip("未接続");
    return [
      brand("aerogu Studio", "キーボード"),
      s.notice && p(s.notice, "notice"),
      s.good && p(s.good, "notice good"),
      s.error && p(s.error, "notice bad"),
      div("card",
        div("card-head", el("h2", null, info.name, status), btn("切り替え", () => go({ at: "devices" }), "ghost")),
        label("BATTERY"), batteryView(), onCable() && p("残量は、Bluetoothでつないだときに出ます。", "note"),
        !!clock && p(fresh ? `${clock} に更新${s.watching ? "・自動で更新中" : ""}` : `${clock} に読んだ値です`, "note")),
      !!s.mismatches?.length && div("card", label("CHECK"), div("list", row("本体に残った設定", `${s.mismatches.length}か所`, () => go({ at: "stored" })))),
      !info.hasToken && div("card", label("SETUP"), p("キーや設定を変えるには、最初に1回だけGitHubとつなぎます。"), btn("GitHubとつなぐ", () => go({ at: "token" }), "wide primary")),
      s.repos && div("card", label("REPOSITORY"), el("h2", null, `${info.name} のリポジトリを選ぶ`), div("list", s.repos.map((r) => row(r.full_name, "", () => void (async () => { s.loading = "読み込み中"; draw(); try { if (await useRepo(r)) { s.loading = ""; await reload(); } } catch (e) { s.error = message(e); s.loading = ""; draw(); } })())))),
      s.paths && div("card", label("KEYMAP"), el("h2", null, "キーマップのファイルを選ぶ"), div("list", s.paths.paths.map((path) => row(path, "", () => { setTarget({ repo: s.paths!.repo.full_name, branch: s.paths!.repo.default_branch, path }); void reload(); })))),
      (!!info.job || !!project || !!s.loading) && div("card", label("UPDATE"),
        info.job ? [p("FWへの反映が途中で止まっています。"), btn("続きから進める", () => void resume(), "wide primary"), btn("やめる", () => { setJob(null); draw(); }, "wide")]
          : n > 0 ? [div("", p("まだFWに入れていない変更", "note"), el("p", { className: "count" }, String(n), el("small", null, "か所"))), btn("FWに反映する", () => go({ at: "review" }), "wide primary")]
          : updateView()),
    ];
  },
  settings() {
    const sleepMinutes = project?.get("sleep");
    const group = (name: string, ...rows: Child[]) => div("card", label(name), div("list", ...rows));
    return [
      top("Settings", "設定"),
      s.error && p(s.error, "notice bad"),
      changes().length > 0 && btn(`FWに反映する（${changes().length}か所）`, () => go({ at: "review" }), "wide primary"),
      group("KEYBOARD",
        sleepMinutes !== undefined && row("スリープ", sleepMinutes ? `${sleepMinutes}分` : "なし", () => go({ at: "sleep" })),
        row("診断", info.system ? "" : "Bluetooth", () => go({ at: "health" }))),
      group("FIRMWARE",
        info.target && row("前のFWに戻す", "USBケーブル", () => go({ at: "history" })),
        row("手元のFWファイルを書き込む", "USBケーブル", () => go({ at: "file" })),
        info.target && row("最新のFWを確認", info.target.repo.split("/")[1], () => { go({ at: "home" }); void checkNow(); }),
        info.hasToken ? row("アクセスキー", "登録済み", () => go({ at: "token" })) : row("GitHubとつなぐ", "", () => go({ at: "token" }))),
      group("APP",
        info.system && btn([`${info.system === "Mac" ? "ログイン" : "Windowsの起動"}と同時に始める`, div("switch")], () => { info.login = !info.login; AeroguApp.setLogin!(info.login); draw(); }, "row", { role: "switch", "aria-checked": !!info.login }),
        !info.system && row("ウィジェットの残量", widgetTime(info.live ? 0 : info.minutes), () => go({ at: "live" })),
        !info.system && row("ウィジェットを追加", "", () => go({ at: "widget" })),
        info.look && row("ウィジェットの背景", lookText(info.look), () => go({ at: "look", own: colorName(info.look!.color) === "好きな色" ? toHsl(info.look!.color) : null })),
        info.icon && row("アイコン", ICONS.find(([id]) => id === info.icon)![1], () => go({ at: "icon" })),
        row("画面の明るさ", THEMES.find(([t]) => t === info.theme)![1], () => go({ at: "theme" }))),
      info.system && p(`窓を閉じても、${info.system === "Mac" ? "画面上のメニューバー" : "画面右下のタスクトレイ"}に残量を出し続けます。`, "note"),
    ];
  },
  devices: () => [
    info.address ? back({ at: "home" }, "キーボードを選ぶ") : brand("ZMK Keyboard", "キーボードを選ぶ"),
    !info.bluetooth && p(info.system === "Mac" ? "Bluetoothをオンにしてください。オンなのに出るときは、システム設定の「プライバシーとセキュリティ」→「Bluetooth」で、aerogu Studioを許可してください。" : "Bluetoothをオンにしてください。", "notice"),
    !info.bluetooth && info.system === "Mac" && btn("許可の設定を開く", () => AeroguApp.askPermission(), "wide"),
    !!info.devices.length && div("card", label("PAIRED"), div("list", info.devices.map((d) => row(d.name, d.address === info.address ? "使用中" : "", () => choose(d.address, d.name))))),
    p(`${info.system ? "つながっている" : "ペアリング済みの"}機器が出ます。新しいキーボードは、先に${machine}のBluetooth設定でペアリングしてください。`, "note"),
    info.system && btn("Bluetooth設定を開く", () => AeroguApp.openBluetooth(), "wide"),
    info.system && div("card", label("CABLE"), p("Bluetoothで出ないときは、キーボードのボールのある側をUSBケーブルでつないで使えます。残量は出ません。", "note"), btn("USBケーブルのキーボードを使う", () => void useCable(), "wide"), s.error && p(s.error, "notice bad")),
    info.target && btn("リポジトリを選び直す", () => { setTarget(null); info.project = null; AeroguApp.save(info.address!, "project", "null"); restore(); go({ at: "home" }); void reload(); }),
  ],
  token() {
    const input = el("input", { type: "password", className: "field", placeholder: "github_pat_…", autocomplete: "off", spellcheck: false, "aria-label": "アクセスキー" }) as HTMLInputElement;
    return [
      back({ at: info.hasToken ? "settings" : "home" }, "GitHubとつなぐ"),
      div("card", label("STEPS"),
      el("ol", null, ["下のボタンでGitHubを開く（権限と「期限なし」は入力済み）", "Repository access で「All repositories」を選ぶ。あとから増えるキーボードにもそのまま使えます", "一番下の「Generate token」を押し、出てきた文字をコピーする", "ここに戻って貼り、「保存」を押す"].map((t) => el("li", null, t))),
      btn("GitHubでアクセスキーを作る", () => AeroguApp.openUrl("https://github.com/settings/personal-access-tokens/new?name=aerogu+Studio&description=Keymap+edits+and+firmware+builds&expires_in=none&contents=write&actions=read")),
      input,
      s.error && p(s.error, "notice bad"),
      btn("保存", () => {
        const token = input.value.trim();
        if (!/^(github_pat_|ghp_)\w{20,}$/.test(token)) { s.error = "github_pat_ で始まる文字を貼ってください"; draw(); return; }
        AeroguApp.setToken(token); info.hasToken = true; s.error = "";
        go({ at: "home" }); void reload();
      }, "wide primary"),
      p(`キーは${here}の中に暗号化して保存し、GitHub以外には送りません。`, "note")),
    ];
  },
  keys() {
    if (!project) return needProject("キー");
    const layers = project.layers();
    s.layer = Math.min(s.layer, layers.length - 1);
    const base = project.baseline().layers();
    const now = layers[s.layer].bindings, was = base[s.layer]?.bindings ?? now.map(() => "&trans");
    const binding = now[s.key];
    const n = changes().length;
    const state = { off: "", connecting: "キーボードにつないでいます", on: "選ぶとすぐ試し打ちできます。キーボードのキーを押しても選べます", failed: `試し打ちはできません：${s.liveNote}` }[s.live];
    const moved = project.layersMoved && s.live !== "failed" ? "層を変えたので、試し打ちはFWに反映したあとにできます。" : "";
    return [
      top("Keymap", "キー", n > 0 && btn(`反映する（${n}）`, () => go({ at: "review" }), "primary")),
      div("seg", layers.map((l, i) => btn(l.name, () => { s.layer = i; draw(); }, "", { "aria-pressed": i === s.layer }))),
      btn("層を足す・消す・並べ替える", () => { s.error = ""; go({ at: "layers", pick: null, name: "" }); }),
      div("case keys", board(compact(allKeys()), "", (i) => capView(now[i], `${now[i] !== was[i] ? "edited" : ""} ${i === s.key ? "on" : ""}`, i, () => { s.key = i; draw(); }), 3)),
      s.live === "failed"
        ? div("card-head", p(state, "notice"), btn("つなぎ直す", () => { s.live = "off"; void startLive(); }, "ghost"))
        : p(moved || s.liveNote || state, s.liveNote && !moved ? "notice" : "note"),
      div("card",
        div("card-head", el("h2", null, say(binding), chip(place(s.key))), binding !== was[s.key] && btn("元に戻す", () => { if (edit(() => project!.setKey(s.layer, s.key, was[s.key]))) void tryKey(s.layer, s.key); }, "ghost")),
        s.error && p(s.error, "notice bad"),
        picker(binding, (b) => { if (edit(() => project!.setKey(s.layer, s.key, b))) void tryKey(s.layer, s.key); }),
        ...more(binding)),
    ];
  },
  layers() {
    const v = s.screen as Extract<Screen, { at: "layers" }>, layers = project!.layers();
    const input = (placeholder: string) => el("input", { className: "field", value: v.name, placeholder, maxLength: 20, "aria-label": "層の名前", oninput: (e: Event) => { v.name = (e.target as HTMLInputElement).value; } });
    const show = (pick: number | null) => { s.error = ""; go({ at: "layers", pick, name: pick === null ? "" : layers[pick].name }); };
    if (v.pick !== null) {
      const i = v.pick, problem = project!.layerProblem(i);
      return [
        back({ at: "layers", pick: null, name: "" }, layers[i].name),
        s.error && p(s.error, "notice bad"),
        div("card", el("h2", null, "名前"), input("名前"), btn("名前を変える", () => { if (edit(() => project!.renameLayer(i, v.name))) show(null); }, "wide primary")),
        i > 0 && div("card", el("h2", null, "順番"), div("two",
          btn("上へ（優先を上げる）", () => { if (edit(() => project!.moveLayer(i, 1))) go({ at: "layers", pick: i + 1, name: layers[i].name }); }, "", { disabled: i === layers.length - 1 }),
          btn("下へ（優先を下げる）", () => { if (edit(() => project!.moveLayer(i, -1))) go({ at: "layers", pick: i - 1, name: layers[i].name }); }, "", { disabled: i === 1 })),
          p(`今は${layers.length}枚の下から${i + 1}番目です。同時にオンのときは、上の層が勝ちます。番号は、使っているキーやコンボごと自動で直します。`, "note")),
        div("card", el("h2", null, "この層を消す"), p(problem ?? "この層のキーの割り当ても消えます。後ろの層の番号は、使っているキーやコンボごと自動で詰めます。FWに反映するまでは、反映の画面の「変更を全部取り消す」で戻せます。", "note"),
          !problem && btn(`「${layers[i].name}」を消す`, () => { if (edit(() => project!.removeLayer(i))) { s.layer = 0; show(null); } }, "wide")),
      ];
    }
    return [
      back({ at: "keys" }, "層"),
      s.error && p(s.error, "notice bad"),
      div("card", div("list", layers.map((l, i) => row(`${i}　${l.name}`, i ? "" : "はじめの層", () => show(i))))),
      div("card", el("h2", null, "層を足す"), input("新しい層の名前"), btn("足す", () => {
        let at = 0;
        if (edit(() => { at = project!.addLayer(v.name); })) { s.layer = at; s.key = 0; go({ at: "keys" }); }
      }, "wide primary"), p("一番上に足します。はじめは全部のキーが「下の層と同じ」です。この層へ移るキーは、別の層のキーで「層」から選びます。", "note")),
    ];
  },
  combos() {
    if (!project) return needProject("コンボ");
    if (s.list === "ダブルタップ" || s.list === "長押し") {
      const taps = s.list === "ダブルタップ";
      return [
        top(taps ? "Tap dance" : "Hold", s.list, taps && btn("追加", () => openTap(null, null), "primary")),
        lists(),
        div("card", div("list", taps
          ? project.tapDances().map((t) => row(say(`&${t.label}`), `${t.term / 1000}秒`, () => openTap(t.label, null)))
          : project.holdTaps().map((h) => row(holdName(h.label), `${h.term / 1000}秒、${FLAVOR_NAMES[h.flavor] ?? h.flavor}`, () => openHold(h.label, "combos"))))),
        p(taps ? "作ったものは、キーの画面の「ダブルタップ」から選べます。キーの画面で「2回押したときを足す」を押すと、そのキーに直接付きます。FWに反映すると使えます。" : "どのくらい押すと長押しになるかを決めます。同じ種類のキーすべてに効きます。FWに反映すると変わります。", "note"),
      ];
    }
    const combos = s.list === "コンボ";
    return [
      top(combos ? "Combos" : "Macros", s.list, btn("追加", () => { s.error = ""; go(combos ? { at: "combo", id: null, positions: [], binding: null, timing: { timeout: 50, idle: 150, layers: [], slow: false } } : { at: "macro", label: null, name: "", steps: [], pick: null, timing: { wait: 15, tap: 30 }, text: "" }); }, "primary")),
      lists(),
      div("card", div("list", combos
        ? project.combos().map((c) => btn([div("caps names", c.positions.map((i) => el("span", null, keyLabel(i)))), el("span", null, say(c.binding))], () => { s.error = ""; go({ at: "combo", ...c, timing: project!.comboTiming(c.id) }); }, "row"))
        : project.macros().map((m) => btn([el("span", { className: "names" }, m.label), el("span", null, macroText(m))], () => { s.error = ""; go({ at: "macro", label: m.label, name: m.label, steps: [...m.steps], pick: null, timing: project!.macroTiming(m.label), text: "" }); }, "row")))),
      p(`${s.list}は、FWに反映すると使えます。`, "note"),
    ];
  },
  combo() {
    const c = s.screen as Extract<Screen, { at: "combo" }>;
    const names = project!.layers()[0].bindings;
    return [
      back({ at: "combos" }, c.id ? "コンボ" : "コンボを追加"),
      p("いっしょに押すキー", "note"),
      div("case keys", board(compact(allKeys()), "", (i) => capView(names[i], c.positions.includes(i) ? "on" : "", i, () => { c.positions = c.positions.includes(i) ? c.positions.filter((x) => x !== i) : [...c.positions, i].sort((a, b) => a - b); draw(); }), 3)),
      div("card", el("h2", null, c.binding ? say(c.binding) : "何をするか選ぶ"), picker(c.binding, (b) => { c.binding = b; draw(); }, true)),
      div("card", el("h2", null, "効き方"),
        msSlider("そろうまでの時間", c.timing.timeout, 20, 300, 10, (n) => { c.timing.timeout = n; }),
        msSlider("直前の入力から空ける時間", c.timing.idle, 0, 500, 10, (n) => { c.timing.idle = n; }),
        p("続けて打っていると誤って出るときは、空ける時間を長くします。0なら、いつでも出ます。", "note"),
        p("使う層", "note"),
        div("seg", btn("すべて", () => { c.timing.layers = []; draw(); }, "", { "aria-pressed": !c.timing.layers.length }), ...layerNames().map((n, i) => btn(n, () => { const l = c.timing.layers; c.timing.layers = l.includes(i) ? l.filter((x) => x !== i) : [...l, i].sort((x, y) => x - y); draw(); }, "", { "aria-pressed": c.timing.layers.includes(i) }))),
        div("list", btn([el("span", { className: "names" }, "全部のキーを離すまで押したままにする"), div("switch")], () => { c.timing.slow = !c.timing.slow; draw(); }, "row", { role: "switch", "aria-checked": c.timing.slow }))),
      s.error && p(s.error, "notice bad"),
      btn("決める", () => { if (edit(() => { project!.setCombo(c.id, c.positions, c.binding!); project!.setComboTiming(c.id ?? project!.combos().at(-1)!.id, c.timing); })) go({ at: "combos" }); }, "wide primary", { disabled: !c.binding || c.positions.length < 2 }),
      c.id && btn("このコンボを消す", () => { if (edit(() => project!.removeCombo(c.id!))) go({ at: "combos" }); }),
    ];
  },
  tap() {
    const t = s.screen as Extract<Screen, { at: "tap" }>;
    const to: Screen = { at: t.target ? "keys" : "combos" };
    return [
      back(to, t.label ? "ダブルタップ" : "ダブルタップを追加"),
      t.target && p(`${layerNames()[t.target.layer]}の、${place(t.target.key)}のキーに付けます。`, "note"),
      div("card", div("list", t.steps.map((b, i) => btn([el("span", { className: "names" }, `${i + 1}回押す`), el("span", null, b ? say(b) : "選ぶ")], () => { t.pick = i; draw(); }, "row", { "aria-pressed": t.pick === i, "aria-label": `${i + 1}回押す ${b ? say(b) : "未選択"}` }))),
        div("two", t.steps.length < 4 && btn(`${t.steps.length + 1}回押したときも足す`, () => { t.steps.push(null); t.pick = t.steps.length - 1; draw(); }, "ghost"), t.steps.length > 2 && btn(`${t.steps.length}回目を消す`, () => { t.steps.pop(); t.pick = Math.min(t.pick, t.steps.length - 1); draw(); }, "ghost"))),
      div("card", el("h2", null, `${t.pick + 1}回押したときにすること`), picker(t.steps[t.pick], (b) => { t.steps[t.pick] = b; draw(); })),
      div("card", msSlider("次に押すまで待つ時間", t.term, 100, 500, 10, (n) => { t.term = n; }), p("1回だけ押したときは、この時間だけ待ってから文字が出ます。すぐ別のキーを押せば、待たずに出ます。", "note")),
      s.error && p(s.error, "notice bad"),
      btn("決める", () => {
        let label = "";
        if (!edit(() => { label = project!.setTapDance(t.label, t.steps as string[], t.term); if (t.target) project!.setKey(t.target.layer, t.target.key, `&${label}`); })) return;
        if (t.target) void tryKey(t.target.layer, t.target.key);
        go(to);
      }, "wide primary", { disabled: t.steps.some((b) => !b) }),
      t.label && btn("このダブルタップを消す", () => { if (edit(() => project!.removeTapDance(t.label!))) go({ at: "combos" }); }),
    ];
  },
  hold() {
    const h = s.screen as Extract<Screen, { at: "hold" }>, t = h.timing;
    const about: Record<string, string> = {
      "hold-preferred": "時間が過ぎるか、ほかのキーを押すと長押しになります。",
      balanced: "時間が過ぎるか、ほかのキーを押して離すと長押しになります。",
      "tap-preferred": "時間が過ぎたときだけ長押しになります。",
      "tap-unless-interrupted": "時間内にほかのキーを押したときだけ長押しになります。",
    };
    return [
      back({ at: h.from }, holdName(h.label)),
      p("同じ種類のキーすべてに効きます。", "note"),
      div("card", el("h2", null, "判定のしかた"), div("list", FLAVORS.map((f) => btn([div("names", el("span", null, FLAVOR_NAMES[f]), el("div", { className: "note" }, about[f])), t.flavor === f ? chip("使用中", "ok") : el("span", null, "")], () => { t.flavor = f; draw(); }, "row", { "aria-pressed": t.flavor === f })))),
      div("card",
        msSlider("長押しになるまでの時間", t.term, 100, 500, 10, (n) => { t.term = n; }),
        msSlider("続けて押すとタップになる時間", t.quick, 0, 400, 10, (n) => { t.quick = n; }),
        p("タップしてすぐ押し続けると、長押しではなく文字の連打になります。", "note"),
        msSlider("直前の入力から空ける時間", t.idle, 0, 400, 10, (n) => { t.idle = n; }),
        p("速く打っている間は、必ずタップになります。0で使いません。", "note")),
      s.error && p(s.error, "notice bad"),
      btn("決める", () => { if (edit(() => project!.setHoldTap(h.label, t))) go({ at: h.from }); }, "wide primary"),
    ];
  },
  macro() {
    const m = s.screen as Extract<Screen, { at: "macro" }>;
    const input = el("input", { className: "field", value: m.name, placeholder: "名前（英数字。空なら自動）", autocapitalize: "off", "aria-label": "マクロの名前", oninput: (e: Event) => { m.name = (e.target as HTMLInputElement).value.trim(); } });
    const modes: [string, string][] = [["&macro_tap", "以下を1回ずつ押す"], ["&macro_press", "以下を押したままにする"], ["&macro_release", "以下を離す"], ["&macro_wait_time 200", "間を0.2秒あける"]];
    const stepName = (b: string) => modes.find(([x]) => x === b)?.[1] ?? (/^&macro_(wait|tap)_time (\d+)$/.exec(b) ? `${b.includes("wait") ? "間" : "押す長さ"}を${Number(b.split(" ")[1]) / 1000}秒にする` : say(b));
    return [
      back({ at: "combos" }, m.label ?? "マクロを追加"),
      !m.label && input,
      !!m.steps.length && div("card", label("STEPS"), div("list", m.steps.map((b, i) => el("div", { className: "row" },
        btn(b.startsWith("&macro_") ? el("span", { className: "note" }, stepName(b)) : div("caps", el("span", null, stepName(b))), () => { m.pick = m.pick === i ? null : i; draw(); }, "names", { style: { textAlign: "left", minHeight: "44px" }, "aria-pressed": m.pick === i }),
        div("", btn("消す", () => { m.steps.splice(i, 1); m.pick = null; draw(); }, "ghost")))))),
      !m.steps.length && p("下から選ぶと、上から順に実行します。", "note"),
      div("card", el("h2", null, m.pick === null ? "手順を足す" : `${m.pick + 1}番目を変える`),
        div("seg", modes.map(([b, t]) => btn(t, () => put(b), ""))),
        picker(m.pick === null ? null : m.steps[m.pick], put, true)),
      s.error && p(s.error, "notice bad"),
      div("card", el("h2", null, "文字をまとめて足す"),
        el("input", { className: "field", value: m.text, placeholder: "英数字と記号", autocapitalize: "off", autocomplete: "off", spellcheck: false, "aria-label": "足す文字", oninput: (e: Event) => { m.text = (e.target as HTMLInputElement).value; } }),
        btn("手順の最後に足す", () => {
          try { m.steps.push(...typing(m.text)); m.text = ""; m.pick = null; s.error = ""; } catch (e) { s.error = message(e); }
          draw();
        }), p("USとして打つ文字です。パスワードは入れないでください。GitHubのファイルに、そのまま残ります。", "note")),
      div("card", el("h2", null, "速さ"),
        msSlider("1回押す長さ", m.timing.tap, 0, 200, 5, (n) => { m.timing.tap = n; }),
        msSlider("手順の間", m.timing.wait, 0, 500, 5, (n) => { m.timing.wait = n; }), p("文字が抜けるときは、長くします。", "note")),
      s.error && p(s.error, "notice bad"),
      btn("決める", () => { if (edit(() => project!.setMacroTiming(project!.setMacro(m.label, m.steps, m.name), m.timing))) go({ at: "combos" }); }, "wide primary", { disabled: !m.steps.length }),
      m.label && btn("このマクロを消す", () => { if (edit(() => project!.removeMacro(m.label!))) go({ at: "combos" }); }),
    ];
    function put(b: string) { if (m.pick === null) m.steps.push(b); else m.steps[m.pick] = b; draw(); }
  },
  ball() {
    if (!project) return needProject("トラックボール");
    const slider = (key: Setting, name: string, min: number, max: number, step: number, show: (n: number) => string) => {
      const now = project!.get(key);
      if (now === undefined) return null;
      const shown = el("b", null, show(now));
      return el("label", { className: "slide" }, el("span", null, name, shown), el("input", {
        type: "range", min: Math.min(min, now), max: Math.max(max, now), step, value: now,
        oninput: (e: Event) => { shown.textContent = show(Number((e.target as HTMLInputElement).value)); },
        onchange: (e: Event) => edit(() => project!.set(key, Number((e.target as HTMLInputElement).value))),
      }));
    };
    const toggle = (key: Setting, name: string) => {
      const now = project!.get(key);
      return now === undefined ? null : btn([name, div("switch")], () => edit(() => project!.set(key, now ? 0 : 1)), "row", { role: "switch", "aria-checked": !!now });
    };
    const gestures = project.gestures();
    const names: Record<string, string> = { GESTURE_UP: "上へ転がす", GESTURE_DOWN: "下へ転がす", GESTURE_LEFT: "左へ転がす", GESTURE_RIGHT: "右へ転がす" };
    return [
      top("Trackball", "トラックボール"),
      s.error && p(s.error, "notice bad"),
      div("card", label("SPEED"), slider("cpi", "カーソルの速さ", 600, 3200, 50, String),
      slider("scroll", "スクロールの速さ", 1, 12, 1, String),
      slider("mouseLayerTime", "マウス層を保つ時間", 300, 3000, 100, (n) => `${n / 1000}秒`)),
      div("card", label("BEHAVIOR"), div("list", toggle("mouseLayer", "動かすとマウス層にする"), toggle("inertia", "スクロールの慣性"))),
      project.get("cursorX") !== undefined && div("card", label("DIRECTION"), div("list", ...(["cursorX", "cursorY", "swapXY", "scrollX", "scrollY"] as const).map((k) => toggle(k, TURN_NAMES[k]))),
        p("今と逆に動かしたいところだけ切り替えます。", "note"),
        slider("rotation", "ボールの向きの補正", -45, 45, 1, (n) => `${n}度`),
        project.get("snap") !== undefined && div("rule", el("span", null, "まっすぐ動かす"), div("seg", SNAPS.map((name, n) => btn(name, () => edit(() => project!.set("snap", n)), "", { "aria-pressed": n === project!.get("snap") })))),
        !!project.get("snap") && slider("snapPush", "外れるのに要る動き", 10, 500, 10, String),
        !!project.get("snap") && slider("snapTime", "それを数える時間", 100, 3000, 100, (n) => `${n / 1000}秒`)),
      project.get("friction") !== undefined && div("card", label("INERTIA"),
        slider("glide", "慣性の伸び", 970, 998, 1, String), slider("friction", "慣性の止まりやすさ", 0, 100, 1, String),
        p("伸びを大きく、止まりやすさを小さくすると、長くすべります。", "note")),
      project.get("deadzone") !== undefined && div("card", label("FINE TUNING"),
        slider("deadzone", "動き始めの遊び", 0, 50, 1, String), p("触れただけでカーソルが動くときは大きく、動き出しが重いときは小さくします。", "note"),
        slider("typingGuard", "打った直後にマウス層にしない時間", 0, 1000, 50, (n) => `${n / 1000}秒`),
        slider("stroke", "ジェスチャーに要る長さ", 50, 1000, 10, String)),
      gestures.length > 0 && div("card", label("GESTURES"), div("list", gestures.map((g) => row(names[g.pattern] ?? g.pattern, say(g.binding), () => go({ at: "gesture", pattern: g.pattern }))))),
      div("card", label("TEST"), el("h2", null, "動きを試す"), tryBall(), p("この枠の中でボールを動かしてください。今キーボードに入っている設定の動きです。", "note")),
      p("ボールの設定は、FWに反映すると効きます。", "note"),
    ];
  },
  gesture() {
    const { pattern } = s.screen as Extract<Screen, { at: "gesture" }>;
    const now = project!.gestures().find((g) => g.pattern === pattern)!.binding;
    return [back({ at: "ball" }, "ジェスチャー"), div("card", el("h2", null, say(now)), picker(now, (b) => edit(() => project!.setGesture(pattern, b)), true)), s.error && p(s.error, "notice bad")];
  },
  health() {
    const h = s.health, d = h?.device;
    const line = (name: string, value: string) => el("div", { className: "row" }, el("span", null, name), el("span", { className: "value" }, value));
    const half = (name: string, all: Incident[] | null) => [el("h2", null, name), all === null ? p(name === "左手" ? "左手からは読めません。左手のFWに記録の機能が入っていないか、右手とつながっていません。" : "このFWには、記録の機能が入っていません。", "note")
      : !all.length ? p("異常の記録はありません。", "note")
      : div("list", all.slice(0, 20).map((i) => el("div", { className: "row" }, div("names", el("span", null, INCIDENTS[i.kind]), el("div", { className: "note" }, `起動から${sinceStart(i.uptimeS)}`), el("div", { className: "note" }, i.detail)), el("span", null))))];
    const state = { "": "今の状態です。", reading: "キーボードから読んでいます", failed: `今は読めません。キーボードを${machine}につないでください。`, missing: "このキーボードのFWには、診断の機能が入っていません。", silent: silentText() }[s.healthState];
    return [
      back({ at: "settings" }, "診断"),
      byBluetooth(),
      div("card-head", p(state, "note"), s.healthState !== "reading" && btn("読み直す", () => void loadHealth(), "ghost")),
      s.notice && p(s.notice, "notice good"),
      project && div("card", div("list", row("キーの反応を確かめる", "", () => go({ at: "switches" })))),
      h && div("card", label("CRASH LOG"), ...half("右手", h.incidents.right), ...(isSplit() ? half("左手", h.incidents.left) : []), h.stopped && p("記録がいっぱいで、新しい異常は記録されません。", "notice")),
      d && div("card", label("DEVICE"), div("list",
        line("FWの版", d.version || "不明"), line("FWを作った日時", Date.parse(d.built) ? new Date(d.built).toLocaleString("ja-JP", { dateStyle: "short", timeStyle: "short" }) : d.built),
        line("起動してから", duration(d.uptimeMs / 1000)), line("前回の起動の理由", d.resets.join("、") || "不明"),
        line("ZMK", d.zmk), line("Zephyr", d.zephyr), line("ボード", d.board), line("本体の番号", d.id), line("メモリ", d.flashKb ? `フラッシュ${d.flashKb}KB、RAM${d.ramKb}KB` : "不明")),
        d.failed.length > 0 && p(`動いていない部品があります: ${d.failed.join("、")}`, "notice bad")),
      !!h?.stacks.length && div("card", label("MEMORY"), p("部品ごとの作業用メモリ。90%を超えるものは、止まる原因になります。", "note"), div("list", h.stacks.slice(0, 8).map((k) => line(k.name, `${Math.round((k.used / k.size) * 100)}%（${k.used} / ${k.size}）`)))),
      !!h?.incidents.right?.length && btn(s.sure ? "本当に消す（右手の記録）" : "右手の異常の記録を消す", () => { if (!s.sure) { s.sure = true; draw(); return; } s.sure = false; void clearLog(); }, "wide"),
      h && btn("報告用の文章をコピー", () => { AeroguApp.copy(report()); s.notice = "コピーしました。"; draw(); s.notice = ""; }, "wide"),
      p("設定は変えません。記録は、「消す」を押したときだけ消えます。", "note"),
    ];
  },
  switches() {
    const w = s.switches, keys = allKeys(), names = project!.layers()[0].bindings;
    const since = (i: number) => (w?.now[i]?.presses ?? 0) - (w?.start[i]?.presses ?? 0);
    const count = keys.filter((_, i) => since(i) > 0).length;
    const bad = keys.map((_, i) => i).filter((i) => w?.now[i] && bounced(w.now[i]) > 0);
    const never = keys.map((_, i) => i).filter((i) => w?.now[i]?.presses === 0);
    return [
      back({ at: "health" }, "キーの反応"),
      byBluetooth(),
      p("キーを1つずつ押してください。反応したキーは色が変わります。", "note"),
      w?.error ? div("card-head", p(w.error, "notice bad"), btn("つなぎ直す", () => void watchSwitches(), "ghost")) : !w && p("キーボードにつないでいます", "note"),
      !!w?.now.length && div("case keys", board(compact(keys), "", (i) => capView(names[i], bad.includes(i) ? "edited" : since(i) > 0 ? "on" : "", i, () => {}), 3)),
      !!w?.now.length && div("card", el("h2", null, count === keys.length ? "全部のキーが反応しました" : `${count} / ${keys.length} のキーが反応`),
        bad.length > 0 && p("二重入力の疑い（20ミリ秒以内にもう一度押された回数）", "note"),
        bad.length > 0 && div("list", bad.map((i) => el("div", { className: "row" }, el("span", null, `${place(i)}（${keyLabel(i)}）`), el("span", null, `${w!.now[i].presses}回中 ${bounced(w!.now[i])}回`)))),
        !bad.length && p("二重入力の疑いがあるキーはありません。", "note"),
        never.length > 0 && p(`電源を入れてから一度も押されていないキー: ${never.map(keyLabel).join("、")}`, "note")),
      p("二重入力の回数は、キーボードの電源を入れてからの合計です。同じキーに何度も出るなら、スイッチの接触不良かもしれません。左手のキーは、無線で届くまでの時間のずれで、多めに出ることがあります。", "note"),
    ];
  },
  sleep() {
    const now = project!.get("sleep")!;
    return [
      back({ at: "settings" }, "スリープ"),
      p("使わない時間が続くと、左右とも電源をほぼ切って電池を節約します。キーを押すと戻りますが、つながるまで数秒かかります。"),
      div("grid words", [0, 5, 15, 30, 60, 120, 240].map((n) => btn(n ? `${n}分` : "なし", () => edit(() => project!.set("sleep", n)), "", { "aria-pressed": n === now }))),
      p("休止までの時間", "field-name"),
      div("grid words", [30, 60, 120, 300, 600].map((n) => btn(n < 60 ? `${n}秒` : `${n / 60}分`, () => edit(() => project!.set("idle", n)), "", { "aria-pressed": n === project!.get("idle") }))),
      p("使わない時間がこれだけ続くと、少し電池を節約する状態になります。押せばすぐ動きます。", "note"),
      p("変えると、左右両方にFWを書き込みます。", "note"),
    ];
  },
  stored() {
    const names = new Project(project!.base, info.target!.path).layers().map((l) => l.name);
    return [
      back({ at: "home" }, "本体に残った設定"),
      p("以前にキーボード本体へ保存した割り当て、またはGitHubより古いFWの割り当てです。本体に保存したものは、新しいFWを書き込んでもそちらが優先されます。"),
      div("card", div("list", (s.mismatches ?? []).map((m) => el("div", { className: "row" }, el("span", { className: "names" }, `${names[m.layer]}、${place(m.position)}`), el("span", null, `GitHubでは${say(m.source.replace(/\s+/g, " "))}`))))),
      p("消すと、本体に保存したキーの割り当てがすべてなくなり、FWのとおりに動きます。ペアリングは消えません。", "notice"),
      btn("本体に保存した割り当てを消す", () => void clearStored(), "wide danger"),
      s.error && p(s.error, "notice bad"),
    ];
  },
  review() {
    const list = changes();
    if (!list.length) return [back({ at: "home" }, "FWに反映"), p("変更はありません。")];
    return [
      back({ at: "home" }, "FWに反映"),
      byCable(),
      div("card", label("CHANGES"), div("", list.map((c) => div("change", p(c.where, "note"), el("div", null, el("s", null, c.before), "→", el("b", null, c.after)))))),
      s.error && p(s.error, "notice bad"),
      div("stack",
        p(project!.needsBothHalves ? `左右両方に書き込みます。先に${sideWord(centralSide())}の電源を入れて、ケーブルをさしておくと早く進みます。` : `書き込みまで自動で進みます。先に${sideWord(centralSide())}の電源を入れて、ケーブルをさしておいてください。`, "note"),
        btn(`${list.length}か所を反映する`, () => void publish(), "wide primary"),
        btn("変更を全部取り消す", () => { project = new Project(loaded!.files, info.target!.path); persist(); go({ at: "home" }); })),
    ];
  },
  history: () => [
    back({ at: "settings" }, "前のFWに戻す"),
    byCable(),
    p("キーボードに書き込むFWだけを選びます。GitHubの内容は変わりません。", "note"),
    s.error && p(s.error, "notice bad"),
    !s.runs && !s.error && p("読み込み中", "note"),
    !!s.runs?.length && div("card", label("BUILDS"), div("list", s.runs.map((b) => row(b.title, day(b.time), () => go({ at: "update", build: b, halves: "both", clean: false }))))),
  ],
  update() {
    const u = s.screen as Extract<Screen, { at: "update" }>;
    const c = centralSide(), names: [Halves, string][] = [["both", "両手"], ["central", sideWord(c)], ["other", sideWord(other(c))]];
    const newest = u.build.id === latest()?.id;
    return [
      back({ at: newest ? "home" : "history" }, newest ? "最新にする" : "このFWを書き込む"),
      byCable(),
      div("card", label("FIRMWARE"),
        div("", p(newest ? "最新の版" : "選んだ版", "note"), el("p", { className: "count" }, u.build.sha.slice(0, 7)), p(`${day(u.build.time)}　${u.build.title}`, "note"))),
      isSplit() && div("card", label("HALVES"), div("seg", names.map(([h, name]) => btn(name, () => { u.halves = h; draw(); }, "", { "aria-pressed": u.halves === h }))),
        p(u.halves === "both" ? `${sideWord(c)} → ${sideWord(other(c))}の順に書き込みます。${sideWord(other(c))}は、書き込みモードにする操作が必要です。`
          : u.halves === "central" ? `${sideWord(c)}の電源を入れて、ケーブルをさしておいてください。あとは自動です。` : `${sideWord(other(c))}を書き込みモードにする操作が必要です。`, "note")),
      u.halves !== "other" && div("card", label("OPTIONS"), div("list", btn(["本体に残ったキーの割り当ても消す", div("switch")], () => { u.clean = !u.clean; draw(); }, "row", { role: "switch", "aria-checked": u.clean })),
        p("キーがおかしくなって戻らないときに使います。ペアリングは消えません。", "note")),
      btn("更新する", () => { setJob({ commit: u.build.sha, run: u.build.id, title: u.build.title, time: u.build.time, halves: isSplit() ? u.halves : "central", clean: u.clean && u.halves !== "other" }); firstStep = 1; void run(download); }, "wide primary"),
    ];
  },
  pairings: () => [
    back({ at: "hosts" }, "ペアリングをすべて消す"),
    p("キーボードが覚えている相手（スマホ、PCなど）をすべて消します。キーの割り当てや設定、左右のつながりは消えません。", "note"),
    s.error && p(s.error, "notice bad"),
    !s.pairings && !s.error && p("キーボードから読んでいます", "note"),
    s.pairings && div("card", label("PAIRED DEVICES"), s.pairings.length
      ? div("list", s.pairings.map((x) => el("div", { className: "row" }, el("span", { className: "label" }, `BT ${x.index}`), el("span", { className: "names" }, x.name || x.address.replace(/ .*/, "")), el("span", null, x.active ? (info.system ? "入力先" : here) : x.connected ? "接続中" : ""))))
      : p("ペアリングは残っていません。", "note")),
    !!s.pairings?.length && p(`消すと、${here}ともつながらなくなります。使う機器すべてで、登録の解除とペアリングのやり直しが必要です。`, "notice"),
    !!s.pairings?.length && btn("すべて消す", confirmUnpair, "wide danger"),
    !!s.error && btn("もう一度読む", () => go({ at: "pairings" })),
  ],
  hosts() {
    if (!info.permission || !info.address) return [top("Pairing", "ペアリングと配列"), p("先に、ホームでキーボードを選んでください。"), btn("ホームへ", () => go({ at: "home" }), "wide primary")];
    const h = project?.hosts(), problem = project?.hostsProblem(), auto = !!project?.detectsOs;
    const change = (f: (h: Hosts) => void) => edit(() => { const next = project!.hosts(); f(next); project!.setHosts(next); });
    const can = !!h && !problem;
    const list = info.hosts?.list ?? null;
    const swaps: [Command, string][] = [[0, "そのまま"], ...(auto || h?.command.includes(2) ? [[2, "Macだけ"] as [Command, string]] : []), [1, "入れ替え"]];
    const layouts: [Layout, string][] = [...(auto || h?.jis.includes(2) ? [[2, "OSに合わせる"] as [Layout, string]] : []), [0, "US"], [1, "JIS"]];
    const card = (i: number) => {
      const host = list?.[i], key = i ? switchKey(i - 1) : "";
      return div(`card ${host?.active && !s.hostsState ? "now" : ""}`,
        div("card-head", el("h2", null, hostTitle(i)), i > 0 && btn("名前", () => go({ at: "hostname", index: i }), "ghost")),
        div("chips", host && s.hostsState !== "failed" && (host.active && host.connected ? chip("入力中", "ok") : host.connected ? chip("接続中", "ok") : chip(i ? "未接続" : "つないでいません")), host?.os && chip(host.os)),
        i > 0 && p(`${i}番${key ? `　切り替え: ${key}` : ""}`, "note"),
        list && !host?.active && (i ? host?.paired : host?.connected && info.hosts?.usbFirst === false) && !s.hostsState && btn(i ? "この相手に切り替える" : "USBに切り替える", () => void connection((t) => (i ? selectHost(t, i - 1) : preferUsb(t, true))), "wide"),
        can && p("配列", "field-name"), can && div("seg", layouts.map(([n, name]) => btn(name, () => change((x) => { x.jis[i] = n; }), "", { "aria-pressed": n === h.jis[i] }))),
        can && p("CtrlとCommand", "field-name"), can && div("seg", swaps.map(([n, name]) => btn(name, () => change((x) => { x.command[i] = n; }), "", { "aria-pressed": n === h.command[i] }))),
        can && layerNames().length > 1 && p("はじめの層", "field-name"),
        can && layerNames().length > 1 && div("seg", [...(auto || h.first[i] === BY_OS ? [[BY_OS, "OSに合わせる"] as const] : []), ...layerNames().map((name, n) => [n, name] as const)].map(([n, name]) => btn(name, () => change((x) => { x.first[i] = n; }), "", { "aria-pressed": n === h.first[i] }))),
        can && (h.jis[i] === 2 || h.command[i] === 2) && p(host?.os ? `今の相手（${host.os}）では、${outcomeText(i, host.os)}` : "相手のOSがまだ分からない間は、USで、CtrlとCommandはそのままです。", "note"));
    };
    const shown = [1, 2, 3, 4, 5].filter((i) => !list || list[i].paired), free = list ? [1, 2, 3, 4, 5].filter((i) => !list[i].paired) : [];
    const n = changes().length, danger = clearKeys();
    return [
      top("Pairing", "ペアリングと配列"),
      s.error && p(s.error, "notice bad"),
      n > 0 && btn(`FWに反映する（${n}か所）`, () => go({ at: "review" }), "wide primary"),
      div("card-head", p(s.hostsState === "reading" ? "キーボードから読んでいます" : s.hostsState === "failed" ? `今は読めません。${list ? "前回の状況です。" : ""}キーボードを${machine}につないでください。` : s.hostsState === "silent" ? silentText() : s.hostsState === "missing" ? "このキーボードのFWは、ペアリングの状況を答えられません。" : "今の状況です。", "note"), s.hostsState !== "reading" && btn("読み直す", () => void loadHosts(), "ghost")),
      problem && p(`このキーボードでは、配列とCommandの設定は使えません。${problem}`, "notice"),
      !project && p("配列を変えるには、先にホームでGitHubとつないでください。", "notice"),
      ...shown.map(card),
      card(0),
      typeof info.hosts?.usbFirst === "boolean" && div("card", el("h2", null, "両方つながっているとき"), div("seg", ([[true, "USBに入力"], [false, "Bluetoothに入力"]] as const).map(([usb, name]) => btn(name, () => { if (info.hosts?.usbFirst !== usb) void connection((t) => preferUsb(t, usb)); }, "", { "aria-pressed": info.hosts?.usbFirst === usb }))), p("すぐ切り替わります。FWへの反映は要りません。", "note")),
      can && auto && div("card", label("BY SYSTEM"), el("h2", null, "OSごとの配列"), p("「OSに合わせる」を選んだ相手に使います。", "note"),
        ...SYSTEMS.map((name, i) => div("rule", el("span", null, name), div("seg", ["US", "JIS"].map((t, v) => btn(t, () => change((x) => { x.osJis[i] = !!v; }), "", { "aria-pressed": !!v === h.osJis[i] }))))),
        h.first.includes(BY_OS) && el("h2", null, "OSごとのはじめの層"),
        ...(h.first.includes(BY_OS) ? SYSTEMS.flatMap((name, i) => [p(name, "field-name"), div("seg", layerNames().map((l, n) => btn(l, () => change((x) => { x.osFirst[i] = n; }), "", { "aria-pressed": n === h.osFirst[i] })))]) : []),
        btn("全部の相手をOSに合わせる", () => change((x) => { x.jis.fill(2); x.command.fill(2); }), "wide"),
        p("OSの判別は外れることがあります。違うときは、その相手だけUSかJISを選んでください。", "note")),
      div("card", label("NEW"), el("h2", null, "新しい機器を登録する"),
        list && !free.length ? p("空きがありません。先に、使っていない番号のペアリングを消してください。")
          : el("ol", null, [
            free.length && switchKey(free[0] - 1) ? `キーボードで${switchKey(free[0] - 1)}を押す（空いている${free[0]}番に切り替わる）` : "キーボードで、空いている番号のキーを押す",
            `つなぎたいPCやスマホのBluetooth設定を開き、「${info.name}」を選ぶ`,
            `ここに戻って「読み直す」を押す（${machine}の番号に戻してから）`,
          ].map((t) => el("li", null, t))),
        free.length > 0 && p(`空き: ${free.join("、")}番`, "note"),
        danger && p(danger, "notice")),
      div("card", div("list", row("ペアリングをすべて消す", "", () => go({ at: "pairings" })))),
      can && p("配列は、相手の機器がキーボードをUSとJISのどちらとして扱っているかです。JISにすると、キーマップに書いた記号がそのまま出るように変換します。", "note"),
      can && p("CtrlとCommand（GUI）を入れ替えると、キーマップのCtrl+CがCommand+Cになります。Ctrl+TabはCommand+Tab（アプリの切り替え）になります。", "note"),
      can && p("FWに反映すると効きます。書き込むのは片手だけです。", "note"),
    ];
  },
  hostname() {
    const { index } = s.screen as Extract<Screen, { at: "hostname" }>;
    const input = el("input", { className: "field", value: hostNick(index), placeholder: "例: 会社のPC", maxLength: 20, "aria-label": "名前" }) as HTMLInputElement;
    const save = (name: string) => { saveHosts({ names: { ...info.hosts?.names, [hostKey(index)]: name.trim() } }); go({ at: "hosts" }); };
    return [
      back({ at: "hosts" }, `${index}番の名前`),
      div("card", p(`${here}の中だけで使う名前です。キーボードには書き込みません。`, "note"), input, btn("保存", () => save(input.value), "wide primary")),
    ];
  },
  live: () => [
    back({ at: "settings" }, "ウィジェットの残量"),
    div("card", div("list", [0, 5, 10, 15, 30, 60].map((n) => {
      const on = n === (info.live ? 0 : info.minutes);
      return btn([el("span", { className: "names" }, widgetTime(n)), on ? chip("使用中", "ok") : el("span", null, "")], () => { info.live = n === 0; if (n) info.minutes = n; AeroguApp.setWidgetTime(n); draw(); }, "row", { "aria-pressed": on });
    }))),
    p("5分から60分は、その間隔で読み取ります。通知は出ません。スマホを使っていない間などは、Androidの都合で遅れることがあります。", "note"),
    p("リアルタイムでは、キーボードが残量の変化を知らせるたびに書き換えます。キーボードが残量を測るのは1分ごとです。", "note"),
    p("リアルタイムだけは、つながっている間、残量の通知が1つ出たままになります。Androidの決まりで、常に受け取るには通知が必要です。", "note"),
    p("アプリのホームは、どちらでも開いている間は自動で更新します。", "note"),
  ],
  theme: () => [
    back({ at: "settings" }, "画面の明るさ"),
    p("アプリとウィジェットの両方に効きます。", "note"),
    div("card", div("list", THEMES.map(([t, name]) => btn([el("span", { className: "names" }, name), t === info.theme ? chip("使用中", "ok") : el("span", null, "")], () => { info.theme = t; AeroguApp.setTheme(t); draw(); }, "row", { "aria-pressed": t === info.theme })))),
  ],
  look() {
    const { own } = s.screen as Extract<Screen, { at: "look" }>, look = info.look!;
    const picture = el("img", { alt: "ウィジェットの見本" }) as HTMLImageElement;
    const show = (l: Look) => { picture.src = `data:image/png;base64,${AeroguApp.widgetPicture!(l.color, l.clear)}`; };
    const set = (l: Partial<Look>, open: Hsl | null) => { Object.assign(look, l); AeroguApp.setWidgetLook!(look.color, look.clear); s.screen = { at: "look", own: open }; draw(); };
    const slider = (name: string, max: number, now: number, unit: string, next: (n: number) => Partial<Look>, open: (n: number) => Hsl | null = () => own) => {
      const shown = el("b", null, `${now}${unit}`);
      const value = (e: Event) => Number((e.target as HTMLInputElement).value);
      return el("label", { className: "slide" }, el("span", null, name, shown), el("input", {
        type: "range", min: 0, max, step: max > 100 ? 5 : 1, value: now,
        oninput: (e: Event) => { shown.textContent = `${value(e)}${unit}`; show({ ...look, ...next(value(e)) }); },
        onchange: (e: Event) => set(next(value(e)), open(value(e))),
      }));
    };
    const hsl = own ?? toHsl(look.color || "#4d7295");
    const turned = (i: number) => (n: number) => hsl.map((x, k) => (k === i ? n : x)) as Hsl;
    const part = (name: string, i: number, max: number, unit: string) => slider(name, max, hsl[i], unit, (n) => ({ color: toHex(turned(i)(n)) }), turned(i));
    show(look);
    return [
      back({ at: "settings" }, "ウィジェットの背景"),
      div("card", label("PREVIEW"), div("wallpaper", picture), p("後ろは壁紙の例です。", "note")),
      div("card", label("COLOR"), div("swatches", ...COLORS.map(([name, color]) => btn([el("i", { className: color ? "" : "armor", style: { background: color } }), name], () => set({ color }, null), "", { "aria-pressed": !own && look.color === color })),
        btn([el("i", { className: "own" }), "好きな色"], () => set({ color: toHex(hsl) }, hsl), "", { "aria-pressed": !!own })),
        own && part("色合い", 0, 360, "°"), own && part("鮮やかさ", 1, 100, "%"), own && part("明るさ", 2, 100, "%"),
        !own && !look.color && p("装甲は「画面の明るさ」に合わせて、昼は白、夜は黒になります。ほかの色は、昼も夜も同じです。", "note")),
      div("card", label("GLASS"), slider("透け具合", 100, look.clear, "%", (clear) => ({ clear })), p("大きくすると壁紙が見えます。数字とボタンの下には、読めるように薄い板が残ります。", "note")),
      p("置いてあるウィジェット全部に、すぐ効きます。", "note"),
    ];
  },
  icon: () => [
    back({ at: "settings" }, "アイコン"),
    info.system ? p(`${info.system === "Mac" ? "Dock" : "タスクバー"}のアイコンを、すぐに変えます。アプリを終了している間は、最初のスモークに戻って見えます。`, "note") : p("ホーム画面とアプリ一覧のアイコンを変えます。変えると、ホーム画面に置いたアイコンが消えたり、場所が変わったりすることがあります。そのときは、アプリ一覧から置き直してください。ウィジェットと設定はそのままです。", "note"),
    div("card", div("list", ICONS.map(([id, name]) => btn([el("div", { className: `app-icon ${id}` }), el("span", { className: "names" }, name), id === info.icon ? chip("使用中", "ok") : el("span", null, "")], () => { info.icon = id; AeroguApp.setIcon!(id); draw(); }, "row", { "aria-pressed": id === info.icon })))),
  ],
  widget: () => [
    back({ at: "settings" }, "ウィジェットを追加"),
    p("大きいほど、できることが増えます。置いたあとに大きさを変えると、中身も切り替わります。ボタン以外の所を押すと、アプリが開きます。", "note"),
    div("card", label("SIZES"), div("list", WIDGETS.map(([size, text]) => btn([el("strong", { className: "size" }, size.replace("x", "×")), el("span", { className: "names" }, text)], () => AeroguApp.addWidget(size), "row")))),
  ],
  file() {
    const files = s.files;
    return [
      back({ at: "settings" }, "手元のFWファイル"),
      byCable(),
      p("作者から渡された .uf2 など、手元のファイルを書き込みます。左右の2つをまとめて選ぶと、1つずつ順番に案内します。中身を調べて、左右とボードが合わないものは止めます。", "note"),
      s.error && p(s.error, "notice bad"),
      files && div("card", label("FILE"), ...files.map((f, i) => div("", el("h2", null, `${files.length > 1 ? `${i + 1}. ` : ""}${f.name}`), div("list",
        el("div", { className: "row" }, el("span", null, "大きさ"), el("span", null, `${Math.round(f.size / 1024)} KB`)),
        el("div", { className: "row" }, el("span", null, "書き込む手"), el("span", null, !isSplit() ? "キーボード" : sideWord(half(f.central)))))))),
      files && btn(files.length > 1 ? "2つを順番に書き込む" : "書き込む", () => { setJob({ title: files.map((f) => f.name).join("、"), flash: files.map((f) => ({ file: f.name, central: f.central })) }); void run(flash); }, "wide primary"),
      btn(files ? "ほかのファイルを選ぶ" : "ファイルを選ぶ", () => void pickFile(), files ? "wide" : "wide primary"),
    ];
  },
};

async function loadPairings() {
  s.pairings = null; s.error = ""; draw();
  const mine = s.screen;
  let link: AbortController | null = null;
  try {
    const transport = await connectNative();
    link = transport.abortController;
    if (s.screen !== mine) return link.abort();
    quiet = link;
    const found = await readPairings(transport);
    if (s.screen !== mine) return;
    if (found) s.pairings = found.list;
    else s.error = `このキーボードのFWでは、アプリから消せません。${clearAllKey()}`;
  } catch (e) { if (s.screen === mine) s.error = message(e); }
  link?.abort();
  if (quiet === link) quiet = null;
  if (s.screen === mine) draw();
}

/** The key that does the same without the app. */
function clearAllKey(): string {
  for (const l of project?.layers() ?? []) for (const [i, b] of l.bindings.entries()) if (b === "&bt BT_CLR_ALL") return `${l.name}層の${place(i)}のキーで消せます。`;
  return "";
}

function confirmUnpair() {
  s.progress = {
    step: -1, title: "ペアリングをすべて消しますか？", detail: `${s.pairings!.length}台分の登録が消えます。元には戻せません。`,
    choices: [{ label: "やめる", main: true, run: () => { s.progress = null; draw(); } }, { label: "すべて消す", run: () => void unpairAll() }],
  };
  draw();
}

async function unpairAll() {
  s.progress = { step: -1, title: "ペアリングを消しています", detail: "" }; draw();
  let link: AbortController | null = null, sent = false, failed = 0;
  try {
    const transport = await connectNative();
    link = transport.abortController;
    const found = await readPairings(transport);
    if (!found) throw new LiveError("キーボードが応答しません。何も消していません。");
    // The one this phone uses last: removing it cuts the connection.
    for (const x of [...found.list].sort((a, b) => Number(a.active) - Number(b.active))) {
      const begun = Date.now(), done = await found.unpair(x);
      // Removing this phone ends the connection at once; silence is something else.
      if (x.active && done === null && Date.now() - begun > 7500) throw new LiveError("キーボードの返事がなく、消えたか確かめられません。もう一度開いて、残りを確かめてください。");
      if (x.active) sent = done !== false; else if (!done) failed++;
      if (!x.active && done === null) throw new LiveError("途中で接続が切れました。もう一度開いて、残りを確かめてください。");
    }
    if (found.list.some((x) => x.active) && !sent) failed++;
    if (failed) throw new LiveError(`${failed}台分を消せませんでした。もう一度開いて、残りを確かめてください。`);
    s.progress = {
      step: -1, title: "ペアリングを消しました", detail: `次に、${machine}のBluetooth設定で「${info.name}」の登録を解除してから、もう一度ペアリングしてください。${info.system ? "スマホ" : "PC"}など、ほかの機器でも同じです。`,
      choices: [{ label: "Bluetooth設定を開く", main: true, run: () => AeroguApp.openBluetooth() }, { label: "ホームに戻る", run: finish }],
    };
  } catch (e) {
    s.progress = { step: -1, title: "止まりました", detail: message(e), choices: [{ label: "戻る", main: true, run: () => { s.progress = null; go({ at: "pairings" }); } }] };
  }
  link?.abort();
  s.pairings = null;
  draw();
}

const THEMES: [Theme, string][] = [["auto", `${machine}の設定に合わせる`], ["light", "ライト"], ["dark", "ダーク"]];

/** The sizes of BatteryWidget.kt. */
const WIDGETS = [
  ["1x1", "左右の残量"],
  ["2x1", "残量、更新時刻"],
  ["2x2", "残量、更新時刻、更新・キー編集のボタン"],
  ["2x3", "残量、FWの版、キー編集・FWのボタン"],
  ["4x1", "残量、キー編集・FWのボタン"],
  ["4x2", "残量、FWの版、キー・コンボ・ボール・FWのボタン"],
  ["4x3", "4×2の内容と、7日間の残量グラフ"],
];

/** What the widgets show besides the batteries. Saved when it changes. */
let widgetState = "";
function saveWidgetState() {
  if (!project || !info.address) return;
  const date = (v?: Version) => { const d = new Date(v?.time ?? ""); return Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}/${d.getDate()}`; };
  const old = (x: Side) => { const v = info.versions?.[x]; return !!latest() && !!v?.sha && !isLatest(x); };
  const next = JSON.stringify({ changes: changes().length, update: old("left") || old("right"), ball: hasBall(), left: date(info.versions?.left), right: date(info.versions?.right) });
  if (widgetState === info.address + next) return;
  widgetState = info.address + next;
  AeroguApp.save(info.address, "widget", next);
}

function openFromWidget(screen: string | null) {
  if (!screen || s.progress || !(["home", "keys", "combos", "ball", "review"] as string[]).includes(screen)) return false;
  go({ at: screen } as Screen);
  return true;
}

function updateView(): Child[] {
  const l = latest(), sides: Side[] = isSplit() ? ["left", "right"] : [centralSide()];
  if (s.loading || !l) return [p(s.loading || "変更はありません。キーや設定を変えると、ここからFWに反映できます。", "note")];
  const old = sides.filter((x) => !isLatest(x)), done = !old.length;
  const c = centralSide(), clock = s.checked ? new Date(s.checked).toLocaleTimeString("ja-JP", { hour: "numeric", minute: "2-digit" }) : "";
  const halves: Halves = !isSplit() ? "central" : old.length === 1 ? (old[0] === c ? "central" : "other") : "both";
  return [
    div("", p("最新の版", "note"), el("p", { className: "count" }, l.sha.slice(0, 7)), p(`${day(l.time)}　${l.title}`, "note")),
    done && p("キーボードは最新です。", "note"),
    !!l && isSplit() && unchanged(other(c)) && p(`${sideWord(other(c))}に関係する変更はないので、${sideWord(other(c))}は書き込まなくて大丈夫です。`, "note"),
    p("書き込みにはUSBケーブルが必要です。", "note"),
    btn(done ? "入れ直す" : "最新にする", () => go({ at: "update", build: l, halves, clean: false }), done ? "wide" : "wide primary"),
    s.building && p(`GitHubで新しいFWを作っています: ${s.building.split("\n")[0]}`, "notice"),
    s.failed && p(`一番新しい変更は、FWを作れませんでした: ${s.failed.split("\n")[0]}`, "notice bad"),
    btn("最新のFWを確認", () => void checkNow()),
    clock && p(`${clock} にGitHubを確認・開いている間は${s.building ? "1" : "5"}分ごとに自動で確認`, "note"),
  ];
}

async function pickFile() {
  s.error = ""; s.files = null; draw();
  const r = await call<{ files?: { name: string; size: number }[]; error?: string }>("pickFile");
  if (r.error) s.error = r.error;
  if (!r.files?.length) return draw();
  try {
    const list = [];
    for (const f of r.files) {
      const role = roleOf(await imageOf(f.name));
      if (!role || /settings_?reset/i.test(f.name)) throw new FirmwareError(`${f.name} は、ZMKキーボードの左右どちらのFWか分かりません。設定を消すためのファイル（settings_reset）は、ペアリングも消えるので書き込めません。`);
      list.push({ ...f, central: role === "central" });
    }
    if (list.length > 1 && list[0].central === list[1].central) throw new FirmwareError(`2つとも${sideWord(half(list[0].central))}のFWです。左右を1つずつ選んでください。`);
    // The half with the keymap first: it can be asked to restart by itself.
    s.files = list.sort((a, b) => Number(b.central) - Number(a.central));
  } catch (e) { s.error = message(e); }
  draw();
}

const widgetTime = (minutes: number) => (minutes ? `${minutes}分ごと` : "リアルタイム");
const needProject = (title: string): Child[] => [
  top("Setup", title),
  s.error && p(s.error, "notice bad"),
  p(s.loading || (info.hasToken ? "まだキーマップを読み込んでいません。" : "最初に1回だけ、GitHubとつなぎます。")),
  !s.loading && btn(info.hasToken ? "読み込む" : "GitHubとつなぐ", () => (info.hasToken ? (go({ at: "home" }), void reload()) : go({ at: "token" })), "wide primary"),
];
const macroText = (m: Macro) => m.steps.filter((b, i) => !b.startsWith("&macro_") && m.steps.indexOf(b) === i).map(say).join("・");

async function clearStored() {
  s.error = ""; s.progress = { step: -1, title: "本体の割り当てを消しています", detail: "" }; draw();
  let link: Live | null = null;
  try {
    stopLive();
    link = await Live.connect(true);
    await link.clearStored();
    s.mismatches = await link.load(project!.base[info.target!.path]);
    s.notice = s.mismatches.length ? "本体の割り当てを消しました。残りはFWがGitHubより古いためです。次に書き込むとそろいます。" : "本体に残っていた割り当てを消しました。";
    s.screen = { at: "home" };
  } catch (e) { s.error = message(e); }
  link?.close();
  s.progress = null; draw(true);
}

// --- to the keyboard ---------------------------------------------------------------
const STEPS = ["GitHubを書き換える", "FWを用意する", "書き込みモードにする", "書き込む"];
/** The first step that this piece of work needs. */
let firstStep = 0;
function progressView(): Child[] {
  const g = s.progress!, sides = split(allKeys());
  const state = (i: number) => (g.done || i < g.step ? "done" : i === g.step ? "now" : "wait");
  const words = { done: ["済み", "ok"], now: ["作業中", "now"], wait: ["待ち", ""] } as Record<string, [string, string]>;
  const both = flashing.filter((f) => f.side);
  return [
    top(g.step < 0 ? "ZMK Keyboard" : "Firmware update", g.step < 0 ? "お知らせ" : firstStep ? "FWを書き込む" : "FWに反映"),
    div("card",
      div("said", g.title),
      g.step === 3 && both.length === flashing.length && div("halves", both.map((f, i) => {
        const st = g.done || f.done ? "done" : both.findIndex((x) => !x.done) === i ? "now" : "wait";
        return div(`half ${st}`, div("half-head", el("span", { className: "label" }, `0${i + 1} · ${f.side!.toUpperCase()}`), chip(...words[st])), picture(sides[f.side!], st === "done" ? 100 : st === "now" ? g.percent ?? 0 : 0), div("bar", el("div", { style: { width: `${st === "done" ? 100 : st === "now" ? g.percent ?? 0 : 0}%` } })));
      })),
      !!g.detail && div("message", g.detail),
      g.step >= 0 && div("steps", STEPS.map((t, i) => i >= firstStep && div(state(i), el("span", { className: "label" }, `0${i + 1 - firstStep}`), el("span", { className: "names" }, t), chip(...words[state(i)]))))),
    g.choices && div("stack", g.choices.map((c) => btn(c.label, c.run, c.main ? "wide primary" : "wide"))),
  ];
}
/** The halves being written, for the pictures. */
let flashing: { file: string; side: Side | null; done: boolean; seen?: boolean }[] = [];
const show = (step: number, title: string, detail = "") => { s.progress = { step, title, detail }; draw(); };
(window as any).__aeroguProgress = (text: string) => { if (s.progress) { s.progress.detail = text; if (/書き込んで|再起動/.test(text)) s.progress.choices = undefined; draw(); } };
const finish = () => { s.progress = null; go({ at: "home" }); };

let running = false;
async function run(work: () => Promise<void>) {
  if (running) return;
  running = true;
  stopLive();
  try { await work(); } catch (e) {
    if (e instanceof Cancelled) return finish();
    const job = info.job;
    s.progress = {
      step: -1, title: "止まりました", detail: e instanceof FlowError || e instanceof FirmwareError || e instanceof LiveError ? e.message : `予期しないエラー: ${message(e)}`,
      choices: [...(job ? [{ label: job.flash?.length ? "もう一度書き込む" : "続きからやり直す", main: true, run: () => void resume() }, ...(e instanceof WriteError ? [{ label: "別の方法で書き込む（ドライブ）", run: () => { byDrive = true; void resume(); } }] : []), { label: "あきらめる", run: () => { setJob(null); finish(); } }] : []), { label: "ホームに戻る", run: finish }],
    };
    draw();
  } finally { running = false; }
}

const publish = () => run(async () => {
  firstStep = 0;
  const list = changes(), p0 = project!, before = loaded!;
  show(0, "GitHubを書き換えています");
  const files = Object.fromEntries(p0.dirty.map((f) => [f, p0.files[f]]));
  const undoFiles = Object.fromEntries(p0.dirty.map((f) => [f, before.files[f]]));
  const done = await commitFiles(gh, info.target!, files, before.entries, commitMessage(list));
  setJob({ commit: done.commit, undo: { files: undoFiles, entries: done.entries }, halves: p0.needsBothHalves ? "both" : "central", title: commitMessage(list).split("\n")[0], time: new Date().toISOString() });
  await build();
});

async function build() {
  const { commit, undo } = info.job!;
  const begun = Date.now();
  const r = await waitForBuild(gh, info.target!.repo, commit!, {
    sleep, onWait: (started) => show(1, started ? "FWを作っています" : "作り始めるのを待っています", `数分かかります（${Math.floor((Date.now() - begun) / 60000)}分経過）。画面を閉じても、開き直せば続きから進みます。`),
  });
  if (r.conclusion === "success") {
    // The edits are on GitHub now: they become the new starting point.
    const fresh = await loadProject(gh, info.target!);
    loaded = fresh; project = new Project(fresh.files, info.target!.path); persist();
    await loadBuilds().catch(() => {});
    setJob({ ...info.job, undo: undefined, run: r.id });
    return download();
  }
  if (undo) await commitFiles(gh, info.target!, undo.files, undo.entries, "aeroguアプリ: FWを作れなかった変更を戻す");
  setJob(null);
  throw new FlowError(undo ? "この変更ではFWを作れませんでした。GitHubは元に戻しました。キーボードも変わっていません。変更はアプリに残っているので、直して試せます。" : "FWを作れませんでした。");
}

async function download() {
  if (info.job!.clean) {
    show(1, "本体に残ったキーの割り当てを消しています");
    const link = await Live.connect(true);
    try { await link.clearStored(); } finally { link.close(); }
    setJob({ ...info.job, clean: false });
    s.mismatches = null;
  }
  show(1, "FWをダウンロードしています");
  const t = info.target!, job = info.job!, halves = job.halves ?? "central";
  const artifact = await firmwareArtifact(gh, t.repo, job.run!);
  const { files, error } = await call<{ files: string[]; error?: string }>("download", { repo: t.repo, artifact: artifact.id, digest: artifact.digest ?? null });
  if (error) throw new FlowError(error);
  const pick = (title: string, options: string[]) => new Promise<string>((resolve) => { s.progress = { step: 1, title, detail: "次からは自動で選びます。", choices: options.map((f) => ({ label: f, run: () => resolve(f) })) }; draw(); });
  const file = centralFile(files, t.file) ?? await pick(`ボールのある側（${machine}とつながる側）のFWを選んでください`, selectable(files));
  const second = halves === "central" ? t.other : otherFile(files, file) ?? t.other ?? await pick("反対側のFWを選んでください", selectable(files).filter((f) => f !== file));
  const list: Flash[] = [...(halves !== "other" ? [{ file, central: true }] : []), ...(halves !== "central" ? [{ file: second!, central: false }] : [])];
  // The contents tell the halves apart, whatever the files are called.
  for (const f of list) {
    const role = roleOf(await imageOf(f.file));
    if (!role && isSplit()) throw new FlowError(`${f.file} は左右どちらのFWか分かりません。書き込みをやめました。`);
    if (role && role !== (f.central ? "central" : "peripheral")) throw new FlowError(`${f.file} は反対の手のFWです。書き込みをやめました。`);
  }
  setTarget({ ...t, file, other: second });
  setJob({ ...job, clean: false, flash: list });
  await flash();
}

async function imageOf(file: string): Promise<FirmwareImage> {
  const { data, error } = await call<{ data?: string; error?: string }>("image", { file });
  if (!data) throw new FirmwareError(error ?? "FWのファイルを読めません");
  return uf2ToImage(decode(data));
}

const half = (central: boolean): Side => (central ? centralSide() : other(centralSide()));

/** Where the bootloader key is on one half, in words. */
function bootloaderKey(side: Side): string {
  if (!project || !isSplit()) return "";
  for (const l of project.layers()) for (const [i, b] of l.bindings.entries()) if (b === "&bootloader" && place(i).startsWith(sideWord(side)[0])) return `${l.name}層で${place(i)}のキーを押すか、`;
  return "";
}

class Cancelled extends Error {}
/** The serial port did not work; the drive may. */
class WriteError extends FlowError {}
/** Shows a step until `poll` finds something, a choice is pressed, or it was asked `tries` times (0.4 s each). */
async function wait<T, C extends string>(progress: NonNullable<typeof s.progress>, choices: { label: string; value: C; main?: boolean }[], poll: () => Promise<T | null>, tries = Infinity): Promise<T | C | "late"> {
  let chosen: C | "cancel" | null = null;
  s.progress = { ...progress, choices: [...choices.map((c) => ({ label: c.label, main: c.main, run: () => { chosen = c.value; } })), { label: "やめる", run: () => { chosen = "cancel"; } }] };
  draw();
  for (;;) {
    const found = await poll();
    if (chosen === "cancel") throw new Cancelled();
    if (chosen !== null) return chosen;
    if (found !== null) return found;
    if (--tries <= 0) return "late";
    await sleep(400);
  }
}

const bootDevice = async (): Promise<UsbDevice | null> => (await usb.list()).find(isBootloader) ?? null;
/** A running keyboard on the cable, with a serial port. */
const cableKeyboard = async (): Promise<UsbDevice | null> => (await usb.list()).find((d) => isKeyboard(d) && d.serial) ?? null;

/** The same, also when its firmware has no serial port. */
const onTheCable = async (): Promise<boolean> => (await usb.list()).some(isKeyboard);
/** Halves already written and still on the cable, by the name the system gave them. */
const written = new Set<string>();
/** Set by the way out of a failed write: the bootloader's drive instead of its serial port. */
let byDrive = false;
/** Whether the keyboard's own files ask for the module that listens for the touch. */
const canTouch = () => !project || Object.values(project.files).some((t) => /cdc-acm-bootloader-trigger/i.test(t));

/** After writing: the board leaves its bootloader. Seeing it come back as a keyboard is the proof; not every half does over USB. */
async function restarted(word: string): Promise<boolean> {
  show(3, `${word}の再起動を待っています`, "ケーブルはまだ抜かないでください。");
  let gone = 0;
  for (let i = 0; i < 40; i++) {
    const list = await usb.list();
    if (list.some(isKeyboard)) return true;
    gone = list.some(isBootloader) ? 0 : gone + 1;
    if (gone >= 10) return false;
    await sleep(500);
  }
  throw new FlowError(`最後まで送りましたが、${word}が再起動しません。リセットボタンを1回押して、キーが動くか確かめてください。動かなければ「もう一度書き込む」を押してください。`);
}

/** Asks the half with the keymap to restart into its bootloader: over the cable if it is in, else over Bluetooth. */
async function askBootloader(): Promise<boolean> {
  const cable = (await usb.list()).find((d) => isKeyboard(d) && d.serial);
  for (const connect of [...(cable ? [() => usb.transport(cable)] : []), connectNative]) {
    try {
      const transport = await connect();
      const ok = await enterBootloader(transport);
      transport.abortController.abort();
      if (ok) return true;
    } catch { /* the next way, or by hand */ }
  }
  return false;
}

async function flash(): Promise<void> {
  if (!info.job!.run) firstStep = 2;
  const [item, ...rest] = info.job!.flash!;
  // Pictures of an earlier, given up job must not come back as "done".
  if (flashing.filter((f) => !f.done).map((f) => f.file).join() !== info.job!.flash!.map((f) => f.file).join()) flashing = info.job!.flash!.map((f) => ({ file: f.file, side: isSplit() ? half(f.central) : null, done: false }));
  const side = half(item.central), word = sideWord(side);
  const image = await imageOf(item.file);
  let device = await bootDevice(), drive = byDrive, late = false, sure = false;
  byDrive = false;
  /** Whether the user has to press reset: always for the half without the keymap, else when the switch does not work. */
  let byHand = !item.central, asked = 0;
  const silent = new Set<string>(); // boards that did not react to the touch
  const mine = async (): Promise<boolean> => sure || !isSplit() || !!item.id || (await wait<never, "yes" | "no">({ step: 2, title: `今つないでいるのは${word}ですか？`, detail: "書き込みモードのキーボードが見つかりました。" }, [{ label: `はい、${word}です`, value: "yes", main: true }, { label: "いいえ", value: "no" }], async () => null)) === "yes";
  if (drive && !(await mine())) drive = false;
  while (!drive) {
    if (device) {
      // Somebody else put this half into its bootloader: make sure which one it is.
      if (await mine()) break;
      device = null;
    }
    if (!byHand) {
      // The bootloader waits for a cable for 3 seconds only and then starts the old firmware
      // again. So the cable comes first, and only a keyboard seen on it is asked to switch.
      if (!(await onTheCable())) {
        const plugged: UsbDevice | "cable" | "stuck" | "late" = await wait<UsbDevice | "cable", "stuck">(
          { step: 2, title: `${word}をケーブルで${machine}につないでください`, detail: `${word}の電源を入れて、ケーブルをさします。つながると、あとは自動で進みます。最後までさしたままにしてください。` },
          [{ label: "さしても進まないとき", value: "stuck" }], async () => (await bootDevice()) ?? ((await onTheCable()) ? "cable" : null));
        if (plugged === "stuck") byHand = true;
        else if (typeof plugged === "object") { device = plugged; sure = true; }
        continue;
      }
      show(2, `${word}を書き込みモードにしています`, `ケーブルはさしたままにしてください。${allow}`);
      if (asked++ < 2 && await askBootloader()) {
        const found = await wait<UsbDevice, never>({ step: 2, title: `${word}を書き込みモードにしています`, detail: "切り替わるのを待っています。ケーブルはさしたままにしてください。" }, [], bootDevice, 25);
        if (typeof found === "object") { device = found; sure = true; }
      } else byHand = late = true;
      continue;
    }
    // A half that was just written is still on the cable and is not the one to touch.
    const cable: UsbDevice | null = await cableKeyboard();
    const touch = cable && !silent.has(cable.name) && !written.has(cable.name) && canTouch();
    const answer: UsbDevice | "drive" | "again" | "touch" | "moved" | "late" = await wait<UsbDevice | "moved", "drive" | "again" | "touch">(
      { step: 2, title: `${word}を書き込みモードにして、ケーブルでつないでください`, detail: `${flashing.some((f) => f.done) ? "書き終わった手のケーブルを抜きます。" : ""}${late ? "自動では切り替わりませんでした。" : silent.size ? "書き込みモードになりませんでした。このFWは対応していないようです。" : ""}${word}にケーブルをさして、${bootloaderKey(side)}リセットボタンを素早く2回押します。リセットボタンは、USB端子の横の小さなボタンです。つながると、自動で書き込みます。` },
      [...(touch ? [{ label: "リセットを押さずに試す（対応FWだけ）", value: "touch" as const }] : []), ...(item.central ? [{ label: "もう一度、自動で切り替える", value: "again" as const }] : []), { label: "進まないとき：ドライブで書き込む", value: "drive" }],
      async () => (await bootDevice()) ?? ((await cableKeyboard())?.name !== cable?.name ? "moved" : null));
    if (answer === "drive") drive = true;
    else if (answer === "again") { byHand = late = false; asked = 0; }
    else if (answer === "touch") {
      show(2, "書き込みモードに切り替えています", allow);
      // What went wrong matters less than the way on: the reset button always works.
      if (!(await usb.touch(cable!))) for (let i = 0; i < 30 && !device; i++) { device = await bootDevice(); if (!device) await sleep(400); }
      if (!device) silent.add(cable!.name);
    } else if (typeof answer === "object") { device = answer; sure = true; }
  }
  if (device && !drive && !isKnownBoard(device)) {
    const go = await wait<never, "yes">({ step: 3, title: "XIAO nRF52840ではないかもしれません", detail: "つながっているボードの番号に見覚えがありません。nRF52840のボードだと分かっているときだけ続けてください。" }, [{ label: "nRF52840なので続ける", value: "yes" }], async () => null);
    if (go !== "yes") throw new Cancelled();
  }
  const id = device?.serial && !drive ? await writeSerial(device, item, image, word) : await writeDrive(item, word);
  const seen = await restarted(word);
  for (const d of await usb.list()) written.add(d.name);
  flashing = flashing.map((f) => (f.file === item.file ? { ...f, done: true, seen } : f));
  const job = info.job!;
  setVersion(side, { sha: job.commit ?? "", title: job.title ?? item.file, time: job.time ?? "", checked: false, id: id || info.versions?.[side]?.id });
  if (item.central) { s.versionRead = false; s.running = null; }
  if (rest.length) {
    setJob({ ...job, flash: rest });
    return flash();
  }
  setJob(null);
  s.mismatches = null;
  s.progress = { step: 3, title: "完了", detail: `${flashing.every((f) => f.seen) ? "再起動して動き出したのを確認しました。" : "書き込みモードから抜けたのを確認しました。"}ケーブルを抜いてください。${item.central || flashing.length > 1 ? "Bluetoothでつながると、ホームで新しい版になったか確かめます。" : ""}`, done: true, choices: [{ label: "ホームに戻る", run: finish, main: true }] };
  draw();
}

/** Straight to the bootloader over its serial port. Returns the half's serial number. */
async function writeSerial(device: UsbDevice, item: Flash, image: FirmwareImage, word: string): Promise<string> {
  show(3, `${word}に書き込みます`, allow);
  let line: Awaited<ReturnType<Usb["open"]>>;
  try { line = await usb.open(device); } catch (e) { throw new WriteError(`${message(e)}。ケーブルをさしたまま、リセットボタンを素早く2回押してから「もう一度書き込む」を押してください。`); }
  try {
    const wrong = isSplit() && line.id && info.versions?.[other(half(item.central))]?.id === line.id;
    if (wrong) throw new FlowError(`つながっているのは${sideWord(other(half(item.central)))}です。${word}につなぎ替えてください。何も書き込んでいません。`);
    if (isSplit() && line.id && item.id && item.id !== line.id) throw new FlowError(`さっき書き込みを始めた${word}とは、違う手がつながっています。${word}につなぎ替えてください。何も書き込んでいません。`);
    const [first, ...rest] = info.job!.flash!;
    setJob({ ...info.job, flash: [{ ...first, id: line.id || undefined }, ...rest] });
    let shown = -1;
    await serialDfu(line, image, ({ phase, sent, total }) => {
      const percent = Math.floor((sent / total) * 100);
      if (percent === shown) return;
      shown = percent;
      s.progress = { step: 3, percent, title: `${word}に書き込んでいます`, detail: phase === "erase" ? "前のFWを消しています。ケーブルを抜かないでください。" : `${percent}%　ケーブルを抜かないでください。` };
      draw();
    });
  } catch (e) {
    if (e instanceof FlowError) throw e;
    throw new WriteError(`書き込みが止まりました。${message(e)}。${word}は書き込みモードのままなので、「もう一度書き込む」でやり直せます。また止まるときは、リセットボタンを素早く2回押してからやり直してください。`);
  } finally { await line.close().catch(() => {}); }
  return line.id;
}

/** The old way: the bootloader's USB drive. */
async function writeDrive(item: Flash, word: string): Promise<string> {
  show(3, `${word}にケーブルをさしてください`, `キーボードのドライブが見つかると、自動で書き込みます。${info.system === "Windows" ? "" : "最初の1回だけ、ドライブの使用許可が出ます。"}`);
  let stopped = false;
  s.progress!.choices = [{ label: "やめる", run: () => { stopped = true; s.progress!.choices = undefined; draw(); AeroguApp.stopDrive(); } }];
  draw();
  const result = await call<{ ok: boolean; message: string }>("flash", { file: item.file });
  if (!result.ok && stopped) throw new Cancelled();
  if (!result.ok) throw new FlowError(result.message);
  return "";
}

const resume = () => run(() => (info.job!.flash?.length ? flash() : info.job!.run ? download() : build()));

// --- start --------------------------------------------------------------------------
(window as any).__aeroguResume = () => {
  away = false;
  const now = JSON.parse(AeroguApp.info()) as Info;
  Object.assign(info, { permission: now.permission, bluetooth: now.bluetooth, devices: now.devices, slots: now.slots });
  if (openFromWidget(now.open)) return;
  if (s.progress) return;
  draw(); void entered(); void lookForFirmware();
};
(window as any).__aeroguPause = () => { away = true; stopLive(); };
setInterval(() => void lookForFirmware(), 60_000);
/** The phone's back gesture. False lets Android leave the app. */
(window as any).__aeroguBack = () => {
  if (s.progress) return true;
  if (s.screen.at === "home") return false;
  if (s.screen.at === "layers" && s.screen.pick !== null) { s.error = ""; go({ at: "layers", pick: null, name: "" }); return true; }
  const from = s.screen.at === "hold" ? s.screen.from : s.screen.at === "tap" && s.screen.target ? "keys" : null;
  go({ at: from ?? PARENT[s.screen.at] ?? "home" } as Screen);
  return true;
};
if (info.job?.flash?.some((f) => typeof f === "string")) info.job.flash = (info.job.flash as unknown as string[]).map((file, i) => ({ file, central: i === 0 && file === info.target?.file }));
try { restore(); } catch { project = null; loaded = null; }
if (!openFromWidget(info.open)) { draw(); void entered(); }
void reload();
