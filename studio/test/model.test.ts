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
