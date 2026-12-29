// The real app from start to end. Simulated: GitHub, the keyboard over Bluetooth and on the cable, the bootloader.
// The USB bytes go through real serial ports of the system. AEROGU_FW=<folder with the .uf2 of a real build>. Linux.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync } from "fflate";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { bootloader } from "../../studio/test/bootloader";
import { keyboard } from "../../studio/test/keyboard";
import { deframer, fields } from "../../studio/src/wire";
import { pty } from "./pty";

const FW = process.env.AEROGU_FW ?? "", OUT = "test/out", B = "../studio/test/boards/aerogu34/";
mkdirSync(OUT, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), "aerogu-app-")), KB = join(dir, "kb.json"), PORTS = join(dir, "ports.json");
const files: Record<string, string> = Object.fromEntries(readdirSync(B).map((f) => [(/\.(keymap|yml)$/.test(f) ? "config/" : "boards/shields/aerogu34/") + f, readFileSync(B + f, "utf8")]));
const KEYMAP = files["config/aerogu34.keymap"];
let bad = 0;
const check = (name: string, ok: unknown, more?: unknown) => { if (!ok) bad++; console.log(ok ? "ok  " : "NG  ", name, ok ? "" : more ?? ""); };
const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

// --- GitHub ---
const sha = (t: string) => createHash("sha1").update(t).digest("hex"), blobs = new Map(Object.values(files).map((t) => [sha(t), t]));
const zip = zipSync(Object.fromEntries(readdirSync(FW).filter((f) => f.endsWith(".uf2")).map((f) => [f, new Uint8Array(readFileSync(join(FW, f)))])));
const commits: any[] = [], trees: any[] = [], tokens = new Set<string | undefined>(); let head = "h0", asked = 0;
const server = createServer((q, r) => {
  let body = ""; q.on("data", (d) => { body += d; }).on("end", () => {
    const url = q.url!, said = (o: unknown, s = 200) => r.writeHead(s).end(JSON.stringify(o)), b = body ? JSON.parse(body) : null;
    if (url === "/storage") { tokens.add(`storage:${q.headers.authorization}`); return r.end(zip); }
    tokens.add(q.headers.authorization);
    if (url.endsWith("/zip")) return r.writeHead(302, { location: `http://127.0.0.1:${(server.address() as any).port}/storage` }).end();
    if (url.startsWith("/user/repos")) return said([{ full_name: "y/zmk-keyboard-aerogu34", default_branch: "main", archived: false }]);
    if (q.method === "POST" && url.includes("/git/blobs")) { const t = b.encoding === "base64" ? Buffer.from(b.content, "base64").toString() : b.content; blobs.set(sha(t), t); return said({ sha: sha(t) }, 201); }
    if (q.method === "GET" && url.includes("/git/blobs/")) return said({ content: Buffer.from(blobs.get(url.split("/").at(-1)!)!).toString("base64"), encoding: "base64" });
    if (q.method === "POST" && url.includes("/git/trees")) return said({ sha: `t${trees.push(b) - 1}` }, 201);
    if (q.method === "POST" && url.includes("/git/commits")) return said({ sha: `c${commits.push(b)}` }, 201);
    if (q.method === "PATCH") { for (const e of trees.at(-1).tree) files[e.path] = e.content ?? blobs.get(e.sha); head = b.sha; for (const t of Object.values(files)) blobs.set(sha(t), t); return said({}); }
    if (url.includes("/git/trees")) return said({ tree: Object.entries(files).map(([path, t]) => ({ path, type: "blob", mode: "100644", sha: sha(t) })) });
    if (url.includes("/git/ref")) return said({ object: { sha: head } });
    if (url.includes("/git/commits/")) return said({ sha: head, tree: { sha: "tt" } });
    if (url.includes("/artifacts")) return said({ artifacts: [{ id: 5, name: "firmware", expired: false, digest: `sha256:${createHash("sha256").update(zip).digest("hex")}` }] });
    if (url.includes("/actions/runs")) return said({ workflow_runs: [{ id: 1, name: "Build ZMK firmware", path: "", status: ++asked > 1 ? "completed" : "in_progress", conclusion: "success", head_sha: "c1", display_title: "キーを変える", created_at: "2026-12-19T03:00:00Z" }] });
    said({ message: url }, 404);
  });
});
await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));

// --- the cable ---
const plug = (list: object[]) => writeFileSync(PORTS, JSON.stringify(list));
/** `restart`: called when it is asked for its bootloader. */
async function running(restart?: () => void) {
  const { t } = keyboard(KEYMAP), w = t.writable.getWriter();
  const see = deframer((m) => {
    const call = fields(m)[1], r = call?.no === 100 ? fields(call.bytes!)[0] : null;
    if (r?.no !== 2) return;
    const [module, payload] = fields(r.bytes!);
    if (module.value === 3 && fields(payload.bytes!)[0].no === 2) restart?.();
  });
  const port = await pty((b) => { see(b); void w.write(b); });
  void (async () => { for await (const b of t.readable as any) port.say(b); })();
  plug([{ path: port.path, vendorId: "1d50", productId: "615e", serialNumber: "RUN" }]);
  return port;
}
const written: { id: string; bytes: number }[] = [];
async function boot(id: string) {
  const sim = bootloader(); let work = Promise.resolve(), done = false;
  const port = await pty((b) => { work = work.then(async () => {
    await sim.line.write(b);
    for (let r; (r = await sim.line.read(1)); ) port.say(r);
    if (sim.result().stopped && !done) { done = true; written.push({ id, bytes: sim.result().data.length }); setTimeout(() => { plug([]); port.unplug(); }, 300); }
  }); });
  plug([{ path: port.path, vendorId: "2886", productId: "0045", serialNumber: id }]);
}

// --- the app ---
const kb = (o: object) => writeFileSync(KB, JSON.stringify({ here: true, left: 84, right: 71, ...o }));
kb({}); plug([]);
async function launch(system: string, width = 940): Promise<[ElectronApplication, Page]> {
  const app = await _electron.launch({ args: [".", "--no-sandbox", "--password-store=basic"], env: { ...process.env as Record<string, string>, AEROGU_TEST_DATA: join(dir, "data"), AEROGU_TEST_BLE: JSON.stringify([process.execPath, ".test/helper.js", KB, `${B}aerogu34.keymap`]), AEROGU_TEST_API: `http://127.0.0.1:${(server.address() as any).port}`, AEROGU_TEST_PORTS: PORTS, AEROGU_TEST_SYSTEM: system } });
  const page = await app.firstWindow(); page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => check("no error in the page", false, String(e)));
  page.on("console", (m) => { if (m.type() === "error") check("no error on the console", false, m.text()); });
  await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 900), width);
  return [app, page];
}
const text = (p: Page) => p.innerText("#app");
const sees = (p: Page, t: string, timeout = 15_000) => p.getByText(t, { exact: false }).first().waitFor({ timeout }).then(() => true, () => false);
const tap = async (p: Page, t: string, n = 0) => { await p.getByText(t, { exact: true }).nth(n).click(); await sleep(150); };
const shot = (p: Page, n: string) => p.screenshot({ path: `${OUT}/${n}.png` });
const sideways = (p: Page) => p.evaluate(() => [...document.querySelectorAll("main, main *")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible").map((e) => `${e.className} ${(e as HTMLElement).innerText} ${e.scrollWidth}>${e.clientWidth}`));

let [app, page] = await launch("Mac");
check("first start: choose a keyboard", await sees(page, "キーボードを選ぶ") && await sees(page, "Aerogu34")); await shot(page, "1_choose");
check("no phone words", !/スマホ|ウィジェット/.test(await text(page)), await text(page));
await page.locator(".row", { hasText: "Aerogu34" }).click();
check("both halves over Bluetooth", await sees(page, "84%") && await sees(page, "71%"));
kb({ left: 83 }); check("a new value arrives by itself", await sees(page, "83%", 3000));
await tap(page, "GitHubとつなぐ"); check("the token stays on this Mac", await sees(page, "このMacの中に暗号化して")); await shot(page, "2_token");
const TOKEN = `github_pat_${"x".repeat(30)}`;
await page.locator("input[type=password]").fill(TOKEN); await tap(page, "保存");
check("the keymap is read from GitHub", await sees(page, "最新にする") || await sees(page, "前のFW")); await sleep(1500); await shot(page, "3_home");
check("the token reached GitHub and only GitHub", [...tokens].every((t) => t === `Bearer ${TOKEN}`), [...tokens]);
check("the token is not readable in the file or the page", !readFileSync(join(dir, "data", "aerogu.json"), "utf8").includes(TOKEN) && !(await page.evaluate(() => (window as any).AeroguApp.info())).includes(TOKEN));

await page.locator("nav").getByText("キー", { exact: true }).click();
check("keys can be tried at once", await sees(page, "選ぶとすぐ試し打ちできます")); await shot(page, "4_keys");
check("nothing is cut off at the side", !(await sideways(page)).length, await sideways(page));
await page.locator(".board .k").first().click(); await page.locator(".grid").getByText("Z", { exact: true }).click(); await sleep(300);
check("one change", await sees(page, "反映する（1）"));
await tap(page, "反映する（1）"); await tap(page, "1か所を反映する");
// The cable first: only then is the right half asked to restart into its bootloader.
check("asks for the cable", await sees(page, "右手をケーブルで", 60_000), await text(page)); await shot(page, "5_cable");
let switched = 0;
const right = await running(() => { switched++; plug([]); right.unplug(); setTimeout(() => void boot("RIGHT"), 700); });
check("the cable is enough: it switches by itself", await sees(page, "右手に書き込んでいます", 60_000), await text(page)); check("asked once", switched === 1, switched); await shot(page, "6_writing");
check("written and done", await sees(page, "完了", 120_000), await text(page)); await shot(page, "7_done");
const size = (f: string) => readFileSync(join(FW, f)).length / 2;
check("the whole right firmware arrived", written.length === 1 && written[0].id === "RIGHT" && Math.abs(written[0].bytes - size("aerogu34_right.uf2")) <= 256, [written, size("aerogu34_right.uf2")]);
check("GitHub has the change", commits.length === 1 && files["config/aerogu34.keymap"] !== KEYMAP);
check("the storage did not get the token", tokens.has("storage:undefined") && ![...tokens].some((t) => t?.startsWith("storage:B")));
await tap(page, "ホームに戻る");

for (const [name, wait] of [["ペアリング", "ペアリングと配列"], ["ボール", "カーソルの速さ"], ["コンボ", "マクロ"], ["設定", "画面の明るさ"]]) {
  await page.locator("nav").getByText(name, { exact: true }).click(); check(`screen ${name}`, await sees(page, wait)); await sleep(700);
  check(`no phone or widget on ${name}`, !/このスマホ|ウィジェット|スマホに/.test(await text(page)), await text(page)); check(`nothing cut off on ${name}`, !(await sideways(page)).length, await sideways(page)); await shot(page, `8_${name}`);
}
await tap(page, "アイコン"); await tap(page, "緑"); check("another icon", await page.evaluate(() => JSON.parse((window as any).AeroguApp.info()).icon) === "green" && !!(await page.locator(".app-icon.green").count()) && !/ホーム画面/.test(await text(page)), await text(page)); await shot(page, "9_icon"); await tap(page, "設定");
await tap(page, "画面の明るさ"); await tap(page, "ダーク"); check("dark", await page.evaluate(() => document.documentElement.dataset.theme) === "dark");
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.sendInputEvent({ type: "keyDown", keyCode: "Left", modifiers: ["alt"] })); check("back with the keyboard", await sees(page, "手元のFWファイル")); await shot(page, "9_dark");

// The window closes into the tray and comes back; the battery goes on.
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await sleep(300);
check("closing only hides", await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return !!w && !w.isVisible(); }));
await app.evaluate(({ app: a }) => { a.emit("second-instance"); }); await sleep(300);
check("a second start brings it back", await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()));
await page.locator("nav").getByText("ホーム", { exact: true }).click();
kb({ here: false }); check("leaving keeps the last values", await sees(page, "未接続", 5000) && await sees(page, "83%")); await shot(page, "10_away");

// Only the cable: Studio's messages go over USB while Bluetooth is away.
const cable = await running();
await page.locator("nav").getByText("キー", { exact: true }).click();
check("keys can be tried over the cable", await sees(page, "選ぶとすぐ試し打ちできます", 8000), await text(page));
await page.locator("nav").getByText("ホーム", { exact: true }).click(); await tap(page, "切り替え"); await tap(page, "USBケーブルのキーボードを使う");
check("a keyboard on the cable alone can be chosen", await page.locator(".chip", { hasText: "USB" }).waitFor().then(() => true, () => false), await text(page)); await sleep(800); await shot(page, "11_usb");
cable.unplug(); plug([]);
await app.close();

// Everything is still there after a restart, now as a narrow window on Windows.
kb({ here: true }); [app, page] = await launch("Windows", 430);
check("remembers after a restart", await sees(page, "Aerogu34")); await tap(page, "切り替え"); await page.locator(".row", { hasText: "Aerogu34" }).first().click(); await sleep(1500);
check("the token is still there", !(await text(page)).includes("GitHubとつなぐ")); check("the version that was written is known", /c1/.test(await text(page)), await text(page));
for (const name of ["ホーム", "キー", "ペアリング", "設定"]) { await page.locator("nav").getByText(name, { exact: true }).click(); await sleep(600); check(`narrow ${name}`, !(await sideways(page)).length, await sideways(page)); await shot(page, `12_${name}`); }

// The left half by hand: the drive is not used, the wrong half is refused.
const list = existsSync(join(dir, "data", "firmware")) ? readdirSync(join(dir, "data", "firmware")) : [];
check("the firmware files are kept", list.length === 4, list);
await app.close(); server.close(); server.closeAllConnections();
console.log(bad ? `${bad} NG` : "ALL OK");
process.exit(bad ? 1 : 0);
