// Edits -> GitHub -> firmware -> keyboard. No DOM here, so it can be tested.
import type { Change, Files } from "./model";

export type Method = "GET" | "POST" | "PATCH";
export interface Reply { status: number; body: string }
export interface Github { (method: Method, path: string, body?: unknown): Promise<Reply> }
export interface Target { repo: string; branch: string; path: string; file?: string; other?: string }

export class FlowError extends Error {}

const HINTS: Record<number, string> = {
  401: "GitHubのアクセスキーが無効です。設定からやり直してください。",
  403: "アクセスキーの権限が足りないか、GitHubの回数制限です。",
  404: "GitHubに見つかりません。アクセスキーの対象リポジトリを確認してください。",
  422: "GitHub側が同時に変更されました。もう一度やり直してください。",
  409: "GitHub側が同時に変更されました。もう一度やり直してください。",
};

async function json<T>(gh: Github, method: Method, path: string, body?: unknown): Promise<T> {
  const reply = await gh(method, path, body);
  if (reply.status < 200 || reply.status > 299) {
    throw new FlowError(HINTS[reply.status] ?? (reply.status ? `GitHubのエラー (${reply.status})` : "GitHubにつながりません"));
  }
  return JSON.parse(reply.body) as T;
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export interface Repo { full_name: string; default_branch: string }

/** ZMK repositories, best match for the keyboard's name first. */
export async function listRepos(gh: Github, device: string): Promise<{ repos: Repo[]; match: Repo | null }> {
  const all: Repo[] = [];
  for (let page = 1; page <= 5; page++) {
    const part = await json<(Repo & { archived: boolean })[]>(gh, "GET", `/user/repos?per_page=100&sort=pushed&page=${page}`);
    all.push(...part.filter((r) => !r.archived));
    if (part.length < 100) break;
  }
  const name = plain(device);
  const repos = all.filter((r) => /zmk/i.test(r.full_name) && !/zmk-(feature|input|module|driver|mouse|component)/i.test(r.full_name));
  const hits = repos.filter((r) => name && plain(r.full_name.split("/")[1]).includes(name));
  return { repos: [...hits, ...repos.filter((r) => !hits.includes(r))], match: hits.length === 1 ? hits[0] : null };
}

export async function listKeymaps(gh: Github, repo: Repo, device: string): Promise<{ paths: string[]; match: string | null }> {
  const { tree } = await json<{ tree: { path: string; type: string }[] }>(
    gh, "GET", `/repos/${repo.full_name}/git/trees/${encodeURIComponent(repo.default_branch)}?recursive=1`);
  const all = tree.filter((t) => t.type === "blob" && t.path.endsWith(".keymap")).map((t) => t.path);
  // The user's own keymap in config/ wins over a shield's default keymap.
  const config = all.filter((p) => /^config\/[^/]+\.keymap$/.test(p));
  const paths = config.length ? config : all;
  const named = paths.filter((p) => plain(p.split("/").pop()!.replace(/\.keymap$/, "")) === plain(device));
  return { paths, match: paths.length === 1 ? paths[0] : named.length === 1 ? named[0] : null };
}

const fromBase64 = (s: string) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(atob(s.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

interface Entry { path: string; sha: string; type: string; mode: string }
export interface Loaded { files: Files; entries: Record<string, { sha: string; mode: string }> }

const tree = async (gh: Github, repo: string, ref: string) =>
  (await json<{ tree: Entry[] }>(gh, "GET", `/repos/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`)).tree.filter((e) => e.type === "blob");

/** The keymap, its shield's overlays and the matching .conf files. */
export function projectPaths(all: string[], keymap: string): string[] {
  const name = plain(keymap.split("/").pop()!.replace(/\.keymap$/, ""));
  const shields = all.filter((p) => /(^|\/)boards\/shields\/[^/]+\/[^/]+\.(overlay|dtsi|conf)$/.test(p));
  const folder = (p: string) => p.split("/").at(-2)!;
  const folders = [...new Set(shields.map(folder))];
  const own = folders.filter((f) => plain(f) === name);
  const use = own.length ? own : folders.length === 1 ? folders : [];
  const config = keymap.includes("/") ? keymap.slice(0, keymap.lastIndexOf("/") + 1) : "";
  const conf = all.filter((p) => p.startsWith(config) && !p.slice(config.length).includes("/") && p.endsWith(".conf") && plain(p.slice(config.length)).startsWith(name));
  // Where the keys sit, for shields without a physical layout of their own (keymap-editor's file).
  const places = all.filter((p) => p === `${keymap.replace(/\.keymap$/, "")}.json`);
  const west = all.filter((p) => p === `${config}west.yml`);
  return [keymap, ...places, ...west, ...shields.filter((p) => use.includes(folder(p)) && (!conf.length || !p.endsWith(".conf"))), ...conf];
}

export async function loadProject(gh: Github, t: Target): Promise<Loaded> {
  const all = await tree(gh, t.repo, t.branch);
  const files: Files = {}, entries: Loaded["entries"] = {};
  await Promise.all(projectPaths(all.map((e) => e.path), t.path).map(async (path) => {
    const entry = all.find((e) => e.path === path);
    if (!entry) throw new FlowError(`${path} がGitHubにありません`);
    const blob = await json<{ content: string }>(gh, "GET", `/repos/${t.repo}/git/blobs/${entry.sha}`);
    files[path] = fromBase64(blob.content);
    entries[path] = { sha: entry.sha, mode: entry.mode };
  }));
  return { files, entries };
}

/** The name git gives a file's content. */
export async function blobSha(content: string): Promise<string> {
  const body = new TextEncoder().encode(content), head = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head); all.set(body, head.length);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-1", all))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * All files in one commit, so there is one build. `expected` are the versions
 * the edit is based on: nothing is written if anyone changed them since.
 * A phone can lose GitHub's answer after the change went in; asking again then
 * finds the files as wanted and goes on from there.
 */
export async function commitFiles(gh: Github, t: Target, files: Files, expected: Loaded["entries"], message: string): Promise<{ commit: string; entries: Loaded["entries"] }> {
  const base = `/repos/${t.repo}/git`;
  const branch = t.branch.split("/").map(encodeURIComponent).join("/");
  const head = (await json<{ object: { sha: string } }>(gh, "GET", `${base}/ref/heads/${branch}`)).object.sha;
  const now = await tree(gh, t.repo, head);
  const entries: Loaded["entries"] = {};
  for (const [path, content] of Object.entries(files)) entries[path] = { sha: await blobSha(content), mode: expected[path].mode };
  const at = (path: string) => now.find((e) => e.path === path)?.sha;
  if (Object.keys(files).every((p) => at(p) === entries[p].sha)) return { commit: head, entries };
  for (const path of Object.keys(files)) {
    if (at(path) !== expected[path]?.sha) throw new FlowError("GitHubのファイルが、ほかで変更されています。読み込み直してください。");
  }
  const parent = await json<{ tree: { sha: string } }>(gh, "GET", `${base}/commits/${head}`);
  const made = await json<{ sha: string }>(gh, "POST", `${base}/trees`, {
    base_tree: parent.tree.sha,
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: expected[path].mode, type: "blob", content })),
  });
  const commit = await json<{ sha: string }>(gh, "POST", `${base}/commits`, { message, tree: made.sha, parents: [head] });
  await json(gh, "PATCH", `${base}/refs/heads/${branch}`, { sha: commit.sha, force: false });
  return { commit: commit.sha, entries };
}

export const commitMessage = (changes: Change[]) =>
  `aeroguアプリ: ${changes.length}か所変更\n\n${changes.map((c) => `- ${c.where}: ${c.before} -> ${c.after}`).join("\n")}`;

export interface Run { id: number; status: string; conclusion: string | null; html_url: string; head_sha: string }
export interface Artifact { id: number; name: string; expired: boolean; digest?: string }

/** Every firmware workflow run of a commit; other workflows have no firmware. */
export async function findRun(gh: Github, repo: string, commitSha: string): Promise<Run | null> {
  const { workflow_runs } = await json<{ workflow_runs: (Run & { name: string; path: string })[] }>(
    gh, "GET", `/repos/${repo}/actions/runs?head_sha=${commitSha}&per_page=20`);
  return workflow_runs.find((r) => /build/i.test(`${r.name} ${r.path}`)) ?? workflow_runs[0] ?? null;
}

export async function waitForBuild(
  gh: Github, repo: string, commitSha: string,
  opts: { sleep: (ms: number) => Promise<void>; onWait: (started: boolean) => void; startLimit?: number },
): Promise<Run> {
  let misses = 0, failures = 0;
  for (;;) {
    let run: Run | null = null;
    try {
      run = await findRun(gh, repo, commitSha);
      failures = 0;
    } catch (e) {
      // A phone loses its connection now and then; the build goes on.
      if (++failures > 20) throw e;
    }
    if (run?.status === "completed") return run;
    if (!run && !failures && ++misses > (opts.startLimit ?? 12)) {
      throw new FlowError("ビルドが始まりません。リポジトリのActionsが有効か確認してください。");
    }
    opts.onWait(!!run);
    await opts.sleep(10_000);
  }
}

export async function goodRuns(gh: Github, t: Target): Promise<(Run & { created_at: string; display_title: string })[]> {
  const { workflow_runs } = await json<{ workflow_runs: (Run & { name: string; path: string; created_at: string; display_title: string })[] }>(
    gh, "GET", `/repos/${t.repo}/actions/runs?branch=${encodeURIComponent(t.branch)}&status=success&per_page=20`);
  return workflow_runs.filter((r) => /build/i.test(`${r.name} ${r.path}`));
}

export type Built = Run & { created_at: string; display_title: string };
/** Newest first. `building`: a newer one is on its way. `failed`: the newest one could not be built. */
export async function recentRuns(gh: Github, t: Target): Promise<{ good: Built[]; building: Built | null; failed: Built | null }> {
  const { workflow_runs } = await json<{ workflow_runs: (Built & { name: string; path: string })[] }>(
    gh, "GET", `/repos/${t.repo}/actions/runs?branch=${encodeURIComponent(t.branch)}&per_page=30`);
  const all = workflow_runs.filter((r) => /build/i.test(`${r.name} ${r.path}`));
  const done = all.filter((r) => r.status === "completed" && r.conclusion === "success");
  const newer = done.length ? all.slice(0, all.indexOf(done[0])) : all;
  const building = newer.find((r) => r.status !== "completed") ?? null;
  return { good: done.length ? done : await goodRuns(gh, t), building, failed: !building && newer[0]?.conclusion === "failure" ? newer[0] : null };
}

export async function firmwareArtifact(gh: Github, repo: string, run: number): Promise<{ id: number; digest?: string }> {
  const { artifacts } = await json<{ artifacts: Artifact[] }>(gh, "GET", `/repos/${repo}/actions/runs/${run}/artifacts?per_page=100`);
  const usable = artifacts.filter((a) => !a.expired);
  const found = usable.find((a) => a.name === "firmware") ?? (usable.length === 1 ? usable[0] : undefined);
  if (!found) throw new FlowError("ビルド結果にFWが見つかりません（保存期限切れの可能性もあります）");
  return { id: found.id, digest: found.digest };
}

/** The half that holds the keymap. Null means the user has to choose. */
export function centralFile(files: string[], remembered?: string): string | null {
  if (remembered && files.includes(remembered)) return remembered;
  const c = selectable(files).filter((f) => !/prospector|(^|[_ -])(left|l)([_ .-]|$)/i.test(f));
  return c.length === 1 ? c[0] : null;
}

const SIDE = { left: /(^|[_ -])(left|l)([_ .-]|$)/i, right: /(^|[_ -])(right|r)([_ .-]|$)/i };
export const sideOf = (file: string): "left" | "right" | null => (SIDE.left.test(file) ? "left" : SIDE.right.test(file) ? "right" : null);

/** The half without the keymap, for settings that concern both. */
export function otherFile(files: string[], central: string): string | null {
  const side = sideOf(central);
  const c = selectable(files).filter((f) => side && sideOf(f) && sideOf(f) !== side && !/prospector/i.test(f));
  return c.length === 1 ? c[0] : null;
}

/**
 * Whether everything between two commits concerns only `side`, the half with the keymap. The
 * keymap and its layout run there. Modules that are only added (as this app does for JIS and
 * Command) leave the other half as it is. Anything unknown counts as concerning both.
 */
export async function concernsOnly(gh: Github, repo: string, from: string, to: string, side: "left" | "right"): Promise<boolean> {
  const { status, files } = await json<{ status: string; files?: { filename: string; status: string; patch?: string }[] }>(gh, "GET", `/repos/${repo}/compare/${from}...${to}`);
  if (!["ahead", "identical"].includes(status) || !files || files.length >= 300) return false;
  return files.every(({ filename, status: how, patch }) => {
    const name = filename.split("/").pop()!;
    if (/\.(keymap|md)$/i.test(name) || /^config\/[^/]+\.json$/i.test(filename)) return true;
    if (name === "west.yml") return how === "modified" && !!patch && !/^-/m.test(patch);
    return sideOf(name) === side;
  });
}

/** settings_reset would erase the pairing, so it is never offered. */
export const selectable = (files: string[]) => files.filter((f) => /\.uf2$/i.test(f) && !/settings_?reset/i.test(f));
