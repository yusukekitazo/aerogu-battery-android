// The "FWに反映" screen: one button from edited keys to a flashed keyboard.
import { connectNative } from "./ble";
import { enterBootloader } from "./bootloader";
import {
  centralFile, commit, commitMessage, firmwareArtifact, FlowError, latestGoodRun, listKeymaps, listRepos,
  loadSource, plan, selectable, waitForBuild, type Github, type Reply, type Repo, type Source, type Target,
} from "./flow";
import type { DeviceKeymap, Plan } from "./keymap";

/** Implemented by ApplyBridge.kt. */
interface NativeApp {
  info(): string;
  setToken(token: string): void;
  saveTarget(json: string): void;
  saveJob(json: string): void;
  openUrl(url: string): void;
  close(): void;
  call(id: number, kind: string, argument: string): void;
}
declare const AeroguApp: NativeApp;

/** Remembered so that a closed screen can carry on with a running build. */
interface Job { commit?: string; run?: number; file?: string; ready?: boolean; undo?: { blob: string; text: string } }
interface Info { device: string; keymap: DeviceKeymap | null; target: Target | null; job: Job | null; hasToken: boolean }

const waiting = new Map<number, (v: any) => void>();
let nextId = 1;
(window as any).__aeroguApp = (id: number, result: unknown) => { waiting.get(id)?.(result); waiting.delete(id); };
const call = <T>(kind: string, argument: unknown) => new Promise<T>((resolve) => {
  const id = nextId++;
  waiting.set(id, resolve);
  AeroguApp.call(id, kind, JSON.stringify(argument));
});
const gh: Github = (method, path, body) => call<Reply>("github", { method, path, body: body === undefined ? null : JSON.stringify(body) });
const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

const app = document.getElementById("app")!;
type Child = Node | string | null | undefined | false;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Child[]) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...children.filter((c): c is Node | string => !!c));
  return e;
}
const p = (text: string, className = "") => el("p", { className }, text);
const button = (text: string, onclick: () => void, main = false) => el("button", { type: "button", className: main ? "main" : "", onclick }, text);
const show = (...children: Child[]) => { app.replaceChildren(el("h1", {}, `FWに反映${info.device ? `：${info.device}` : ""}`), ...children.filter((c): c is Node | string => !!c)); };

let info = JSON.parse(AeroguApp.info()) as Info;
const saveJob = (job: Job | null) => { info.job = job; AeroguApp.saveJob(JSON.stringify(job)); };
const saveTarget = (t: Target) => { info.target = t; AeroguApp.saveTarget(JSON.stringify(t)); };

function choose<T>(title: string, note: string, options: T[], label: (o: T) => string): Promise<T> {
  return new Promise((resolve) => show(el("section", {}, el("h2", {}, title), p(note, "sub"), ...options.map((o) => button(label(o), () => resolve(o))))));
}

const TOKEN_URL = "https://github.com/settings/personal-access-tokens/new?name=aerogu+app&description=Keymap+edits+and+firmware+builds&expires_in=none&contents=write&actions=read";

function askToken(error = ""): Promise<void> {
  return new Promise((resolve) => {
    const input = el("input", { type: "password", placeholder: "github_pat_…", autocomplete: "off", spellcheck: false });
    show(
      error && el("section", {}, p(error, "bad")),
      el("section", {}, el("h2", {}, "最初の1回だけ：GitHubのアクセスキー"),
        el("ol", {}, ...[
          "下のボタンでGitHubを開く（権限と「期限なし」は入力済み）",
          "Repository access で「All repositories」を選ぶ。これで、あとから増えるキーボードにもそのまま使えます",
          "一番下の「Generate token」を押し、出てきた文字をコピーする",
          "ここに戻って貼り、「保存」を押す",
        ].map((t) => el("li", {}, t))),
        button("GitHubでアクセスキーを作る", () => AeroguApp.openUrl(TOKEN_URL)),
        input,
        button("保存", () => {
          const token = input.value.trim();
          if (!/^(github_pat_|ghp_)\w{20,}$/.test(token)) { input.value = ""; input.placeholder = "github_pat_ で始まる文字を貼ってください"; return; }
          AeroguApp.setToken(token);
          info.hasToken = true;
          resolve();
        }, true),
        p("キーはこのスマホの中に暗号化して保存し、GitHub以外には送りません。", "sub")),
    );
  });
}

async function findTarget(): Promise<Target> {
  if (info.target) return info.target;
  busy("キーボードのリポジトリを探しています…");
  const { repos, match } = await listRepos(gh, info.device);
  if (!repos.length) throw new FlowError("ZMKのリポジトリが見つかりません。アクセスキーで「All repositories」を選んだか確認してください。");
  const repo: Repo = match ?? await choose(`${info.device} のリポジトリ`, "最初の1回だけ選びます。", repos, (r) => r.full_name);
  const maps = await listKeymaps(gh, repo, info.device);
  if (!maps.paths.length) throw new FlowError(`${repo.full_name} にキーマップがありません`);
  const path = maps.match ?? await choose("キーマップのファイル", repo.full_name, maps.paths, (x) => x);
  const target = { repo: repo.full_name, branch: repo.default_branch, path };
  saveTarget(target);
  return target;
}

const STEPS = ["GitHubのキーマップを書き換える", "FWをビルドする（数分）", "FWをダウンロードする", "書き込みモードにする", "書き込む"];
function busy(text: string, step = -1, note = "") {
  show(el("section", {}, p(text), note && p(note, "sub")),
    step >= 0 && el("section", {}, el("ol", {}, ...STEPS.map((s, i) => el("li", { className: i < step ? "done" : i === step ? "now" : "" }, s)))));
}
(window as any).__aeroguProgress = (text: string) => busy(text, 4);

const side = () => {
  const f = info.job?.file ?? info.target?.file ?? "";
  return /(^|[_ -])(right|r)([_ .-]|$)/i.test(f) ? "右手" : /(^|[_ -])(left|l)([_ .-]|$)/i.test(f) ? "左手" : "親機側";
};
const where = (t: Target) => p(`${t.repo} / ${t.path}`, "sub");
const changeTarget = () => button("リポジトリを選び直す", () => { info.target = null; void start(); });

async function review(t: Target): Promise<void> {
  busy("GitHubのキーマップを読んでいます…");
  const source = await loadSource(gh, t);
  if (!info.keymap) return offerCurrent(t, "キーボードの変更はありません。");
  const planned = plan(source, info.keymap);
  if (planned.problems.length) {
    show(el("section", {}, el("h2", {}, "このままでは反映できません"), ...planned.problems.map((x) => p(x, "bad")), p("GitHubには何も書き込んでいません。", "sub"), where(t)), changeTarget(), closeButton());
    return;
  }
  if (!planned.changes.length) return offerCurrent(t, "GitHubのキーマップと同じです。変更はありません。", planned);
  const blocked = planned.changes.filter((c) => c.blocked);
  show(
    el("section", {}, el("h2", {}, `変わるキー：${planned.changes.length}か所`),
      el("ul", {}, ...planned.changes.map((c) => el("li", {}, p(`${c.layerName}・${place(c.layer, c.position)}${c.unsaved ? "" : "（以前に本体へ保存した変更）"}`, "sub"), el("code", {}, `${c.before}  →  ${c.after}`)))),
    ),
    mismatchNote(planned),
    blocked.length > 0 && el("section", {}, p(`${blocked.length}か所は、以前に本体へ保存した設定が優先されるため、FWを書き換えても変わりません（${blocked.map((c) => `${c.layerName} ${c.position}番`).join("、")}）。`, "warn")),
    el("section", {}, p("押すと、ビルドから書き込みまで自動で進みます。ケーブルは、案内が出るまでさしません。"), where(t),
      button("FWに反映する", () => void run(() => publish(t, source, planned)), true)),
    changeTarget(), closeButton());
}

function mismatchNote(planned: Plan): Child {
  if (!planned.mismatches.length) return null;
  return el("section", {}, p(`キーボードの今のFWとGitHubで、ほかに${planned.mismatches.length}か所違います。書き込むと、そこはGitHubの内容になります。`, "warn"),
    el("ul", {}, ...planned.mismatches.slice(0, 40).map((m) => el("li", {}, el("code", {}, `レイヤー${m.layer} ${m.position}番: GitHubは ${m.source}`)))));
}

/** Row and column are only known for the common 10-column layouts. */
function place(layer: number, position: number): string {
  const count = info.keymap?.layers.find((l) => l.id === layer)?.cur.length ?? 0;
  if (count !== 34) return `${position}番`;
  const names = ["左1段目", "右1段目", "左2段目", "右2段目", "左3段目", "右3段目"];
  if (position >= 30) return position < 32 ? `左親指${position - 29}` : `右親指${position - 31}`;
  return `${names[Math.floor(position / 5)]}の${(position % 5) + 1}番目`;
}

function offerCurrent(t: Target, text: string, planned?: Plan) {
  show(el("section", {}, p(text), where(t)), planned ? mismatchNote(planned) : null,
    el("section", {}, p("GitHubにある最新のFWを、そのまま書き込むこともできます。", "sub"),
      button("最新のFWを書き込む", () => void run(async () => {
        const latest = await latestGoodRun(gh, t);
        saveJob({ commit: latest.head_sha, run: latest.id });
        await download(t);
      }))),
    changeTarget(), closeButton());
}

const closeButton = () => button("閉じる", () => AeroguApp.close());

async function publish(t: Target, source: Source, planned: Plan) {
  busy("GitHubに書き込んでいます…", 0);
  const done = await commit(gh, t, source.sha, planned.text, commitMessage(planned));
  saveJob({ commit: done.commit, undo: { blob: done.blob, text: source.text } });
  await buildAndDownload(t);
}

async function buildAndDownload(t: Target) {
  const { commit: sha, undo } = info.job!;
  const result = await build(t, sha!);
  if (result === "success") return download(t);
  if (!undo) { saveJob(null); throw new FlowError("ビルドに失敗しました"); }
  // Never leave a keymap that does not build on the main branch.
  await commit(gh, t, undo.blob, undo.text, "revert: ビルドに失敗した変更を戻す（aeroguアプリ）");
  saveJob(null);
  throw new FlowError("ビルドに失敗しました。GitHubのキーマップは元に戻しました。キーボードは変わっていません。");
}

async function build(t: Target, sha: string): Promise<string> {
  const begun = Date.now();
  const r = await waitForBuild(gh, t.repo, sha, {
    sleep,
    onWait: (started) => busy(started ? "FWをビルドしています…" : "ビルドの開始を待っています…", 1, `${Math.floor((Date.now() - begun) / 60000)}分経過。この画面を閉じても、開き直せば続きから進みます。`),
  });
  if (r.conclusion === "success") saveJob({ commit: sha, run: r.id });
  return r.conclusion ?? "failure";
}

async function download(t: Target) {
  busy("FWをダウンロードしています…", 2);
  const artifact = await firmwareArtifact(gh, t.repo, info.job!.run!);
  const { files, error } = await call<{ files: string[]; error?: string }>("download", { repo: t.repo, artifact });
  if (error) throw new FlowError(error);
  const file = centralFile(files, t.file) ?? await choose("書き込むFW", "キーマップが入っている側（USBでStudioにつなぐ側）を選びます。次からは自動です。", selectable(files), (f) => f);
  saveTarget({ ...t, file });
  saveJob({ ...info.job, file, ready: true });
  await flash();
}

async function flash() {
  busy(`${side()}を書き込みモードにしています…`, 3);
  let entered = false;
  try {
    const transport = await connectNative();
    entered = await enterBootloader(transport);
    transport.abortController.abort();
  } catch { /* Not connected: explain how to do it by hand. */ }
  if (!entered) {
    await new Promise<void>((resolve) => show(el("section", {}, el("h2", {}, `${side()}を手動で書き込みモードにしてください`),
      p("自動では切り替えられませんでした。ケーブルをつないでいたら、一度抜いて「もう一度」を押してください。"),
      button("もう一度", () => { void flash().catch(fail); }),
      p(`それでもだめなときは、${side()}のリセットボタンを素早く2回押してから「進む」を押します。`, "sub"),
      button("進む", () => resolve()))));
  }
  busy(`${side()}をUSBケーブルでスマホにつないでください`, 4, "つなぐと自動で書き込みます。最初の1回だけ、ドライブの使用許可が出ます。");
  const result = await call<{ ok: boolean; message: string }>("flash", { file: info.job!.file });
  if (!result.ok) throw new FlowError(result.message);
  const file = info.job!.file;
  saveJob(null);
  info.keymap = null;
  show(el("section", {}, el("h2", { className: "good" }, "書き込みました"), p(result.message), p("ケーブルを抜き、変えたキーを押して確かめてください。"), p(file ?? "", "sub")), closeButton());
}

function fail(e: unknown) {
  const message = e instanceof FlowError ? e.message : `予期しないエラー: ${e instanceof Error ? e.message : String(e)}`;
  const denied = /アクセスキー/.test(message);
  show(el("section", {}, p(message, "bad")),
    !!info.job?.ready && el("section", {}, p("FWはダウンロード済みです。", "sub"), button("書き込みからやり直す", () => { void flash().catch(fail); }, true)),
    denied && button("アクセスキーを入れ直す", () => { info.hasToken = false; void start(); }),
    button("最初からやり直す", () => { saveJob(null); void start(); }), closeButton());
}

let running = false;
async function run(work: () => Promise<void>) {
  if (running) return;
  running = true;
  try { await work(); } catch (e) { fail(e); } finally { running = false; }
}

async function resume(t: Target, job: Job) {
  if (job.ready && job.file) {
    show(el("section", {}, p("前回のFWが書き込み待ちです。"), p(job.file, "sub"), button("続きから進める", () => void run(flash), true), button("やめる", () => { saveJob(null); void start(); })));
  } else {
    await run(() => (job.run ? download(t) : buildAndDownload(t)));
  }
}

async function start() {
  try {
    if (!info.hasToken) await askToken();
    const t = await findTarget();
    if (info.job?.commit) await resume(t, info.job);
    else await review(t);
  } catch (e) {
    fail(e);
  }
}
void start();
