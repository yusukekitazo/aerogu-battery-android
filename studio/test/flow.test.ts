import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { recentRuns, centralFile, commitFiles, concernsOnly, firmwareArtifact, FlowError, listKeymaps, listRepos, loadProject, otherFile, selectable, waitForBuild, type Github } from "../src/flow";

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

/** Just enough of GitHub's git database. */
function fakeGit(initial: Record<string, string>) {
  const sha = (s: string) => createHash("sha1").update(s).digest("hex"), blob = (s: string) => sha(`blob ${Buffer.byteLength(s)}\0${s}`);
  const blobs = new Map<string, string>(), trees = new Map<string, Record<string, string>>(), commits = new Map<string, { tree: string; message: string }>();
  const addTree = (files: Record<string, string>) => { const id = sha(JSON.stringify(files)); trees.set(id, files); for (const c of Object.values(files)) blobs.set(blob(c), c); return id; };
  const addCommit = (tree: string, message: string) => { const id = sha(tree + message + commits.size); commits.set(id, { tree, message }); return id; };
  const state = { head: addCommit(addTree(initial), "init"), get files() { return trees.get(commits.get(state.head)!.tree)!; }, commits, push(f: Record<string, string>) { state.head = addCommit(addTree({ ...state.files, ...f }), "other"); } };
  const gh: Github = async (method, path, body: any) => {
    const p = path.replace("/repos/y/zmk-keyboard-aerogu34/git", "");
    if (method === "POST" && p === "/trees") return ok({ sha: addTree({ ...trees.get(body.base_tree), ...Object.fromEntries(body.tree.map((e: any) => [e.path, e.content])) }) });
    if (method === "POST" && p === "/commits") return ok({ sha: addCommit(body.tree, body.message) });
    if (method === "PATCH") { assert.equal(body.force, false); state.head = body.sha; return ok({}); }
    if (p.startsWith("/ref/")) return ok({ object: { sha: state.head } });
    if (p.startsWith("/commits/")) return ok({ tree: { sha: commits.get(p.split("/")[2])!.tree } });
    if (p.startsWith("/blobs/")) return ok({ content: Buffer.from(blobs.get(p.split("/")[2])!).toString("base64").replace(/(.{10})/g, "$1\n") });
    const id = p.split("/")[2].split("?")[0];
    const files = trees.get(id === "main" ? commits.get(state.head)!.tree : commits.get(id)?.tree ?? id)!;
    return ok({ tree: Object.entries(files).map(([path, c]) => ({ path, sha: blob(c), type: "blob", mode: path.endsWith(".conf") ? "100755" : "100644" })) });
  };
  return { gh, state };
}

test("several files go into one commit, and undo restores them byte for byte", async () => {
  const initial = { "config/aerogu34.keymap": "/* 日本語 */\r\n&kp A\n", "config/aerogu34_right.conf": "A=1", "config/other.conf": "B", "boards/shields/aerogu34/a.overlay": "x", "boards/shields/zzz/z.overlay": "z", "README.md": "r" };
  const { gh, state } = fakeGit(initial);
  const loaded = await loadProject(gh, target);
  assert.deepEqual(Object.keys(loaded.files).sort(), ["boards/shields/aerogu34/a.overlay", "config/aerogu34.keymap", "config/aerogu34_right.conf"]);
  assert.equal(loaded.files["config/aerogu34.keymap"], initial["config/aerogu34.keymap"]);
  const edited = { "config/aerogu34.keymap": "new", "config/aerogu34_right.conf": "A=2" };
  const done = await commitFiles(gh, target, edited, loaded.entries, "m");
  assert.equal(state.commits.size, 2);
  assert.deepEqual(state.files, { ...initial, ...edited });
  const undo = Object.fromEntries(Object.keys(edited).map((p) => [p, loaded.files[p]]));
  await commitFiles(gh, target, undo, done.entries, "undo");
  assert.deepEqual(state.files, initial);
});

test("nothing is written when the file changed on GitHub meanwhile", async () => {
  const { gh, state } = fakeGit({ "config/aerogu34.keymap": "a", "README.md": "r" });
  const loaded = await loadProject(gh, target);
  state.push({ "README.md": "r2" });
  await commitFiles(gh, target, { "config/aerogu34.keymap": "b" }, loaded.entries, "m");
  assert.equal(state.files["README.md"], "r2");
  await assert.rejects(commitFiles(gh, target, { "config/aerogu34.keymap": "c" }, loaded.entries, "m"), /ほかで変更/);
  assert.equal(state.files["config/aerogu34.keymap"], "b");
});

test("build wait: tolerates lost connections, gives up when nothing starts", async () => {
  const replies = [ok({ workflow_runs: [] }), { status: 0, body: "" }, ok({ workflow_runs: [{ id: 1, name: "Build ZMK firmware", path: "", status: "in_progress" }] }),
    ok({ workflow_runs: [{ id: 9, name: "Draw", path: "draw.yml", status: "completed", conclusion: "success" }, { id: 1, name: "Build ZMK firmware", path: "", status: "completed", conclusion: "success" }] })];
  const run = await waitForBuild(async () => replies.shift()!, "r", "c", { sleep: async () => {}, onWait: () => {} });
  assert.equal(run.id, 1);
  await assert.rejects(waitForBuild(async () => ok({ workflow_runs: [] }), "r", "c", { sleep: async () => {}, onWait: () => {}, startLimit: 2 }), FlowError);
});

test("artifact and half selection", async () => {
  assert.deepEqual(await firmwareArtifact(async () => ok({ artifacts: [{ id: 1, name: "log", expired: false }, { id: 2, name: "firmware", expired: false, digest: "sha256:ab" }] }), "r", 1), { id: 2, digest: "sha256:ab" });
  await assert.rejects(firmwareArtifact(async () => ok({ artifacts: [{ id: 2, name: "firmware", expired: true }] }), "r", 1), FlowError);
  const a34 = ["aerogu34_left.uf2", "aerogu34_right.uf2", "aerogu34_right_prospector.uf2", "settings_reset.uf2"];
  assert.equal(centralFile(a34), "aerogu34_right.uf2");
  assert.equal(otherFile(a34, "aerogu34_right.uf2"), "aerogu34_left.uf2");
  assert.equal(centralFile(["mona2_l rgbled_adapter-seeeduino_xiao_ble-zmk.uf2", "mona2_r rgbled_adapter-seeeduino_xiao_ble-zmk.uf2", "settings_reset-seeeduino_xiao_ble-zmk.uf2"]), "mona2_r rgbled_adapter-seeeduino_xiao_ble-zmk.uf2");
  assert.equal(centralFile(["a.uf2", "b.uf2"]), null);
  assert.equal(centralFile(["a.uf2", "b.uf2"], "b.uf2"), "b.uf2");
  assert.deepEqual(selectable(a34).length, 3);
});

test("a lost answer from GitHub does not end in a second commit or a false conflict", async () => {
  const git = fakeGit({ "config/aerogu34.keymap": "a\n" });
  const { entries } = await loadProject(git.gh, target);
  const wanted = { "config/aerogu34.keymap": "あ\n" };
  const lossy: Github = async (m, p, b) => { const r = await git.gh(m, p, b); return m === "PATCH" ? { status: 0, body: "" } : r; };
  await assert.rejects(commitFiles(lossy, target, wanted, entries, "x"), FlowError);
  const commits = git.state.commits.size;
  const again = await commitFiles(git.gh, target, wanted, entries, "x");
  assert.equal(git.state.commits.size, commits);
  assert.equal(again.commit, git.state.head);
  assert.deepEqual(again.entries, (await loadProject(git.gh, target)).entries);
  git.state.push({ "config/aerogu34.keymap": "someone else\n" });
  await assert.rejects(commitFiles(git.gh, target, wanted, entries, "x"), /ほかで変更/);
});

test("a change that concerns only the half with the keymap", async () => {
  const f = (filename: string, patch = "@@ -1 +1 @@\n-a\n+b", status = "modified") => ({ filename, status, patch });
  const only = (files: object[] | undefined, status = "ahead") => concernsOnly(async (_, path) => { assert.equal(path, "/repos/y/z/compare/a...b"); return ok({ status, files }); }, "y/z", "a", "b", "right");
  const added = f("config/west.yml", "@@ -16,6 +16,9 @@ manifest:\n   projects:\n+    - name: zmk-layout-shift\n     - name: zmk");
  assert.equal(await only([f("config/aerogu34.keymap"), f("config/aerogu34_right.conf"), f("README.md"), added]), true);
  for (const bad of ["config/aerogu34_left.conf", "config/aerogu34.conf", "boards/shields/aerogu34/aerogu34.dtsi", "build.yaml", "config/west.yml"]) assert.equal(await only([f(bad)]), false, bad);
  assert.equal(await only([{ filename: "config/west.yml", status: "modified" }]), false, "too long to show");
  assert.equal(await only([f("config/aerogu34.keymap")], "diverged"), false);
  assert.equal(await only(undefined), false);
});

test("the newest firmware, one on its way, one that failed", async () => {
  const run = (sha: string, status: string, conclusion: string | null, name = "Build ZMK firmware") => ({ id: 1, name, path: "", head_sha: sha, status, conclusion, display_title: sha });
  const t = { repo: "o/r", branch: "main", path: "k" };
  const ask = async (...runs: object[]) => { const r = await recentRuns(async () => ok({ workflow_runs: runs }), t); return [r.good[0]?.head_sha, r.building?.head_sha, r.failed?.head_sha]; };
  assert.deepEqual(await ask(run("c", "completed", "success"), run("b", "completed", "failure")), ["c", undefined, undefined], "an old failure is over");
  assert.deepEqual(await ask(run("d", "in_progress", null), run("c", "completed", "success")), ["c", "d", undefined]);
  assert.deepEqual(await ask(run("d", "completed", "failure"), run("c", "completed", "success")), ["c", undefined, "d"]);
  assert.deepEqual(await ask(run("d", "completed", "cancelled"), run("c", "completed", "success")), ["c", undefined, undefined]);
  assert.deepEqual(await ask(run("x", "in_progress", null, "Draw"), run("c", "completed", "success")), ["c", undefined, undefined]);
});
