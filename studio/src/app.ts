// The app's screens. State lives in `s`; every change redraws the screen.
import { connectNative } from "./ble";
import { enterBootloader } from "./bootloader";
import {
  centralFile, commitFiles, commitMessage, firmwareArtifact, FlowError, goodRuns, listKeymaps, listRepos, loadProject,
  otherFile, selectable, sideOf, waitForBuild, type Github, type Loaded, type Reply, type Repo, type Target,
} from "./flow";
import type { Mismatch } from "./keymap";
import { Live, LiveError } from "./live";
import { Project, type Change, type Files, type Key, type Macro, type Setting } from "./model";
import { cap, describe, groups, holdChoices, MODS, readKey, writeKey } from "./picker";

/** Implemented by AppBridge.kt. */
interface NativeApp {
  info(): string;
  select(address: string, name: string): void;
  save(address: string, key: "target" | "job" | "project", json: string): void;
  setToken(token: string): void;
  openUrl(url: string): void;
  addWidget(): void;
  keepAwake(on: boolean): void;
  askPermission(): void;
  call(id: number, kind: string, argument: string): void;
}
declare const AeroguApp: NativeApp;

interface Slot { label: string; percent: number | null; fresh: boolean; low: boolean; unstable: boolean; timeMs: number }
/** Survives closing the app, so that a running build is picked up again. */
interface Job { commit?: string; undo?: { files: Files; entries: Loaded["entries"] }; run?: number; both?: boolean; flash?: string[] }
interface Saved { loaded: Loaded; edited: Files }
interface Info {
  dark: boolean;
  permission: boolean; bluetooth: boolean; devices: { address: string; name: string }[]; address: string | null; name: string;
  hasToken: boolean; slots: Slot[]; target: Target | null; job: Job | null; project: Saved | null;
}
type Screen =
  | { at: "home" | "keys" | "combos" | "ball" | "devices" | "token" | "review" | "history" | "stored" | "sleep" }
  | { at: "combo"; id: string | null; positions: number[]; binding: string | null }
  | { at: "macro"; label: string | null; name: string; steps: string[]; pick: number | null }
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
  layer: 0, key: 0, group: "文字", list: "コンボ" as "コンボ" | "マクロ",
  loading: "", error: "", notice: "", reading: false,
  live: "off" as "off" | "connecting" | "on" | "failed", liveNote: "",
  mismatches: null as Mismatch[] | null,
  repos: null as Repo[] | null, paths: null as { repo: Repo; paths: string[] } | null,
  runs: null as Awaited<ReturnType<typeof goodRuns>> | null,
  progress: null as null | { step: number; title: string; detail: string; choices?: { label: string; run: () => void; main?: boolean }[]; done?: boolean },
};
let project: Project | null = null;
let loaded: Loaded | null = null;
let live: Live | null = null;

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
const go = (screen: Screen) => { s.screen = screen; s.notice = ""; draw(true); void entered(); };
const top = (eyebrow: string, title: string, action?: Child, lead?: string) => div("top", div("", el("p", { className: "eyebrow" }, eyebrow), el("h1", null, title), !!lead && p(lead, "lead")), action);
const label = (text: string) => div("section-label", text);
const chip = (text: string, tone = "") => el("span", { className: `chip ${tone}` }, text);
const back = (to: Screen, title: string) => div("top sub-page", btn(svg('<path d="M15 5l-7 7 7 7"/>'), () => go(to), "back", { "aria-label": "戻る" }), el("h1", null, title));

const NAV: [Screen["at"], string, string][] = [
  ["home", "ホーム", '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>'],
  ["keys", "キー", '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>'],
  ["combos", "コンボ", '<rect x="3" y="5" width="7" height="7" rx="2"/><rect x="14" y="5" width="7" height="7" rx="2"/><path d="M6.500 16v1.500a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2V16"/>'],
  ["ball", "ボール", '<circle cx="12" cy="12" r="8"/><circle cx="9.500" cy="9.500" r="1.500"/>'],
];
const PARENT: Partial<Record<Screen["at"], Screen["at"]>> = { combo: "combos", macro: "combos", gesture: "ball" };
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
  const tab = PARENT[at] ?? (NAV.some(([n]) => n === at) ? at : "home");
  app.replaceChildren(
    el("main", null, ...content),
    ...(s.progress ? [] : [el("nav", { "aria-label": "画面" }, NAV.filter(([n]) => n !== "ball" || !project || hasBall()).map(([n, label, icon]) =>
      btn([svg(icon), label], () => go({ at: n } as Screen), "", { "aria-current": n === tab && "page" })))]),
  );
  app.querySelector("main")!.scrollTop = scroll;
  if (lastAt === at) app.querySelectorAll(".seg").forEach((c, i) => { c.scrollLeft = chips[i] ?? 0; });
  lastAt = at;
}

// --- shared pieces ------------------------------------------------------------
const layerNames = () => project!.layers().map((l) => l.name);
const say = (binding: string) => describe(binding, layerNames());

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
const keyLabel = (i: number) => cap(project!.layers()[0].bindings[i], layerNames()).main || `${i}番`;

function capView(binding: string, state: string, i: number, onclick: () => void) {
  const { main, sub } = cap(binding, layerNames());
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
  if (!live?.open) return;
  try {
    const ok = await live.tryKey(layer, position, project!.layers()[layer].bindings[position], project!.files[info.target!.path]);
    s.liveNote = ok ? "" : "これは、FWに反映したあとに使えます。";
  } catch (e) { s.liveNote = e instanceof LiveError ? e.message : ""; }
  if (s.screen.at === "keys") draw();
}

function stopLive() { live?.close(); live = null; if (s.live !== "failed") s.live = "off"; }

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
    for (const [i, l] of mine.layers().entries()) for (const [k, b] of l.bindings.entries()) if (b !== before[i].bindings[k]) await next.tryKey(i, k, b, mine.files[info.target!.path]);
    s.live = "on";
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
  if (s.screen.at === "keys") void startLive(); else stopLive();
  if (s.screen.at === "home") void readBattery();
  if (s.screen.at === "history" && info.target) {
    s.runs = null; s.error = "";
    try { s.runs = await goodRuns(gh, info.target); } catch (e) { s.error = message(e); }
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
    const moved = Object.keys(edited).some((f) => fresh.entries[f]?.sha !== info.project!.loaded.entries[f]?.sha);
    loaded = fresh;
    project = new Project(fresh.files, info.target!.path, dropEdits || moved ? {} : edited);
    project.layers(); // fails here, not in the middle of a screen
    if (moved && !dropEdits) s.notice = "GitHubのファイルがほかで変わっていたため、反映前の変更を取り消しました。";
    persist();
  } catch (e) { if (info !== mine) return; s.error = message(e); }
  s.loading = ""; draw();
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

async function readBattery() {
  if (s.reading || !info.address || !info.permission) return;
  s.reading = true;
  const mine = info;
  const r = await call<{ slots: Slot[]; error: string | null }>("battery");
  if (info !== mine) return;
  s.reading = false; info.slots = r.slots;
  if (s.screen.at === "home") draw();
}

// --- screens --------------------------------------------------------------------
function batteryView() {
  const sides = split(allKeys());
  const half = (ids: number[], letter: string, side: string, name: string) => {
    const slot = info.slots.find((x) => x.label === letter);
    const pct = slot && !slot.unstable ? slot.percent : null;
    return div(`half ${slot && !slot.fresh ? "old" : ""}`,
      div("half-head", el("span", { className: "label" }, side), slot?.unstable ? chip("測定不安定", "warn") : pct !== null && slot!.low ? chip("要充電", "danger") : slot && !slot.fresh ? chip("前回の値") : null),
      picture(ids, pct ?? 0, !!slot?.low),
      div("half-foot", el("strong", null, name)),
      el("span", { className: "pct" }, pct === null ? "--" : `${pct}%`),
      div(`bar ${slot?.low ? "low" : ""}`, el("div", { style: { width: `${pct ?? 0}%` } })));
  };
  return div("halves", half(sides.left, "L", "LEFT", "左手"), half(sides.right, "R", "RIGHT", "右手"));
}

/** One half in its case. Lit from the thumb row upwards, like a glass filling up. */
function picture(ids: number[], pct: number, low = false) {
  const keys = allKeys();
  const order = [...ids].sort((a, b) => Math.round(keys[b].y) - Math.round(keys[a].y) || keys[a].x - keys[b].x);
  const lit = new Set(order.slice(0, Math.max(pct ? 1 : 0, Math.round((pct / 100) * ids.length))));
  return div("case", board(ids.map((i) => keys[i]), "gauge", (n) => div(lit.has(ids[n]) ? (low ? "low" : "lit") : ""), 3));
}

const row = (name: string, value: string, onclick: () => void) => btn([el("span", { className: "names" }, name), el("span", null, value)], onclick, "row");

const views: Record<Screen["at"], () => Child[]> = {
  home() {
    if (!info.permission) return [top("ZMK Keyboard", "aerogu"), div("card", p("キーボードとつなぐために、「付近のデバイス」の許可が必要です。"), btn("許可する", () => AeroguApp.askPermission(), "wide primary"))];
    if (!info.address) return views.devices();
    const time = Math.max(0, ...info.slots.map((x) => x.timeMs));
    const fresh = info.slots.some((x) => x.fresh);
    const clock = time ? new Date(time).toLocaleTimeString("ja-JP", { hour: "numeric", minute: "2-digit" }) : "";
    const n = changes().length;
    const sleepMinutes = project?.get("sleep");
    const status = s.reading && !time ? chip("読み取り中") : fresh ? chip("接続中", "ok") : chip("未接続");
    return [
      top("ZMK Keyboard", "キーボード"),
      s.notice && p(s.notice, "notice"),
      s.error && p(s.error, "notice bad"),
      div("card",
        div("card-head", el("h2", null, info.name, status), btn("切り替え", () => go({ at: "devices" }), "ghost")),
        label("BATTERY"), batteryView(),
        !!clock && p(fresh ? `${clock} に更新` : `${clock} に読んだ値です`, "note")),
      !info.hasToken && div("card", label("SETUP"), p("キーや設定を変えるには、最初に1回だけGitHubとつなぎます。"), btn("GitHubとつなぐ", () => go({ at: "token" }), "wide primary")),
      s.repos && div("card", label("REPOSITORY"), el("h2", null, `${info.name} のリポジトリを選ぶ`), div("list", s.repos.map((r) => row(r.full_name, "", () => void (async () => { s.loading = "読み込み中"; draw(); try { if (await useRepo(r)) { s.loading = ""; await reload(); } } catch (e) { s.error = message(e); s.loading = ""; draw(); } })())))),
      s.paths && div("card", label("KEYMAP"), el("h2", null, "キーマップのファイルを選ぶ"), div("list", s.paths.paths.map((path) => row(path, "", () => { setTarget({ repo: s.paths!.repo.full_name, branch: s.paths!.repo.default_branch, path }); void reload(); })))),
      (!!info.job || !!project || !!s.loading) && div("card", label("UPDATE"),
        info.job ? [p("FWへの反映が途中で止まっています。"), btn("続きから進める", () => void resume(), "wide primary")]
          : n > 0 ? [div("", p("まだFWに入れていない変更", "note"), el("p", { className: "count" }, String(n), el("small", null, "か所"))), btn("FWに反映する", () => go({ at: "review" }), "wide primary")]
          : p(s.loading || "変更はありません。キーや設定を変えると、ここからFWに反映できます。", "note")),
      div("card", label("SETTINGS"), div("list",
        !!s.mismatches?.length && row("本体に残った設定", `${s.mismatches.length}か所`, () => go({ at: "stored" })),
        sleepMinutes !== undefined && row("スリープ", sleepMinutes ? `${sleepMinutes}分` : "なし", () => go({ at: "sleep" })),
        info.target && row("前のFWに戻す", "", () => go({ at: "history" })),
        info.target && row("GitHubから読み込み直す", info.target.repo.split("/")[1], () => void reload()),
        info.hasToken && row("アクセスキー", "登録済み", () => go({ at: "token" })),
        row("ウィジェットを追加", "", () => AeroguApp.addWidget()))),
    ];
  },
  devices: () => [
    info.address ? back({ at: "home" }, "キーボードを選ぶ") : top("ZMK Keyboard", "キーボードを選ぶ"),
    !info.bluetooth && p("Bluetoothをオンにしてください。", "notice"),
    !!info.devices.length && div("card", label("PAIRED"), div("list", info.devices.map((d) => row(d.name, d.address === info.address ? "使用中" : "", () => {
      AeroguApp.select(d.address, d.name);
      info = JSON.parse(AeroguApp.info()) as Info;
      Object.assign(s, { mismatches: null, repos: null, paths: null, layer: 0, key: 0, error: "", live: "off", loading: "", reading: false, progress: null, notice: "" });
      restore(); go({ at: "home" }); void reload();
    })))),
    p("ペアリング済みの機器が出ます。新しいキーボードは、先にスマホのBluetooth設定でペアリングしてください。", "note"),
    info.target && btn("リポジトリを選び直す", () => { setTarget(null); info.project = null; AeroguApp.save(info.address!, "project", "null"); restore(); go({ at: "home" }); void reload(); }),
  ],
  token() {
    const input = el("input", { type: "password", className: "field", placeholder: "github_pat_…", autocomplete: "off", spellcheck: false, "aria-label": "アクセスキー" }) as HTMLInputElement;
    return [
      back({ at: "home" }, "GitHubとつなぐ"),
      div("card", label("STEPS"),
      el("ol", null, ["下のボタンでGitHubを開く（権限と「期限なし」は入力済み）", "Repository access で「All repositories」を選ぶ。あとから増えるキーボードにもそのまま使えます", "一番下の「Generate token」を押し、出てきた文字をコピーする", "ここに戻って貼り、「保存」を押す"].map((t) => el("li", null, t))),
      btn("GitHubでアクセスキーを作る", () => AeroguApp.openUrl("https://github.com/settings/personal-access-tokens/new?name=aerogu+app&description=Keymap+edits+and+firmware+builds&expires_in=none&contents=write&actions=read")),
      input,
      s.error && p(s.error, "notice bad"),
      btn("保存", () => {
        const token = input.value.trim();
        if (!/^(github_pat_|ghp_)\w{20,}$/.test(token)) { s.error = "github_pat_ で始まる文字を貼ってください"; draw(); return; }
        AeroguApp.setToken(token); info.hasToken = true; s.error = "";
        go({ at: "home" }); void reload();
      }, "wide primary"),
      p("キーはこのスマホの中に暗号化して保存し、GitHub以外には送りません。", "note")),
    ];
  },
  keys() {
    if (!project) return needProject("キー");
    const layers = project.layers();
    s.layer = Math.min(s.layer, layers.length - 1);
    const base = new Project(project.base, info.target!.path).layers();
    const now = layers[s.layer].bindings, was = base[s.layer].bindings;
    const binding = now[s.key];
    const n = changes().length;
    const state = { off: "", connecting: "キーボードにつないでいます", on: "選ぶとすぐ試し打ちできます", failed: `試し打ちはできません：${s.liveNote}` }[s.live];
    return [
      top("Keymap", "キー", n > 0 && btn(`反映する（${n}）`, () => go({ at: "review" }), "primary")),
      div("seg", layers.map((l, i) => btn(l.name, () => { s.layer = i; draw(); }, "", { "aria-pressed": i === s.layer }))),
      div("case keys", board(compact(allKeys()), "", (i) => capView(now[i], `${now[i] !== was[i] ? "edited" : ""} ${i === s.key ? "on" : ""}`, i, () => { s.key = i; draw(); }), 3)),
      s.live === "failed"
        ? div("card-head", p(state, "notice"), btn("つなぎ直す", () => { s.live = "off"; void startLive(); }, "ghost"))
        : p(s.liveNote || state, s.liveNote ? "notice" : "note"),
      div("card",
        div("card-head", el("h2", null, say(binding), chip(place(s.key))), binding !== was[s.key] && btn("元に戻す", () => { if (edit(() => project!.setKey(s.layer, s.key, was[s.key]))) void tryKey(s.layer, s.key); }, "ghost")),
        s.error && p(s.error, "notice bad"),
        picker(binding, (b) => { if (edit(() => project!.setKey(s.layer, s.key, b))) void tryKey(s.layer, s.key); })),
    ];
  },
  combos() {
    if (!project) return needProject("コンボ");
    const combos = s.list === "コンボ";
    return [
      top(combos ? "Combos" : "Macros", s.list, btn("追加", () => { s.error = ""; go(combos ? { at: "combo", id: null, positions: [], binding: null } : { at: "macro", label: null, name: "", steps: [], pick: null }); }, "primary")),
      div("seg", (["コンボ", "マクロ"] as const).map((t) => btn(t, () => { s.list = t; draw(); }, "", { "aria-pressed": s.list === t }))),
      div("card", div("list", combos
        ? project.combos().map((c) => btn([div("caps names", c.positions.map((i) => el("span", null, keyLabel(i)))), el("span", null, say(c.binding))], () => { s.error = ""; go({ at: "combo", ...c }); }, "row"))
        : project.macros().map((m) => btn([el("span", { className: "names" }, m.label), el("span", null, macroText(m))], () => { s.error = ""; go({ at: "macro", label: m.label, name: m.label, steps: [...m.steps], pick: null }); }, "row")))),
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
      s.error && p(s.error, "notice bad"),
      btn("決める", () => { if (edit(() => project!.setCombo(c.id, c.positions, c.binding!))) go({ at: "combos" }); }, "wide primary", { disabled: !c.binding || c.positions.length < 2 }),
      c.id && btn("このコンボを消す", () => { if (edit(() => project!.removeCombo(c.id!))) go({ at: "combos" }); }),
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
      btn("決める", () => { if (edit(() => project!.setMacro(m.label, m.steps, m.name))) go({ at: "combos" }); }, "wide primary", { disabled: !m.steps.length }),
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
      gestures.length > 0 && div("card", label("GESTURES"), div("list", gestures.map((g) => row(names[g.pattern] ?? g.pattern, say(g.binding), () => go({ at: "gesture", pattern: g.pattern }))))),
      p("ボールの設定は、FWに反映すると効きます。", "note"),
    ];
  },
  gesture() {
    const { pattern } = s.screen as Extract<Screen, { at: "gesture" }>;
    const now = project!.gestures().find((g) => g.pattern === pattern)!.binding;
    return [back({ at: "ball" }, "ジェスチャー"), div("card", el("h2", null, say(now)), picker(now, (b) => edit(() => project!.setGesture(pattern, b)), true)), s.error && p(s.error, "notice bad")];
  },
  sleep() {
    const now = project!.get("sleep")!;
    return [
      back({ at: "home" }, "スリープ"),
      p("使わない時間が続くと、左右とも電源をほぼ切って電池を節約します。キーを押すと戻りますが、つながるまで数秒かかります。"),
      div("grid words", [0, 15, 30, 60, 120].map((n) => btn(n ? `${n}分` : "なし", () => edit(() => project!.set("sleep", n)), "", { "aria-pressed": n === now }))),
      p("変えると、左右両方にFWを書き込みます。", "note"),
    ];
  },
  stored() {
    const names = layerNames();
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
      div("card", label("CHANGES"), div("", list.map((c) => div("change", p(c.where, "note"), el("div", null, el("s", null, c.before), "→", el("b", null, c.after)))))),
      s.error && p(s.error, "notice bad"),
      div("stack",
        p(project!.needsBothHalves ? "左右両方に書き込みます。ケーブルは案内が出てからさしてください。" : "書き込みまで自動で進みます。ケーブルは案内が出てからさしてください。", "note"),
        btn(`${list.length}か所を反映する`, () => void publish(), "wide primary"),
        btn("変更を全部取り消す", () => { project = new Project(loaded!.files, info.target!.path); persist(); go({ at: "home" }); })),
    ];
  },
  history: () => [
    back({ at: "home" }, "前のFWに戻す"),
    p("キーボードに書き込むFWだけを選びます。GitHubの内容は変わりません。", "note"),
    s.error && p(s.error, "notice bad"),
    !s.runs && !s.error && p("読み込み中", "note"),
    !!s.runs?.length && div("card", label("BUILDS"), div("list", s.runs.map((r) => row(r.display_title, new Date(r.created_at).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }), () => ask(
      "このFWを書き込みますか？", r.display_title, "書き込む", () => { setJob({ commit: r.head_sha, run: r.id }); void run(download); }))))),
  ],
};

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
const STEPS = ["GitHubを書き換える", "FWを作る", "書き込みモードにする", "ケーブルをさして書き込む"];
function progressView(): Child[] {
  const g = s.progress!, sides = split(allKeys());
  const state = (i: number) => (g.done || i < g.step ? "done" : i === g.step ? "now" : "wait");
  const words = { done: ["済み", "ok"], now: ["作業中", "now"], wait: ["待ち", ""] } as Record<string, [string, string]>;
  const both = flashing.filter((f) => f.side);
  return [
    top("Firmware update", g.step >= 0 ? "FWに反映" : "お知らせ"),
    div("card",
      div("said", g.title),
      g.step === 3 && both.length === flashing.length && div("halves", both.map((f, i) => {
        const st = g.done || f.done ? "done" : both.findIndex((x) => !x.done) === i ? "now" : "wait";
        return div(`half ${st}`, div("half-head", el("span", { className: "label" }, `0${i + 1} · ${f.side!.toUpperCase()}`), chip(...words[st])), picture(sides[f.side!], st === "done" ? 100 : 0));
      })),
      !!g.detail && div("message", g.detail),
      g.step >= 0 && div("steps", STEPS.map((t, i) => div(state(i), el("span", { className: "label" }, `0${i + 1}`), el("span", { className: "names" }, t), chip(...words[state(i)]))))),
    g.choices && div("stack", g.choices.map((c) => btn(c.label, c.run, c.main ? "wide primary" : "wide"))),
  ];
}
/** The halves being written, for the pictures. */
let flashing: { file: string; side: "left" | "right" | null; done: boolean }[] = [];
const show = (step: number, title: string, detail = "") => { s.progress = { step, title, detail }; draw(); };
(window as any).__aeroguProgress = (text: string) => { if (s.progress) { s.progress.detail = text; draw(); } };
const finish = () => { s.progress = null; go({ at: "home" }); };

function ask(title: string, detail: string, yes: string, run: () => void) {
  s.progress = { step: -1, title, detail, choices: [{ label: yes, run, main: true }, { label: "やめる", run: () => { s.progress = null; draw(); } }] };
  draw();
}

let running = false;
async function run(work: () => Promise<void>) {
  if (running) return;
  running = true;
  stopLive();
  try { await work(); } catch (e) {
    const job = info.job;
    s.progress = {
      step: -1, title: "止まりました", detail: e instanceof FlowError ? e.message : `予期しないエラー: ${message(e)}`,
      choices: [...(job ? [{ label: job.flash?.length ? "書き込みからやり直す" : "続きからやり直す", main: true, run: () => void resume() }, { label: "あきらめる", run: () => { setJob(null); finish(); } }] : []), { label: "ホームに戻る", run: finish }],
    };
    draw();
  } finally { running = false; }
}

const publish = () => run(async () => {
  const list = changes(), p0 = project!, before = loaded!;
  show(0, "GitHubを書き換えています");
  const files = Object.fromEntries(p0.dirty.map((f) => [f, p0.files[f]]));
  const undoFiles = Object.fromEntries(p0.dirty.map((f) => [f, before.files[f]]));
  const done = await commitFiles(gh, info.target!, files, before.entries, commitMessage(list));
  setJob({ commit: done.commit, undo: { files: undoFiles, entries: done.entries }, both: p0.needsBothHalves });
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
    setJob({ commit, run: r.id, both: info.job!.both });
    return download();
  }
  if (undo) await commitFiles(gh, info.target!, undo.files, undo.entries, "aeroguアプリ: FWを作れなかった変更を戻す");
  setJob(null);
  throw new FlowError(undo ? "この変更ではFWを作れませんでした。GitHubは元に戻しました。キーボードも変わっていません。変更はアプリに残っているので、直して試せます。" : "FWを作れませんでした。");
}

async function download() {
  show(1, "FWをダウンロードしています");
  const t = info.target!;
  const artifact = await firmwareArtifact(gh, t.repo, info.job!.run!);
  const { files, error } = await call<{ files: string[]; error?: string }>("download", { repo: t.repo, artifact });
  if (error) throw new FlowError(error);
  const pick = (title: string, options: string[]) => new Promise<string>((resolve) => { s.progress = { step: 1, title, detail: "次からは自動で選びます。", choices: options.map((f) => ({ label: f, run: () => resolve(f) })) }; draw(); });
  const file = centralFile(files, t.file) ?? await pick("ボールのある側（スマホとつながる側）のFWを選んでください", selectable(files));
  const other = info.job!.both ? otherFile(files, file) ?? t.other ?? await pick("反対側のFWを選んでください", selectable(files).filter((f) => f !== file)) : t.other;
  setTarget({ ...t, file, other });
  setJob({ ...info.job, flash: info.job!.both ? [file, other!] : [file] });
  await flash();
}

const sideName = (file: string) => ({ left: "左手", right: "右手" })[sideOf(file)!] ?? "親機側";

/** Where the bootloader key is on one half, in words. */
function bootloaderKey(side: string): string {
  if (!project) return "";
  for (const l of project.layers()) for (const [i, b] of l.bindings.entries()) if (b === "&bootloader" && place(i).startsWith(side[0])) return `${l.name}層で${place(i)}のキーを押すか、`;
  return "";
}

async function flash(): Promise<void> {
  const [file, ...rest] = info.job!.flash!;
  if (!flashing.some((f) => f.file === file && !f.done)) flashing = info.job!.flash!.map((f) => ({ file: f, side: sideOf(f), done: false }));
  const side = sideName(file);
  show(2, `${side}を書き込みモードにしています`, "ケーブルはまだささないでください。");
  let entered = false;
  if (file === info.target!.file) {
    try {
      const transport = await connectNative();
      entered = await enterBootloader(transport);
      transport.abortController.abort();
    } catch { /* Not connected: the user does it by hand. */ }
  }
  if (!entered) await new Promise<void>((resolve) => {
    s.progress = {
      step: 2, title: `${side}を書き込みモードにしてください`, detail: `${bootloaderKey(side)}リセットボタンを素早く2回押します。${file === info.target!.file ? "ケーブルをさしていたら、抜いて「もう一度」を押すと自動で切り替わります。" : ""}`,
      choices: [{ label: "切り替えた", run: resolve, main: true }, ...(file === info.target!.file ? [{ label: "もう一度", run: () => { running = false; void run(flash); } }] : [])],
    };
    draw();
  });
  show(3, `${side}にケーブルをさしてください`, "スマホとつなぐと、自動で書き込みます。最初の1回だけ、ドライブの使用許可が出ます。");
  const result = await call<{ ok: boolean; message: string }>("flash", { file });
  if (!result.ok) throw new FlowError(result.message);
  flashing = flashing.map((f) => (f.file === file ? { ...f, done: true } : f));
  if (rest.length) {
    setJob({ ...info.job, flash: rest });
    await new Promise<void>((resolve) => { s.progress = { step: 3, title: `${side}は終わりました`, detail: `ケーブルを抜いてください。次は${sideName(rest[0])}です。`, choices: [{ label: "抜いた", run: resolve, main: true }] }; draw(); });
    return flash();
  }
  setJob(null);
  s.mismatches = null;
  s.progress = { step: 3, title: "終わりました", detail: "ケーブルを抜いて、変えたキーを押してみてください。", done: true, choices: [{ label: "ホームに戻る", run: finish, main: true }] };
  draw();
}

const resume = () => run(() => (info.job!.flash?.length ? flash() : info.job!.run ? download() : build()));

// --- start --------------------------------------------------------------------------
(window as any).__aeroguResume = () => {
  const now = JSON.parse(AeroguApp.info()) as Info;
  Object.assign(info, { permission: now.permission, bluetooth: now.bluetooth, devices: now.devices, slots: now.slots });
  if (s.progress) return;
  draw(); void entered();
};
(window as any).__aeroguPause = () => stopLive();
/** The phone's back gesture. False lets Android leave the app. */
(window as any).__aeroguBack = () => {
  if (s.progress) return true;
  if (s.screen.at === "home") return false;
  go({ at: PARENT[s.screen.at] ?? "home" } as Screen);
  return true;
};
try { restore(); } catch { project = null; loaded = null; }
draw(); void entered(); void reload();
