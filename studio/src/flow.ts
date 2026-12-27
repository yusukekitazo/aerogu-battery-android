// Edits -> GitHub -> firmware -> keyboard. No DOM here, so it can be tested.
import { planEdits, type DeviceKeymap, type Plan } from "./keymap";

export interface Reply { status: number; body: string }
export interface Github { (method: "GET" | "PUT", path: string, body?: unknown): Promise<Reply> }
export interface Target { repo: string; branch: string; path: string; file?: string }
export interface Source { text: string; sha: string }

export class FlowError extends Error {}

const HINTS: Record<number, string> = {
  401: "GitHubのアクセスキーが無効です。設定からやり直してください。",
  403: "アクセスキーの権限が足りないか、GitHubの回数制限です。",
  404: "GitHubに見つかりません。アクセスキーの対象リポジトリを確認してください。",
  409: "GitHub側が同時に変更されました。もう一度やり直してください。",
};

async function json<T>(gh: Github, method: "GET" | "PUT", path: string, body?: unknown): Promise<T> {
  const reply = await gh(method, path, body);
  if (reply.status < 200 || reply.status > 299) {
    throw new FlowError(HINTS[reply.status] ?? (reply.status ? `GitHubのエラー (${reply.status})` : "GitHubにつながりません"));
  }
  return JSON.parse(reply.body) as T;
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const encodePath = (p: string) => p.split("/").map(encodeURIComponent).join("/");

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

const toBase64 = (s: string) => {
  let out = "";
  for (const b of new TextEncoder().encode(s)) out += String.fromCharCode(b);
  return btoa(out);
};
const fromBase64 = (s: string) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(atob(s.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

export async function loadSource(gh: Github, t: Target): Promise<Source> {
  const file = await json<{ content: string; sha: string; encoding: string }>(
    gh, "GET", `/repos/${t.repo}/contents/${encodePath(t.path)}?ref=${encodeURIComponent(t.branch)}`);
  if (file.encoding !== "base64") throw new FlowError("キーマップのファイルを読めません");
  return { text: fromBase64(file.content), sha: file.sha };
}

export function plan(source: Source, device: DeviceKeymap): Plan {
  try {
    return planEdits(source.text, device);
  } catch (e) {
    throw new FlowError(e instanceof Error ? e.message : String(e));
  }
}

export function commitMessage(p: Plan): string {
  const lines = p.changes.map((c) => `- ${c.layerName} ${c.position}: ${c.before} -> ${c.after}`);
  return `keymap: ${p.changes.length}か所変更（aeroguアプリ）\n\n${lines.join("\n")}`;
}

/** `blob` is the file as it was read: GitHub refuses if anyone changed it since. */
export async function commit(gh: Github, t: Target, blob: string, text: string, message: string): Promise<{ commit: string; blob: string }> {
  const r = await json<{ commit: { sha: string }; content: { sha: string } }>(
    gh, "PUT", `/repos/${t.repo}/contents/${encodePath(t.path)}`,
    { message, content: toBase64(text), sha: blob, branch: t.branch });
  return { commit: r.commit.sha, blob: r.content.sha };
}

export interface Run { id: number; status: string; conclusion: string | null; html_url: string; head_sha: string }
export interface Artifact { id: number; name: string; expired: boolean }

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

export async function latestGoodRun(gh: Github, t: Target): Promise<Run> {
  const { workflow_runs } = await json<{ workflow_runs: (Run & { name: string; path: string })[] }>(
    gh, "GET", `/repos/${t.repo}/actions/runs?branch=${encodeURIComponent(t.branch)}&status=success&per_page=20`);
  const run = workflow_runs.find((r) => /build/i.test(`${r.name} ${r.path}`));
  if (!run) throw new FlowError("書き込めるFWがまだありません");
  return run;
}

export async function firmwareArtifact(gh: Github, repo: string, run: number): Promise<number> {
  const { artifacts } = await json<{ artifacts: Artifact[] }>(gh, "GET", `/repos/${repo}/actions/runs/${run}/artifacts?per_page=100`);
  const usable = artifacts.filter((a) => !a.expired);
  const found = usable.find((a) => a.name === "firmware") ?? (usable.length === 1 ? usable[0] : undefined);
  if (!found) throw new FlowError("ビルド結果にFWが見つかりません（保存期限切れの可能性もあります）");
  return found.id;
}

/** The half that holds the keymap. Null means the user has to choose. */
export function centralFile(files: string[], remembered?: string): string | null {
  if (remembered && files.includes(remembered)) return remembered;
  const c = selectable(files).filter((f) => !/prospector|(^|[_ -])(left|l)([_ .-]|$)/i.test(f));
  return c.length === 1 ? c[0] : null;
}

/** settings_reset would erase the pairing, so it is never offered. */
export const selectable = (files: string[]) => files.filter((f) => /\.uf2$/i.test(f) && !/settings_?reset/i.test(f));
