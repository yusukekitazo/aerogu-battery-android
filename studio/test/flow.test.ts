import assert from "node:assert/strict";
import test from "node:test";
import { centralFile, commit, firmwareArtifact, FlowError, latestGoodRun, listKeymaps, listRepos, loadSource, selectable, waitForBuild, type Github } from "../src/flow";

const ok = (o: unknown) => ({ status: 200, body: JSON.stringify(o) });
const repo = { full_name: "y/zmk-keyboard-aerogu34", default_branch: "main" };
const target = { repo: repo.full_name, branch: "main", path: "config/aerogu34.keymap" };

test("repository and keymap are found from the keyboard's name", async () => {
  const gh: Github = async (_, path) => path.startsWith("/user/repos")
    ? ok(["zmk-keyboard-aerogu34", "zmk-keyboard-aerogu38", "zmk-keyboard-aerogu-cs", "zmk-feature-web-firmware-updater", "aerogu-battery-android"].map((n) => ({ full_name: "y/" + n, default_branch: "main", archived: false })))
    : ok({ tree: [{ path: "config/aerogu34.keymap", type: "blob" }, { path: "boards/x/aerogu34.keymap", type: "blob" }] });
  assert.equal((await listRepos(gh, "Aerogu34")).match?.full_name, "y/zmk-keyboard-aerogu34");
  assert.equal((await listRepos(gh, "Aerogu CS")).match?.full_name, "y/zmk-keyboard-aerogu-cs");
  const none = await listRepos(gh, "Newboard");
  assert.equal(none.match, null);
  assert.equal(none.repos.length, 3);
  assert.equal((await listKeymaps(gh, repo, "Aerogu34")).match, "config/aerogu34.keymap");
});

test("the file survives a round trip byte for byte, and the old version is named", async () => {
  const text = "/* 日本語 */\r\n&kp A\n";
  let sent: any;
  const gh: Github = async (m, _p, body) => {
    if (m === "PUT") { sent = body; return ok({ commit: { sha: "c" }, content: { sha: "b2" } }); }
    return ok({ content: Buffer.from(text).toString("base64").replace(/(.{10})/g, "$1\n"), sha: "b1", encoding: "base64" });
  };
  const s = await loadSource(gh, target);
  assert.equal(s.text, text);
  assert.deepEqual(await commit(gh, target, s.sha, s.text, "m"), { commit: "c", blob: "b2" });
  assert.deepEqual([Buffer.from(sent.content, "base64").toString(), sent.sha, sent.branch], [text, "b1", "main"]);
});

test("build wait: tolerates lost connections, gives up when nothing starts", async () => {
  const replies = [ok({ workflow_runs: [] }), { status: 0, body: "" }, ok({ workflow_runs: [{ id: 1, name: "Build ZMK firmware", path: "", status: "in_progress" }] }),
    ok({ workflow_runs: [{ id: 9, name: "Draw", path: "draw.yml", status: "completed", conclusion: "success" }, { id: 1, name: "Build ZMK firmware", path: "", status: "completed", conclusion: "success" }] })];
  const run = await waitForBuild(async () => replies.shift()!, "r", "c", { sleep: async () => {}, onWait: () => {} });
  assert.equal(run.id, 1);
  await assert.rejects(waitForBuild(async () => ok({ workflow_runs: [] }), "r", "c", { sleep: async () => {}, onWait: () => {}, startLimit: 2 }), FlowError);
});

test("artifact and half selection", async () => {
  assert.equal(await firmwareArtifact(async () => ok({ artifacts: [{ id: 1, name: "log", expired: false }, { id: 2, name: "firmware", expired: false }] }), "r", 1), 2);
  await assert.rejects(firmwareArtifact(async () => ok({ artifacts: [{ id: 2, name: "firmware", expired: true }] }), "r", 1), FlowError);
  await assert.rejects(latestGoodRun(async () => ok({ workflow_runs: [] }), target), FlowError);
  const a34 = ["aerogu34_left.uf2", "aerogu34_right.uf2", "aerogu34_right_prospector.uf2", "settings_reset.uf2"];
  assert.equal(centralFile(a34), "aerogu34_right.uf2");
  assert.equal(centralFile(["mona2_l rgbled_adapter-seeeduino_xiao_ble-zmk.uf2", "mona2_r rgbled_adapter-seeeduino_xiao_ble-zmk.uf2", "settings_reset-seeeduino_xiao_ble-zmk.uf2"]), "mona2_r rgbled_adapter-seeeduino_xiao_ble-zmk.uf2");
  assert.equal(centralFile(["a.uf2", "b.uf2"]), null);
  assert.equal(centralFile(["a.uf2", "b.uf2"], "b.uf2"), "b.uf2");
  assert.deepEqual(selectable(a34).length, 3);
});
