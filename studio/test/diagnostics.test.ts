import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { preferUsb, readConnections, selectHost, Silent } from "../src/bootloader";
import { bounced, clearIncidents, openSwitches, readHealth, resetText, sinceStart } from "../src/diagnostics";
import { keyboard } from "./keyboard";

const source = readFileSync("test/boards/aerogu34/aerogu34.keymap", "utf8");

test("device and crash log, the left half through the right one", async () => {
  const h = (await readHealth(keyboard(source).t, 500))!;
  assert.deepEqual(h.device, { version: "a7e3ff5", zmk: "e5c9b69", zephyr: "", built: "2026-12-19T03:00:00Z", board: "", id: "DE12", flashKb: 1024, ramKb: 256, uptimeMs: 3_723_000, resets: ["ソフトウェアによる再起動", "見張りタイマー（固まった）"], failed: ["trackball@0"] });
  assert.deepEqual(h.incidents.right!.map((i) => [i.id, i.kind, i.uptimeS, i.detail]), [
    [3, "reset", 2, "電圧の低下"], [2, "fatal", 4000, "input 理由4 pc=0x27abc lr=0x27def"], [1, "freeze", 60, "system"]]);
  assert.deepEqual(h.incidents.left, [], "an empty log is not a missing one");
  assert.equal(resetText(0).length, 0);
  assert.deepEqual(h.stacks, [{ name: "main", size: 1000, used: 950 }, { name: "idle", size: 320, used: 80 }]);
});

test("the moment of a crash is told to the second", () => {
  assert.deepEqual([0, 35, 60, 310, 4000, 7200].map(sinceStart), ["0秒", "35秒", "60秒（1分0秒）", "310秒（5分10秒）", "4000秒（1時間6分40秒）", "7200秒（2時間0分0秒）"]);
});

test("a left half that does not answer is told apart", async () => {
  const k = keyboard(source);
  k.state.left = false;
  const h = (await readHealth(k.t, 300))!;
  assert.equal(h.incidents.right!.length, 3);
  assert.equal(h.incidents.left, null);
});

test("key presses are counted over several pages", async () => {
  const k = keyboard(source);
  k.state.counts.set(33, [7, 1, 0, 0, 0]);
  const read = (await openSwitches(k.t, 34, 500))!;
  const a = (await read())!;
  assert.equal(a.length, 34);
  assert.deepEqual([a[0].presses, a[1].presses, a[2].presses, a[33].presses], [40, 12, 0, 7]);
  assert.deepEqual([a[0], a[1], a[33]].map(bounced), [3, 0, 1], "50 ms is a fast finger");
  k.state.counts.set(2, [1, 0, 0, 0, 0]);
  assert.equal((await read())![2].presses, 1);
});

test("switching to another device, and USB or Bluetooth first", async () => {
  const k = keyboard(source);
  assert.equal((await readConnections(k.t, 500))!.usbFirst, true);
  const next = () => { const n = keyboard(source); Object.assign(n.state, k.state); return n; };
  const a = next();
  assert.equal(await selectHost(a.t, 2), true);
  assert.equal(a.state.active, 2);
  const zero = next();
  assert.equal(await selectHost(zero.t, 0), true);
  assert.equal(zero.state.active, 0);
  const b = next();
  assert.equal(await preferUsb(b.t, false), true);
  assert.equal(b.state.usbFirst, false);
  assert.deepEqual([k, a, b, zero].map((x) => x.unpaired), [[], [], [], []], "never removes a pairing");
});

test("the crash log is cleared only on its own request", async () => {
  const k = keyboard(source);
  assert.equal(await clearIncidents(k.t), true);
  assert.equal(k.state.cleared, true);
  assert.deepEqual(k.unpaired, []);
});

test("no answer at all is told apart from firmware without the modules", async () => {
  const mute = () => { const c = new AbortController(); return { label: "x", abortController: c, readable: new ReadableStream<Uint8Array>(), writable: new WritableStream<Uint8Array>() }; };
  await assert.rejects(readHealth(mute(), 50), Silent);
  await assert.rejects(readConnections(mute(), 50), Silent);
});
