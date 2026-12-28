import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readHosts } from "../src/bootloader";
import { projectPaths } from "../src/flow";
import { BY_OS, outcome, type Hosts } from "../src/hosts";
import { Project } from "../src/model";
import { keyboard } from "./keyboard";

const K = "config/aerogu34.keymap", W = "config/west.yml", C = "config/aerogu34_right.conf";
const base = { [K]: readFileSync("test/boards/aerogu34/aerogu34.keymap", "utf8"), [W]: readFileSync("test/boards/aerogu34/west.yml", "utf8"), [C]: "CONFIG_ZMK_OS_DETECTION=y\n" };
const text = String;
const set = (command: number[], jis = Array(6).fill(0), osJis = [false, false, false], first = Array(6).fill(0), osFirst = [0, 0, 0]) => ({ command, jis, osJis, first, osFirst }) as Hosts;

test("the first setting adds the modules, the next only changes the values, and undoing removes all", () => {
  const p = new Project(base, K), before = p.layers();
  assert.equal(p.hostsProblem(), null);
  assert.equal(p.detectsOs, true);
  p.setHosts(set([2, 2, 0, 0, 0, 0], [0, 1, 2, 0, 0, 0], [false, true, false]));
  assert.deepEqual(p.dirty.sort(), [K, W].sort());
  assert.deepEqual(p.layers(), before);
  assert.equal(p.combos().length, new Project(base, K).combos().length);
  assert.ok(p.files[K].indexOf("aerogu_host.dtsi") > p.files[K].indexOf("<behaviors.dtsi>"));
  assert.match(p.files[W], /\n    - name: zmk-layout-shift\n      url: \S+\n      revision: [0-9a-f]{40}\n    - name: zmk-aerogu-host\n      url: \S+\n      revision: [0-9a-f]{40}\n/);
  assert.ok(p.files[W].endsWith(base[W].slice(base[W].indexOf("projects:") + 10)));
  assert.deepEqual(p.changes(text, text).map((c) => `${c.where} ${c.before}→${c.after}`), ["USB、CtrlとCommand そのまま→Macなら入れ替え", "1番、CtrlとCommand そのまま→Macなら入れ替え", "1番、配列 US→JIS", "2番、配列 US→OSに合わせる", "Mac・iPhoneのときの配列 US→JIS"]);
  const west = p.files[W];
  p.setHosts(set([2, 1, 0, 0, 0, 0]));
  assert.equal(p.files[W], west);
  assert.equal(p.files[K].match(/aerogu_host\.dtsi/g)!.length, 1);
  assert.deepEqual(p.hosts().command, [2, 1, 0, 0, 0, 0]);
  p.setHosts(set(Array(6).fill(0)));
  assert.deepEqual(p.dirty, []);
  assert.equal(p.needsBothHalves, false);
});

test("once in the firmware, turning everything off keeps the modules", () => {
  const p = new Project(base, K);
  p.setHosts(set(Array(6).fill(2)));
  const q = new Project({ ...p.files }, K);
  q.setHosts(set(Array(6).fill(0)));
  assert.deepEqual(q.dirty, [K]);
  assert.match(q.files[K], /command = <0 0 0 0 0 0>/);
  q.setHosts(set(Array(6).fill(2)));
  assert.deepEqual(q.dirty, []);
});

test("other edits stay when the setting is taken back", () => {
  const p = new Project(base, K);
  p.setKey(0, 11, "&kp TAB");
  const mine = p.files[K];
  p.setHosts(set(Array(6).fill(2)));
  p.setHosts(set(Array(6).fill(0)));
  assert.equal(p.files[K], mine);
});

test("keyboards that cannot have it say why", () => {
  assert.match(new Project({ [K]: base[K] }, K).hostsProblem()!, /west/);
  assert.match(new Project({ ...base, [K]: `#include <layout_shift.dtsi>\n${base[K]}` }, K).hostsProblem()!, /すでに/);
  assert.match(new Project({ ...base, [K]: base[K].replace("#include <behaviors.dtsi>", "") }, K).hostsProblem()!, /behaviors/);
  assert.deepEqual(projectPaths(["config/a.keymap", W, "other/west.yml"], "config/a.keymap"), ["config/a.keymap", W]);
});

test("the keyboard tells who is paired, connected and in use", async () => {
  const hosts = (await readHosts(keyboard(base[K]).t, 500))!;
  assert.deepEqual(hosts.map((h) => `${h.os} ${h.name}${h.paired ? "+" : ""}${h.connected ? "c" : ""}${h.active ? "*" : ""}`), [" ", "Android +c", "Mac Fold+c*", "Windows PC+c", " ", " "]);
  assert.match(hosts[1].address, /^AA:/);
});

test("Windows as US and a Mac as JIS, unless one of them says otherwise", () => {
  const h = set([0, 2, 2, 1, 0, 0], [2, 2, 2, 0, 1, 0], [false, true, false]);
  const o = (i: number, os: string) => { const r = outcome(h, i, os); return `${r.jis ? "JIS" : "US"}${r.swap ? " swap" : ""}`; };
  assert.deepEqual([o(1, "Windows"), o(1, "Mac"), o(2, "iPhone・iPad"), o(1, "Android"), o(0, "Linux"), o(0, "Mac"), o(1, ""), o(3, "Mac"), o(4, "Windows"), o(5, "Mac")],
    ["US", "JIS swap", "JIS swap", "US", "US", "JIS", "US", "US swap", "JIS", "US"]);
});

test("the module of 0.11.0 is brought up to date with the next change", () => {
  const p = new Project(base, K);
  p.setHosts(set([2, 0, 0, 0, 0, 0]));
  const old = { ...p.files, [K]: p.files[K].replace(/\n +os-jis = [^;]*;/, ""), [W]: p.files[W].replace(/(battery-android\n +revision: )\w+/, "$129d05cb9ac7463f87eb74d3996f2444796611d5f") };
  assert.doesNotMatch(old[K], /os-jis/);
  const q = new Project(old, K);
  assert.deepEqual(q.hosts().osJis, [false, false, false]);
  q.setHosts(set([2, 0, 0, 0, 0, 0], [2, 0, 0, 0, 0, 0], [true, false, false]));
  assert.equal(q.files[W], p.files[W]);
  assert.match(q.files[K], /os-jis = <1 0 0>;/);
});

test("a layer to start with, per connection or per system", () => {
  const p = new Project(base, K), zero = Array(6).fill(0);
  p.setHosts(set(zero, zero, undefined, [0, 3, BY_OS, 0, 0, 0], [0, 4, 0]));
  assert.match(p.files[K], /first-layer = <0 3 255 0 0 0>;\n    os-first-layer = <0 4 0>;/);
  assert.deepEqual([p.hosts().first, p.hosts().osFirst], [[0, 3, BY_OS, 0, 0, 0], [0, 4, 0]]);
  assert.deepEqual(p.changes(text, text).map((c) => `${c.where} ${c.before}→${c.after}`), ["Mac・iPhoneのときのはじめの層 Default→Cursor1", "1番、はじめの層 Default→Num1", "2番、はじめの層 Default→OSに合わせる"]);
  assert.match(p.layerProblem(4)!, /層に|はじめの層/);
  p.moveLayer(3, 1);
  assert.deepEqual([p.hosts().first, p.hosts().osFirst], [[0, 4, BY_OS, 0, 0, 0], [0, 3, 0]], "numbers follow the layer, 255 stays");
  p.moveLayer(4, -1);
  p.setHosts(set(zero));
  assert.deepEqual(p.dirty, []);
});
