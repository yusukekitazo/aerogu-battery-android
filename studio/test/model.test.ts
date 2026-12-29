import { typing } from "../src/picker";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { parse, walk } from "../src/dts";
import { projectPaths } from "../src/flow";
import { Project, setConf, type Files } from "../src/model";

const load = (name: string) => {
  const dir = `test/boards/${name}/`;
  const files: Files = Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(dir + f, "utf8")]));
  return new Project(files, readdirSync(dir).find((f) => f.endsWith(".keymap"))!);
};
const names = ["aerogu34", "aerogu38", "aerogu_cs", "mona2"];
const diff = (a: string, b: string) => {
  const x = a.split("\n"), y = b.split("\n");
  return { removed: x.filter((l) => !y.includes(l)), added: y.filter((l) => !x.includes(l)) };
};
const plain = (p: Project) => p.changes((n) => `#${n}`, (b) => b);

for (const name of names) {
  test(`${name}: reads everything and changes nothing by itself`, () => {
    const p = load(name);
    for (const [path, text] of Object.entries(p.base)) if (/\.(keymap|overlay|dtsi)$/.test(path)) for (const n of walk(parse(text))) assert.ok(n.close >= n.open);
    const count = p.layers()[0].bindings.length;
    assert.equal(p.keys(count).length, count);
    assert.ok(p.keys(count).some((k) => k.x > 5));
    p.combos(); p.macros(); p.gestures();
    assert.deepEqual(p.dirty, []);
    assert.deepEqual(plain(p), []);
  });

  test(`${name}: every setting it has can be changed and put back exactly`, () => {
    for (const key of ["cpi", "scroll", "mouseLayer", "mouseLayerTime", "inertia", "sleep"] as const) {
      const p = load(name);
      const old = p.get(key);
      if (old === undefined) continue;
      const next = key === "mouseLayer" || key === "inertia" ? 1 - old : old + 7;
      p.set(key, next);
      assert.equal(p.get(key), next, key);
      assert.equal(plain(p).length, 1, key);
      p.set(key, old);
      assert.equal(p.get(key), old);
      if (key !== "sleep") assert.deepEqual(p.dirty, [], key);
    }
  });

  test(`${name}: combos and macros`, () => {
    const p = load(name);
    const before = p.combos(), macros = p.macros();
    p.setCombo(null, [0, 9], "&kp LC(A)");
    assert.deepEqual(p.combos().slice(0, -1), before);
    assert.deepEqual({ ...p.combos().at(-1), id: "" }, { id: "", positions: [0, 9], binding: "&kp LC(A)" });
    assert.throws(() => p.setCombo(null, [9, 0], "&kp B"));
    assert.throws(() => p.setCombo(null, [1], "&kp B"));
    assert.throws(() => p.setCombo(null, [1, 2], "&kp B>; evil = <1"));
    const id = p.setMacro(null, ["&macro_press", "&kp LCTRL", "&macro_tap", "&kp C", "&macro_release", "&kp LCTRL"]);
    assert.equal(p.macros().length, macros.length + 1);
    p.setMacro(id, ["&kp A", "&macro_wait_time 200", "&kp B"]);
    assert.deepEqual(p.macros().find((m) => m.label === id)!.steps, ["&kp A", "&macro_wait_time 200", "&kp B"]);
    p.setKey(0, 3, `&${id}`);
    assert.throws(() => p.removeMacro(id));
    p.setKey(0, 3, load(name).layers()[0].bindings[3]);
    p.removeMacro(id);
    p.removeCombo(p.combos().at(-1)!.id);
    assert.deepEqual([p.combos(), p.macros()], [before, macros]);
    assert.deepEqual(plain(p), []);
  });

  test(`${name}: each combo and macro can be edited and removed alone`, () => {
    const n = load(name).combos().length;
    for (let i = 0; i < n; i++) {
      const p = load(name), all = p.combos();
      p.setCombo(all[i].id, all[i].positions, "&kp F20");
      assert.deepEqual(p.combos(), all.map((c, j) => (j === i ? { ...c, binding: "&kp F20" } : c)));
      p.removeCombo(all[i].id);
      assert.deepEqual(p.combos(), all.filter((_, j) => j !== i));
    }
    const m = load(name).macros();
    m.forEach((x, i) => {
      const p = load(name);
      p.setMacro(x.label, ["&kp F20"]);
      assert.deepEqual(p.macros(), m.map((y, j) => (j === i ? { ...y, steps: ["&kp F20"] } : y)));
    });
  });
}

test("aerogu34: known values", () => {
  const p = load("aerogu34");
  assert.deepEqual([p.get("cpi"), p.get("scroll"), p.get("mouseLayer"), p.get("mouseLayerTime"), p.get("inertia"), p.get("sleep")], [800, 4, 1, 1000, 1, 0]);
  assert.equal(p.combos().length, 8);
  assert.deepEqual(p.combos().find((c) => c.id === "scroll"), { id: "scroll", positions: [16, 17], binding: "&mo 5" });
  assert.equal(p.macros().length, 11);
  assert.deepEqual(p.gestures().map((g) => g.pattern), ["GESTURE_RIGHT", "GESTURE_LEFT", "GESTURE_UP", "GESTURE_DOWN"]);
  assert.ok(p.customBehaviors().includes("td_q_esc"));
  assert.equal(load("mona2").get("inertia"), undefined);
});

test("aerogu34: edits stay on their own lines", () => {
  const p = load("aerogu34");
  p.set("cpi", 1000); p.set("scroll", 6); p.set("mouseLayer", 0); p.set("inertia", 0); p.setGesture("GESTURE_UP", "&kp F5");
  const d = diff(p.base["aerogu34_right.overlay"], p.files["aerogu34_right.overlay"]);
  assert.deepEqual(d.added.map((s) => s.trim()), [
    "bindings = <&kp F5>;          /* Ctrl+Tab: next tab */", "scale     = <6>;", "/* aerogu-app-off: &zip_temp_layer 1 1000 */>;",
    "/* aerogu-app-off: &scroll_inertia_v */", "&zip_scroll_scaler 6 675>;", "res-cpi = <1000>;"]);
  assert.equal(d.removed.length, 6);
  p.set("mouseLayerTime", 1500); p.set("mouseLayer", 1);
  assert.match(p.files["aerogu34_right.overlay"], /&zip_temp_layer 1 1500>;/);
  assert.equal(p.needsBothHalves, false);
  p.set("sleep", 15);
  assert.equal(p.needsBothHalves, true);
  assert.deepEqual(p.dirty.sort(), ["aerogu34_left.conf", "aerogu34_right.conf", "aerogu34_right.overlay"]);
});

test("conf lines", () => {
  assert.equal(setConf("A=1\n#B\n", { CONFIG_X: "y" }), "A=1\n#B\nCONFIG_X=y\n");
  assert.equal(setConf("CONFIG_X=n\nA=1", { CONFIG_X: "y", CONFIG_Y: null }), "CONFIG_X=y\nA=1");
  assert.equal(setConf("CONFIG_X=n\nA=1\n", { CONFIG_X: null }), "A=1\n");
});

test("key places come from the keymap's .json when the shield has none", () => {
  const keymap = readFileSync("test/layouts/moNa2.keymap", "utf8"), json = readFileSync("test/layouts/moNa2.json", "utf8");
  const n = new Project({ "config/moNa2.keymap": keymap }, "config/moNa2.keymap").layers()[0].bindings.length;
  const keys = new Project({ "config/moNa2.keymap": keymap, "config/moNa2.json": json }, "config/moNa2.keymap").keys(n);
  assert.deepEqual([keys.length, keys[5].x, keys[5].y], [n, 8, 1]);
  assert.equal(new Project({ "config/moNa2.keymap": keymap, "config/moNa2.json": "{" }, "config/moNa2.keymap").keys(n).length, n);
  assert.deepEqual(projectPaths(["config/moNa2.keymap", "config/moNa2.json", "config/other.json"], "config/moNa2.keymap"), ["config/moNa2.keymap", "config/moNa2.json"]);
});

for (const name of ["aerogu34", "aerogu38", "aerogu_cs", "mona2"]) test(`${name}: double taps, hold timing, combo timing`, () => {
  const p = load(name), text = p.files[p.keymapPath], taps = p.tapDances(), holds = p.holdTaps();
  const id = p.setTapDance(null, ["&kp A", "&mt LEFT_CONTROL ESCAPE"], 180);
  assert.deepEqual(p.tapDances().filter((t) => t.label === id), [{ label: id, steps: ["&kp A", "&mt LEFT_CONTROL ESCAPE"], term: 180 }]);
  assert.equal(p.setTapDance(null, ["&kp A", "&mt LEFT_CONTROL ESCAPE"], 180), id, "the same one is not made twice");
  assert.ok(p.customBehaviors().includes(id));
  p.setKey(0, 0, `&${id}`);
  assert.throws(() => p.removeTapDance(id));
  assert.throws(() => p.setTapDance(id, ["&kp A", `&${id}`], 180));
  assert.throws(() => p.setTapDance(id, ["&kp A"], 180));
  assert.throws(() => p.setTapDance(id, ["&kp A", "&kp B>; evil = <1"], 180));
  p.setTapDance(id, ["&kp A", "&kp B", "&kp C"], 250);
  assert.deepEqual(p.tapDances().find((t) => t.label === id), { label: id, steps: ["&kp A", "&kp B", "&kp C"], term: 250 });
  p.setKey(0, 0, load(name).layers()[0].bindings[0]);
  p.removeTapDance(id);
  assert.deepEqual(p.tapDances(), taps);

  for (const h of holds) {
    const t = { term: 170, quick: 120, idle: 90, flavor: "balanced" };
    p.setHoldTap(h.label, t);
    assert.deepEqual(p.holdTaps(), holds.map((x) => (x.label === h.label ? { ...x, ...t } : x)));
    p.setHoldTap(h.label, h);
    assert.deepEqual(p.holdTaps(), holds);
  }
  assert.throws(() => p.setHoldTap("mt", { term: 170, quick: 0, idle: 0, flavor: 'x"; evil' }));
  assert.throws(() => p.setHoldTap("mt", { term: 1.5, quick: 0, idle: 0, flavor: "balanced" }));

  for (const c of p.combos()) {
    const was = p.comboTiming(c.id), t = { timeout: 70, idle: 40, layers: [0, 1], slow: true };
    p.setComboTiming(c.id, t);
    assert.deepEqual(p.comboTiming(c.id), t);
    p.setComboTiming(c.id, was);
    assert.deepEqual(p.comboTiming(c.id), was);
  }
  assert.deepEqual(p.changes(String, (b) => b), []);
  if (!text.includes("&mt {")) assert.ok(!p.files[p.keymapPath].includes("&mt {"), "an override that says nothing new is taken out");
  p.layers();
});

test("aerogu34: what is there is read, and every change is told", () => {
  const p = load("aerogu34");
  assert.deepEqual(p.tapDances().find((t) => t.label === "td_q_esc"), { label: "td_q_esc", steps: ["&kp Q", "&kp ESC"], term: 200 });
  assert.deepEqual(p.holdTaps().map((h) => [h.label, h.term, h.quick, h.idle, h.flavor]), [["mt", 200, 0, 0, "hold-preferred"], ["lt", 200, 0, 0, "tap-preferred"], ["gesture_l", 200, 150, 150, "tap-preferred"]]);
  p.setTapDance("td_q_esc", ["&kp Q", "&kp TAB"], 200);
  p.setHoldTap("lt", { term: 170, quick: 0, idle: 0, flavor: "balanced" });
  p.setComboTiming("scroll", { timeout: 80, idle: 150, layers: [0], slow: false });
  assert.deepEqual(p.changes(String, (b) => b).map((c) => c.where), ["ダブルタップ", "長押しの判定", "コンボ（16 + 17）の効き方"]);
  assert.equal(p.needsBothHalves, false);
});

for (const name of ["aerogu34", "aerogu38", "aerogu_cs", "mona2"]) test(`${name}: the ball's direction and fine tuning`, () => {
  const keys = ["cursorX", "cursorY", "swapXY", "scrollX", "scrollY", "rotation", "snap", "deadzone", "stroke", "typingGuard", "idle", "friction", "glide", "snapPush", "snapTime"] as const;
  const p = load(name);
  let n = 0;
  for (const k of keys) {
    const was = p.get(k);
    if (was === undefined) continue;
    n++;
    const others = () => keys.filter((x) => x !== k).map((x) => p.get(x));
    const before = others();
    for (const v of k === "rotation" ? [-10, 30] : k === "idle" ? [120] : k === "glide" ? [980] : k === "snap" ? [1, 2] : /X|Y/.test(k) ? [1 - was] : [40]) {
      p.set(k, v);
      assert.equal(p.get(k), v, k);
      assert.deepEqual(others(), before, `${k} changes nothing else`);
      assert.equal(p.changes(String, (b) => b).length, 1);
    }
    p.set(k, was);
    assert.equal(p.get(k), was);
    assert.deepEqual(p.changes(String, (b) => b), []);
  }
  if (name !== "mona2") { assert.equal(n, keys.length); assert.deepEqual(p.dirty, []); }
});

/** Bindings with the names of the layers in place of their numbers. */
const meaning = (p: Project) => { const l = p.layers(); return Object.fromEntries(l.map((x) => [x.name, x.bindings.map((b) => b.replace(/^(&(?:mo|to|tog|sl|lt|lt_to_layer_0)) (\d+)/, (_, h, n) => `${h} ${l[n]?.name}`))])); };

for (const name of ["aerogu34", "aerogu38", "aerogu_cs", "mona2"]) test(`${name}: layers are added, renamed and removed`, () => {
  const p = load(name), before = p.layers(), size = before[0].bindings.length;
  const at = p.addLayer("ゲーム");
  assert.equal(at, before.length);
  assert.deepEqual(p.layers().slice(0, -1), before, "the others stay as they are");
  assert.deepEqual(p.layers()[at], { name: "ゲーム", bindings: Array(size).fill("&trans") });
  assert.deepEqual(p.changes(String, (b) => b), [{ where: "層を追加", before: "なし", after: "ゲーム" }]);
  assert.throws(() => p.addLayer("ゲーム"));
  assert.throws(() => p.addLayer('x"; evil'));
  assert.throws(() => p.addLayer("  "));
  p.setKey(0, 0, `&mo ${at}`);
  assert.match(p.layerProblem(at)!, /この層へ移るキー/);
  p.setKey(0, 0, before[0].bindings[0]);
  p.renameLayer(at, "絵");
  assert.equal(p.layers()[at].name, "絵");
  p.removeLayer(at);
  assert.deepEqual(p.layers(), before);
  assert.deepEqual(p.changes(String, (b) => b), []);
  assert.ok(p.layerProblem(0));

  for (let i = 1; i < before.length; i++) {
    const q = load(name);
    // Take away what leads there, as the user would.
    q.layers().forEach((l, n) => l.bindings.forEach((b, k) => { if (n !== i && new RegExp(`^&\\w+ ${i}( |$)`).test(b) && !/^&(kp|mt|bt|mkp|gesture_l)/.test(b)) q.setKey(n, k, "&kp A"); }));
    for (const c of q.combos()) if (c.binding === `&mo ${i}`) q.setCombo(c.id, c.positions, "&kp A");
    if (q.layerProblem(i)) { assert.throws(() => q.removeLayer(i)); continue; }
    const was = meaning(q);
    delete was[before[i].name];
    const listed = q.changes(String, (b) => b).length;
    q.removeLayer(i);
    assert.deepEqual(meaning(q), was, `without ${before[i].name} every key still leads to the same layer`);
    const told = q.changes(String, (b) => b);
    assert.ok(told.some((c) => c.where === "層を削除" && c.before === before[i].name));
    assert.ok(told.length <= listed + 1, "changed numbers are not told as changes: " + JSON.stringify(told));
  }
});

test("aerogu34: the ball and the combos follow when a layer below them goes", () => {
  const p = load("aerogu34"), names = p.layers().map((l) => l.name);
  assert.match(p.layerProblem(1)!, /トラックボール/);
  assert.match(p.layerProblem(5)!, /トラックボール/);
  assert.match(p.layerProblem(6)!, /書き込みモード/);
  assert.match(p.layerProblem(2)!, /「Default」の層に/);
  p.setKey(0, 30, "&kp SPACE");
  p.setComboTiming("tab", { ...p.comboTiming("tab"), layers: [0, 2, 3] });
  p.removeLayer(2);
  assert.deepEqual(p.layers().map((l) => l.name), names.filter((_, i) => i !== 2));
  assert.deepEqual(p.combos().filter((c) => c.binding.startsWith("&mo")).map((c) => c.binding), ["&mo 5", "&mo 4"]);
  assert.deepEqual(p.comboTiming("tab").layers, [0, 2]);
  const o = p.files["aerogu34_right.overlay"];
  assert.match(o, /layer = <4>;/);
  assert.match(o, /layers = <4>;/);
  assert.match(o, /&zip_temp_layer 1 1000/);
  assert.equal(p.needsBothHalves, false);
  assert.deepEqual(p.changes(String, (b) => b).map((c) => c.where), ["層を削除", "Default、30", "コンボ（27 + 28）の効き方"]);
});

for (const name of ["aerogu34", "aerogu38", "aerogu_cs"]) test(`${name}: layers change places`, () => {
  const p = load(name), was = meaning(p), names = p.layers().map((l) => l.name), files = { ...p.files };
  assert.throws(() => p.moveLayer(0, 1));
  assert.throws(() => p.moveLayer(1, -1));
  assert.throws(() => p.moveLayer(names.length - 1, 1));
  for (let i = 1; i < names.length - 1; i++) {
    p.moveLayer(i, 1);
    assert.deepEqual(meaning(p), was, "every key still leads to the same layer");
    assert.deepEqual(p.changes(String, (b) => b).map((c) => c.where), ["層の順番"]);
    assert.equal(p.layersMoved, true);
    p.moveLayer(i + 1, -1);
    assert.deepEqual(p.files, files, "and back to the same text");
  }
  // Added below another one, with a key of its own, and something removed elsewhere.
  const at = p.addLayer("絵");
  p.moveLayer(at, -1);
  p.setKey(at - 1, 3, "&kp A");
  assert.deepEqual(p.changes(String, (b) => b).map((c) => c.where), ["層を追加", "層の順番", "絵、3"]);
  assert.deepEqual(Object.fromEntries(Object.entries(meaning(p)).filter(([n]) => n !== "絵")), was);
});

test("aerogu34: moving Mouse and Scroll takes the ball along", () => {
  const p = load("aerogu34");
  p.moveLayer(5, 1);
  p.moveLayer(1, 1);
  const o = p.files["aerogu34_right.overlay"];
  assert.match(o, /layer = <6>;/);
  assert.match(o, /layers = <6>;/);
  assert.match(o, /&zip_temp_layer 2 1000/);
});

test("macros: text, speed, and room for long ones", () => {
  assert.deepEqual(typing("aB 1!"), ["&kp A", "&kp LS(B)", "&kp SPACE", "&kp NUMBER_1", "&kp EXCLAMATION"]);
  assert.throws(() => typing("あ"));
  const all = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("");
  assert.equal(typing(all).length, 95);
  const p = load("aerogu34"), conf = "aerogu34_right.conf";
  const id = p.setMacro(null, typing("hello"));
  assert.ok(!p.dirty.includes(conf));
  p.setMacroTiming(id, { wait: 40, tap: 20 });
  assert.deepEqual(p.macroTiming(id), { wait: 40, tap: 20 });
  assert.deepEqual(p.macros().find((m) => m.label === id)!.steps, typing("hello"));
  p.setMacro(id, typing(all));
  assert.match(p.files[conf], /^CONFIG_ZMK_BEHAVIORS_QUEUE_SIZE=256$/m);
  assert.deepEqual(p.dirty.sort(), ["aerogu34.keymap", conf]);
  assert.throws(() => p.setMacro(id, Array(300).fill("&kp A")));
});

test("a binding brings the header its names come from", () => {
  const p = load("aerogu34"), before = p.layers();
  assert.ok(!p.files["aerogu34.keymap"].includes("outputs.h"));
  p.setKey(0, 0, "&out OUT_USB");
  assert.equal(p.files["aerogu34.keymap"].match(/#include <dt-bindings\/zmk\/outputs\.h>\n/g)!.length, 1);
  p.setKey(0, 1, "&out OUT_BLE");
  assert.equal(p.files["aerogu34.keymap"].match(/outputs\.h/g)!.length, 1);
  assert.deepEqual(p.layers()[0].bindings.slice(2), before[0].bindings.slice(2));
  p.setGesture("GESTURE_UP", "&out OUT_TOG");
  assert.match(p.files["aerogu34_right.overlay"], /outputs\.h/);
});
