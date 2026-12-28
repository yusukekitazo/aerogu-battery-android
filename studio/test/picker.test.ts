import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import constants from "../src/constants.json";
import { cells, parseBindings } from "../src/keymap";
import { Project } from "../src/model";
import { cap, describe, groups, holdChoices, ownOf, readKey, writeKey } from "../src/picker";

const project = (n: string) => new Project(Object.fromEntries(readdirSync(`test/boards/${n}`).map((f) => [f, readFileSync(`test/boards/${n}/${f}`, "utf8")])), `${n}.keymap`);
const value = (b: string) => cells(parseBindings(b, 0, b.length)[0], {});

for (const n of ["aerogu34", "aerogu38", "aerogu_cs", "mona2"]) test(`${n}: everything offered can be written, and existing keys survive the editor`, () => {
  const p = project(n), layers = p.layers();
  const names = layers.map((l) => l.name);
  for (const g of groups(p)) for (const { binding, label } of g.items) {
    assert.ok(label, binding);
    assert.ok(value(binding).every((v) => v !== null), binding);
    p.setKey(0, 0, binding);
    assert.equal(p.layers()[0].bindings[0], binding);
  }
  for (const b of layers.flatMap((l) => l.bindings)) {
    const k = readKey(b);
    if (k) assert.deepEqual(value(writeKey(k)), value(b), b);
    assert.ok(describe(b, names).length > 0);
    cap(b, names);
  }
  for (const { hold } of holdChoices(names)) assert.ok(value(writeKey({ key: "A", mods: ["LC", "LS"], hold })).every((v) => v !== null));
});

test("the keyboard's own keys are named after what they do", () => {
  const p = project("aerogu34"), layers = p.layers().map((l) => l.name), own = ownOf(p);
  assert.equal(describe("&td_q_esc", layers, own), "Q、2回でEsc");
  assert.deepEqual(cap("&td_q_esc", layers, own), { main: "Q", sub: "Esc" });
  assert.equal(describe("&gesture_l 0 L", layers, own), "L、長押しでジェスチャー");
  assert.deepEqual(cap("&gesture_l 0 L", layers, own), { main: "L", sub: "動作" });
  assert.equal(groups(p).find((g) => g.name === "ダブルタップ")!.items.length, 2);
});

test("wording", () => {
  const layers = ["Default", "Mouse", "Mark1"];
  assert.equal(describe("&lt 2 SPACE", layers), "Space、長押しでMark1");
  assert.equal(describe("&kp LC(LS(TAB))", layers), "Ctrl+Shift+Tab");
  assert.equal(describe("&kp C_BRI_INC", layers), "明るく");
  assert.deepEqual(cap("&mt RIGHT_SHIFT MINUS", layers), { main: "-", sub: "Shift" });
  assert.equal(writeKey({ key: "TAB", mods: ["LS", "LC"], hold: null }), "&kp LC(LS(TAB))");
  assert.equal((constants as Record<string, number>).K_CONTEXT_MENU > 0, true);
});
