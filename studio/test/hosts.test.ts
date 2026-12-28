import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readHostOs } from "../src/bootloader";
import { projectPaths } from "../src/flow";
import { Project } from "../src/model";
import { keyboard } from "./keyboard";

const K = "config/aerogu34.keymap", W = "config/west.yml", C = "config/aerogu34_right.conf";
const base = { [K]: readFileSync("test/boards/aerogu34/aerogu34.keymap", "utf8"), [W]: readFileSync("test/boards/aerogu34/west.yml", "utf8"), [C]: "CONFIG_ZMK_OS_DETECTION=y\n" };
const text = String;

test("the first setting adds the modules, the next only changes the values, and undoing removes all", () => {
  const p = new Project(base, K), before = p.layers();
  assert.equal(p.hostsProblem(), null);
  assert.equal(p.detectsOs, true);
  p.setHosts({ command: [2, 2, 0, 0, 0, 0], jis: [false, true, false, false, false, false] });
  assert.deepEqual(p.dirty.sort(), [K, W].sort());
  assert.deepEqual(p.layers(), before);
  assert.equal(p.combos().length, new Project(base, K).combos().length);
  assert.ok(p.files[K].indexOf("aerogu_host.dtsi") > p.files[K].indexOf("<behaviors.dtsi>"));
  assert.match(p.files[W], /\n    - name: zmk-layout-shift\n      url: \S+\n      revision: [0-9a-f]{40}\n    - name: zmk-aerogu-host\n      url: \S+\n      revision: [0-9a-f]{40}\n/);
  assert.ok(p.files[W].endsWith(base[W].slice(base[W].indexOf("projects:") + 10)));
  assert.deepEqual(p.changes(text, text).map((c) => `${c.where} ${c.before}→${c.after}`), ["USB、CtrlとCommand そのまま→自動", "Bluetooth 1、CtrlとCommand そのまま→自動", "Bluetooth 1、相手の配列 US→JIS"]);
  const west = p.files[W];
  p.setHosts({ command: [2, 1, 0, 0, 0, 0], jis: Array(6).fill(false) });
  assert.equal(p.files[W], west);
  assert.equal(p.files[K].match(/aerogu_host\.dtsi/g)!.length, 1);
  assert.deepEqual(p.hosts().command, [2, 1, 0, 0, 0, 0]);
  p.setHosts({ command: Array(6).fill(0), jis: Array(6).fill(false) });
  assert.deepEqual(p.dirty, []);
  assert.equal(p.needsBothHalves, false);
});

test("once in the firmware, turning everything off keeps the modules", () => {
  const p = new Project(base, K);
  p.setHosts({ command: Array(6).fill(2), jis: Array(6).fill(false) });
  const q = new Project({ ...p.files }, K);
  q.setHosts({ command: Array(6).fill(0), jis: Array(6).fill(false) });
  assert.deepEqual(q.dirty, [K]);
  assert.match(q.files[K], /command = <0 0 0 0 0 0>/);
  q.setHosts({ command: Array(6).fill(2), jis: Array(6).fill(false) });
  assert.deepEqual(q.dirty, []);
});

test("other edits stay when the setting is taken back", () => {
  const p = new Project(base, K);
  p.setKey(0, 11, "&kp TAB");
  const mine = p.files[K];
  p.setHosts({ command: Array(6).fill(2), jis: Array(6).fill(false) });
  p.setHosts({ command: Array(6).fill(0), jis: Array(6).fill(false) });
  assert.equal(p.files[K], mine);
});

test("keyboards that cannot have it say why", () => {
  assert.match(new Project({ [K]: base[K] }, K).hostsProblem()!, /west/);
  assert.match(new Project({ ...base, [K]: `#include <layout_shift.dtsi>\n${base[K]}` }, K).hostsProblem()!, /すでに/);
  assert.match(new Project({ ...base, [K]: base[K].replace("#include <behaviors.dtsi>", "") }, K).hostsProblem()!, /behaviors/);
  assert.deepEqual(projectPaths(["config/a.keymap", W, "other/west.yml"], "config/a.keymap"), ["config/a.keymap", W]);
});

test("the keyboard tells which system is on each connection", async () => {
  const hosts = await readHostOs(keyboard(base[K]).t, 500);
  assert.deepEqual(hosts!.map((h) => `${h.os}${h.paired ? "+" : ""}${h.active ? "*" : ""}`), ["", "Android+", "Mac+*", "", "", ""]);
});
