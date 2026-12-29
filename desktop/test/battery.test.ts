// The cases of BatteryStateTest.kt and BatteryLabelTest.kt: both apps must judge the same.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isLow, isUnstable, labels, merge, record, sentence, type Slot, valueText } from "../src/battery";
import { face } from "../src/face";

const minute = 60_000;
type Read = [number, number | null, number | null];
const run = (...reads: Read[]) => reads.reduce<Slot[]>((s, [t, l, r]) => merge(s, [["R", r], ["L", l]], t), []);
const text = (s: Slot[]) => s.map((x) => `${x.label} ${valueText(x)}`);

test("left comes first", () => assert.deepEqual(text(run([0, 85, 72])), ["L 85%", "R 72%"]));
test("swinging readings show the middle", () => {
  const s = run([0, 89, 80], [minute, 89, 44], [minute + 23_000, 89, 41], [minute + 35_000, 90, 84]);
  assert.deepEqual(text(s), ["L 90%", "R 約80%"]);
  assert.equal(text([0, 1].reduce((x, i) => merge(x, [["L", 90], ["R", 82]], (10 + i) * minute), s))[1], "R 82%");
});
test("one step is a cable and not unstable", () => assert.equal(text(run([0, 89, 70], [minute, 89, 95], [2 * minute, 89, 95]))[1], "R 95%"));
test("zero after a restart keeps the old value unless it lasts", () => {
  const s = run([0, 89, 72], [minute, 89, 0]);
  assert.equal(text(s)[1], "R 72%"); assert.equal(s[1].fresh, false);
  assert.equal(isUnstable(run([0, 89, 72], [minute, 89, 0], [2 * minute, 89, 71])[1]), false);
  assert.equal(text(run([0, 89, 72], [minute, 89, 0], [5 * minute, 89, 0]))[1], "R 0%");
  assert.equal(text(run([0, 89, 0]))[1], "R --");
  assert.equal(text(run([0, 89, 5], [minute, 89, 0]))[1], "R 0%");
});
test("low from twenty percent", () => {
  assert.deepEqual(run([0, 20, 21]).map(isLow), [true, false]);
  assert.equal(isLow(run([0, 89, 84], [minute, 89, 5], [2 * minute, 89, 80])[1]), false);
});
test("old samples leave the window", () => assert.equal(text(run([0, 89, 40], [31 * minute, 88, 84]))[1], "R 84%"));
test("left zero means disconnected", () => {
  assert.equal(isUnstable(run([0, 89, 72], [minute, 0, 72], [2 * minute, 89, 72])[0]), false);
  assert.equal(text(run([0, 89, 72], [minute, 0, 72]))[0], "L --");
});
test("failure keeps old values but marks them", () => {
  const before = run([0, 89, 72]), after = merge(before, [], minute);
  assert.deepEqual(text(after), text(before)); assert.ok(after.every((s) => !s.fresh)); assert.equal(after[0].timeMs, 0);
  const half = run([0, 89, 72], [minute, 88, null]);
  assert.equal(text(half)[1], "R 72%"); assert.deepEqual(half.map((s) => s.fresh), [true, false]);
});
test("an interrupted read keeps left and right", () => {
  const before = run([0, 89, 72]);
  const partial = [{ described: false, description: null, percent: 72 }, { described: true, description: null, percent: null }];
  for (const error of ["時間切れ", null]) assert.deepEqual(record(before, partial, error, 40 * minute).map((s) => [s.label, s.percent, s.fresh]), [["L", 89, false], ["R", 72, false]]);
  assert.deepEqual(text(record([], [partial[0], { described: true, description: "Peripheral 0", percent: 80 }], null, 0)), ["L 80%", "R 72%"]);
  assert.deepEqual(text(record(before, [{ described: false, description: null, percent: 50 }], null, 0)), ["1 50%"]);
});
test("which half is which", () => {
  assert.deepEqual(labels([null, "Peripheral 0"]), ["R", "L"]);
  assert.deepEqual(labels(["Peripheral 0", null]), ["L", "R"]);
  assert.deepEqual(labels([null, null]), ["1", "2"]);
  assert.deepEqual(labels(["Peripheral 0", "Peripheral 1"]), ["1", "2"]);
  assert.deepEqual(labels([null]), ["1"]);
});
test("one line for the tray", () => {
  assert.equal(sentence(run([0, 89, null])), "左 89%　右 --");
  assert.equal(sentence(merge([], [["1", 61]], 0)), "61%");
  assert.equal(sentence([]), "");
});
test("the icon has the asked size and fills with the battery", () => {
  const inked = (b: Buffer) => b.filter((_, i) => i % 4 === 3 && b[i] > 0).length;
  for (const size of [16, 20, 24, 32, 48]) {
    const at = (l: number) => inked(face(run([0, l, 50]), size, "light"));
    assert.equal(face([], size, "template").length, size * size * 4);
    assert.ok(at(10) < at(60) && at(60) < at(100), `${size}`);
  }
});
