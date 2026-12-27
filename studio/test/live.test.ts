import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import constants from "../src/constants.json";
import { guard } from "../src/guard";
import { Live } from "../src/live";
import { keyboard } from "./keyboard";

const C = constants as Record<string, number>;
const source = readFileSync("test/boards/aerogu34/aerogu34.keymap", "utf8");

test("a keyboard with the same keymap: no differences, and keys can be tried", async () => {
  const k = keyboard(source);
  k.id("WINDOWSIME"); // shown under its devicetree label
  const live = new Live(guard(k.t, () => assert.fail("refused")));
  assert.deepEqual(await live.load(source), []);
  assert.equal(await live.tryKey(2, 14, "&kp LC(A)", source), true);
  assert.equal(await live.tryKey(0, 1, "&windowsime", source), true); // used only inside a tap dance
});

test("a stored binding is reported; new macros cannot be tried; a locked keyboard says so", async () => {
  const k = keyboard(source);
  k.layers[0][1] = k.bind(k.id("kp"), [C.F13]);
  const live = new Live(guard(k.t, () => {}));
  assert.deepEqual(await live.load(source), [{ layer: 0, position: 1, source: "&kp W" }]);
  assert.equal(await live.tryKey(0, 1, "&app_macro_1", source), false);
  await assert.rejects(live.clearStored());
  const other = keyboard(source, true);
  const locked = new Live(guard(other.t, () => {}, true));
  await locked.load(source);
  await assert.rejects(locked.tryKey(0, 1, "&kp A", source), /ロック/);
  await locked.clearStored();
  assert.equal(other.log.at(-1), 304);
});
