import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import constants from "../src/constants.json";
import { keyText, parseKeymap, planEdits, type DeviceBinding, type DeviceKeymap } from "../src/keymap";

const dir = "test/keymaps/";
const C = constants as Record<string, number>;
const DISPLAY: Record<string, string> = {
  kp: "Key Press", mo: "Momentary Layer", trans: "Transparent", none: "None", mt: "Mod-Tap", lt: "Layer-Tap",
  tog: "Toggle Layer", to: "To Layer", sk: "Sticky Key", bt: "Bluetooth", mkp: "Mouse Key Press",
  studio_unlock: "Studio Unlock", bootloader: "Bootloader", caps_word: "Caps Word",
};

/** Builds what a keyboard flashed with this source would report (independent evaluator). */
function deviceFor(source: string): DeviceKeymap {
  const ids = new Map<string, number>();
  const id = (label: string) => ids.get(label) ?? (ids.set(label, 40 + ids.size * 3), ids.get(label)!);
  const defines = Object.fromEntries([...source.matchAll(/^#define (\w+) (\d+)/gm)].map((m) => [m[1], Number(m[2])]));
  const js = Object.fromEntries(Object.entries({ LC: 1, LS: 2, LA: 4, LG: 8, RC: 16, RS: 32, RA: 64, RG: 128 }).map(([k, m]) => [k, (x: number) => ((m << 24) | x) >>> 0]));
  const scope = { ...C, ...js, ...defines };
  const value = (t: string) => new Function("s", `with(s){return (${t})>>>0}`)(scope) as number;
  for (const label of Object.keys(DISPLAY)) id(label);
  const layers = parseKeymap(source).map((l, i) => {
    const def = l.bindings.map((b): DeviceBinding => {
      const cells = b.params.flatMap((p) => (p === "BT_CLR" ? [0, 0] : p === "BT_CLR_ALL" ? [4, 0] : p === "BT_NXT" ? [1, 0] : p === "BT_PRV" ? [2, 0] : p === "BT_SEL" ? [3] : [value(p)]));
      return { b: id(b.label), p1: cells[0] ?? 0, p2: cells[1] ?? 0 };
    });
    return { id: i, name: l.name, def, cur: def.map((d) => ({ ...d })) };
  });
  return { device: "test", layers, behaviors: [...ids].map(([label, n]) => ({ id: n, name: DISPLAY[label] ?? `custom_${n}` })) };
}

for (const file of readdirSync(dir)) {
  const source = readFileSync(dir + file, "utf8");
  test(`${file}: parses, agrees with its own firmware, no edit changes nothing`, () => {
    const layers = parseKeymap(source);
    assert.ok(layers.length >= 4);
    assert.equal(new Set(layers.map((l) => l.bindings.length)).size, 1);
    const plan = planEdits(source, deviceFor(source));
    assert.deepEqual([plan.problems, plan.mismatches, plan.changes], [[], [], []]);
    assert.equal(plan.text, source);
  });

  test(`${file}: every key replaced by every other key's binding round-trips`, () => {
    const device = deviceFor(source);
    const all = device.layers.flatMap((l) => l.def);
    device.layers.forEach((l, i) => { l.cur = l.def.map((_, p) => ({ ...all[(i * 37 + p * 11 + 5) % all.length] })); });
    const plan = planEdits(source, device);
    assert.deepEqual(plan.problems, []);
    assert.ok(plan.changes.length > 20);
    const rebuilt = parseKeymap(plan.text);
    const again = deviceFor(source); // same behavior ids
    const labelOf = new Map(parseKeymap(source).flatMap((l, i) => l.bindings.map((b, p) => [again.layers[i].def[p].b, b.label] as const)));
    device.layers.forEach((l, i) => l.cur.forEach((c, p) => assert.equal(rebuilt[i].bindings[p].label, labelOf.get(c.b))));
    // The firmware built from the result holds exactly the wanted keymap.
    const after = { ...device, layers: device.layers.map((l) => ({ ...l, def: l.cur })) };
    const check = planEdits(plan.text, after);
    assert.deepEqual([check.problems, check.mismatches, check.changes], [[], [], []]);
    // Nothing outside the keymap node moved.
    const head = source.search(/\bkeymap\s*\{\s*compatible/);
    assert.equal(plan.text.slice(0, head), source.slice(0, head));
  });
}

const source34 = readFileSync(dir + "aerogu34.keymap", "utf8");

test("one new key changes exactly one line", () => {
  const device = deviceFor(source34);
  const kp = device.behaviors.find((b) => b.name === "Key Press")!.id;
  device.layers[0].cur[1] = { b: kp, p1: C.F13, p2: 0 };
  device.layers[0].unsaved = [1];
  const plan = planEdits(source34, device);
  assert.deepEqual(plan.changes, [{ layer: 0, layerName: "Default", position: 1, before: "&kp W", after: "&kp F13", unsaved: true, blocked: false }]);
  const a = source34.split("\n"), b = plan.text.split("\n");
  assert.equal(a.length, b.length);
  const lines = a.map((l, i) => [l, b[i]]).filter(([x, y]) => x !== y);
  assert.equal(lines.length, 1);
  assert.equal(lines[0][0].length, lines[0][1].length);
  assert.equal(lines[0][1], lines[0][0].replace("&kp W  ", "&kp F13"));
});

test("behaviors not used anywhere yet are spelled with ZMK's names", () => {
  const device = deviceFor(source34);
  const id = (n: string) => device.behaviors.find((b) => b.name === n)!.id;
  const set = (p: number, b: string, p1 = 0, p2 = 0) => { device.layers[0].cur[p] = { b: id(b), p1, p2 }; };
  set(0, "Sticky Key", C.LEFT_SHIFT); set(1, "Caps Word"); set(2, "Bluetooth", 1, 0); set(3, "Bluetooth", 5, 2);
  set(4, "Mouse Key Press", 8); set(5, "Key Press", ((0x05 << 24) | C.DELETE) >>> 0); set(6, "Mod-Tap", C.LEFT_CONTROL, C.F);
  assert.deepEqual(planEdits(source34, device).changes.map((c) => c.after), [
    "&sk LEFT_SHIFT", "&caps_word", "&bt BT_NXT", "&bt BT_DISC 2", "&mkp MB4", "&kp LC(LA(DELETE))", "&mt LCTRL F",
  ]);
});

test("a repository that differs from the firmware is reported", () => {
  const device = deviceFor(source34);
  const plan = planEdits(source34.replace("&kp E  ", "&kp X  "), device);
  assert.deepEqual(plan.mismatches, [{ layer: 0, position: 2, source: "&kp X" }]);
  assert.deepEqual(plan.changes, []);
});

test("nothing is written when a behavior is unknown or key counts differ", () => {
  const device = deviceFor(source34);
  device.behaviors.push({ id: 999, name: "mystery" });
  device.layers[0].cur[3] = { b: 999, p1: 0, p2: 0 };
  const plan = planEdits(source34, device);
  assert.equal(plan.problems.length, 1);
  assert.equal(plan.text, source34);
  const short = deviceFor(source34);
  short.layers[2].def.pop(); short.layers[2].cur.pop();
  assert.equal(planEdits(source34, short).problems.length, 1);
});

test("key names", () => {
  assert.equal(keyText(C.A), "A");
  assert.equal(keyText(C.EXCLAMATION), "EXCLAMATION");
  assert.equal(keyText(((0x08 << 24) | C.P) >>> 0), "LG(P)");
});
