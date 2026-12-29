import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { COLORS, ICONS, lookText, toHex, toHsl } from "../src/look";

test("colors survive the way to the sliders and back", () => {
  assert.deepEqual([toHex([0, 100, 50]), toHex([120, 100, 50]), toHex([240, 100, 50]), toHex([30, 0, 100])], ["#ff0000", "#00ff00", "#0000ff", "#ffffff"]);
  const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  for (const [name, color] of COLORS) {
    if (!color) continue;
    const back = parts(toHex(toHsl(color)));
    parts(color).forEach((n, i) => assert.ok(Math.abs(n - back[i]) <= 4, `${name} ${color} ${back}`));
  }
  assert.equal(lookText({ color: "", clear: 0 }), "装甲");
  assert.equal(lookText({ color: "#123456", clear: 40 }), "好きな色、40%透ける");
});

test("every icon has its entry in the app, and only the first is on", () => {
  const manifest = readFileSync("../app/src/main/AndroidManifest.xml", "utf8"), kotlin = readFileSync("../app/src/main/java/jp/aerogu/battery/AppIcon.kt", "utf8");
  const entries = [...kotlin.matchAll(/"(\w+)" to "(\w+)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(entries.map(([id]) => id), ICONS.map(([id]) => id));
  assert.equal(entries[0][1], "MainActivity", "the entry of the versions before: the icon on the home screen stays");
  const aliases = [...manifest.matchAll(/<activity-alias[\s\S]*?<\/activity-alias>/g)].map((m) => m[0]);
  assert.deepEqual(aliases.map((a) => [/name="\.(\w+)"/.exec(a)![1], /enabled="(\w+)"/.exec(a)![1]]), entries.map(([, name], i) => [name, String(i === 0)]));
  aliases.forEach((a) => assert.match(a, /category\.LAUNCHER/));
});
