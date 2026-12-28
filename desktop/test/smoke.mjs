// Starts the packaged app on this very system, with nothing simulated, and looks whether every part answers.
// node test/smoke.mjs <path of the .app or the .exe>
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const app = process.argv[2], mac = process.platform === "darwin", PORT = 9333;
let bad = 0;
const check = (name, ok, more = "") => { if (!ok) bad++; console.log(ok ? "ok  " : "NG  ", name, ok ? "" : more); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const run = (exe, ...args) => { try { return execFileSync(exe, args, { encoding: "utf8", timeout: 30_000 }).trim(); } catch { return ""; } };
const pids = () => (mac ? run("pgrep", "-x", "aerogu-ble") : run("powershell.exe", "-NoProfile", "-Command", "(Get-Process aerogu-ble -ErrorAction SilentlyContinue).Id")).split(/\s+/).filter(Boolean).join();
const quit = async () => { if (mac) run("osascript", "-e", 'tell application id "jp.aerogu.studio" to quit'); else run("taskkill", "/F", "/T", "/IM", "aerogu Studio.exe"); await sleep(3000); };

/** Where the app is stuck, for the log. */
function stuck() {
  if (!mac) return;
  const pid = run("pgrep", "-x", "aerogu Studio").split("\n")[0];
  console.log("processes:", run("sh", "-c", "ps ax -o pid,etime,command | grep -i 'aerogu' | grep -v grep"));
  if (pid) console.log(run("sh", "-c", `sample ${pid} 2 -mayDie | sed -n '1,/Thread_/p;/Thread_/q'; sample ${pid} 2 -mayDie | grep -A60 'com.apple.main-thread' | head -90`));
}
async function start() {
  // Through the system, as a double click does: only then is the app itself asked for permissions.
  if (mac) spawn("open", ["-a", app, "--args", `--remote-debugging-port=${PORT}`]); else spawn(app, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: "ignore" }).unref();
  for (let i = 0; i < 25; i++) {
    await sleep(1000);
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 5000 }), page = browser.contexts()[0]?.pages()[0];
      if (page) { await page.locator("nav").waitFor({ timeout: 20_000 }); return { browser, page }; }
      await browser.close();
    } catch { /* not up yet */ }
  }
  stuck();
  throw new Error("the window did not open");
}
const ask = (page, kind) => page.evaluate((k) => new Promise((ok) => {
  const before = window.__aeroguApp;
  window.__aeroguApp = (id, r) => { if (id === 9999) { window.__aeroguApp = before; ok(r); } else before(id, r); };
  window.AeroguApp.call(9999, k, "{}"); setTimeout(() => ok("no answer"), 15_000);
}), kind);
/** The stored key can be read back: GitHub itself answers, not the app for want of a key. */
const opened = async (page) => (await page.evaluate(() => new Promise((ok) => { const b = window.__aeroguApp; window.__aeroguApp = (id, r) => (id === 9997 ? ok(r) : b(id, r)); window.AeroguApp.call(9997, "github", JSON.stringify({ method: "GET", path: "/user", body: null })); setTimeout(() => ok({}), 20_000); }))).body?.includes("message");
const info = (page) => page.evaluate(() => JSON.parse(window.AeroguApp.info()));

let { browser, page } = await start();
mkdirSync("test/out", { recursive: true });
check("first screen", (await page.innerText("#app")).includes("キーボードを選ぶ"), await page.innerText("#app"));
const first = await info(page);
check("knows the system", first.system === (mac ? "Mac" : "Windows"), JSON.stringify(first));
const before = pids(); await sleep(6000);
check("the Bluetooth helper runs and stays up", before && before === pids(), `${before} / ${pids()}`);
const usb = await ask(page, "usbList"); check("the serial ports can be listed", Array.isArray(usb.devices), JSON.stringify(usb));
// Windows writes the key that protects it up to ten seconds later; being killed before that loses it.
await page.evaluate(() => window.AeroguApp.setToken("github_pat_smoke_test_not_a_real_key")); await sleep(mac ? 1500 : 15_000);
check("the key is used right away, and GitHub answers", await opened(page));
console.log("Bluetooth on this machine:", first.bluetooth);
await page.screenshot({ path: `test/out/smoke-${process.platform}.png` });
await browser.close(); await quit();
check("quitting ends the helper too", !pids(), pids());
// More than once: a start that hangs now and then is a bug too.
for (let round = 1; round <= Number(process.env.ROUNDS ?? 4); round++) {
  const begun = Date.now();
  ({ browser, page } = await start());
  check(`start ${round}: the access key is still there (${((Date.now() - begun) / 1000).toFixed(1)} s)`, (await info(page)).hasToken && await opened(page));
  await browser.close(); await quit();
}
process.exit(bad ? 1 : 0);
