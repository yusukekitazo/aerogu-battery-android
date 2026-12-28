// Starts the packaged app on this very system, with nothing simulated, and looks whether every part answers.
// node test/smoke.mjs <path of the .app or the .exe>
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const app = process.argv[2], mac = process.platform === "darwin", PORT = 9333;
let bad = 0;
const check = (name, ok, more = "") => { if (!ok) bad++; console.log(ok ? "ok  " : "NG  ", name, ok ? "" : more); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const run = (exe, ...args) => { try { return execFileSync(exe, args, { encoding: "utf8" }).trim(); } catch { return ""; } };
const pids = () => (mac ? run("pgrep", "-x", "aerogu-ble") : run("powershell.exe", "-NoProfile", "-Command", "(Get-Process aerogu-ble -ErrorAction SilentlyContinue).Id")).split(/\s+/).filter(Boolean).join();
const quit = async () => { if (mac) run("osascript", "-e", 'tell application id "jp.aerogu.studio" to quit'); else run("taskkill", "/F", "/T", "/IM", "aerogu Studio.exe"); await sleep(3000); };

async function start() {
  // Through the system, as a double click does: only then is the app itself asked for permissions.
  if (mac) spawn("open", ["-a", app, "--args", `--remote-debugging-port=${PORT}`]); else spawn(app, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: "ignore" }).unref();
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`), page = browser.contexts()[0]?.pages()[0];
      if (page) { await page.locator("nav").waitFor({ timeout: 20_000 }); return { browser, page }; }
      await browser.close();
    } catch { /* not up yet */ }
  }
  throw new Error("the window did not open");
}
const ask = (page, kind) => page.evaluate((k) => new Promise((ok) => {
  const before = window.__aeroguApp;
  window.__aeroguApp = (id, r) => { if (id === 9999) { window.__aeroguApp = before; ok(r); } else before(id, r); };
  window.AeroguApp.call(9999, k, "{}"); setTimeout(() => ok("no answer"), 15_000);
}), kind);
const info = (page) => page.evaluate(() => JSON.parse(window.AeroguApp.info()));

let { browser, page } = await start();
mkdirSync("test/out", { recursive: true });
check("first screen", (await page.innerText("#app")).includes("キーボードを選ぶ"), await page.innerText("#app"));
const first = await info(page);
check("knows the system", first.system === (mac ? "Mac" : "Windows"), JSON.stringify(first));
const before = pids(); await sleep(6000);
check("the Bluetooth helper runs and stays up", before && before === pids(), `${before} / ${pids()}`);
const usb = await ask(page, "usbList"); check("the serial ports can be listed", Array.isArray(usb.devices), JSON.stringify(usb));
const online = await page.evaluate(() => new Promise((ok) => { const b = window.__aeroguApp; window.__aeroguApp = (id, r) => (id === 9998 ? ok(r) : b(id, r)); window.AeroguApp.call(9998, "github", JSON.stringify({ method: "GET", path: "/zen", body: null })); }));
check("GitHub answers", online.status > 0, JSON.stringify(online));
// Windows writes the key that protects it up to ten seconds later; being killed before that loses it.
await page.evaluate(() => window.AeroguApp.setToken("github_pat_smoke_test_not_a_real_key")); await sleep(mac ? 1500 : 15_000);
console.log("Bluetooth on this machine:", first.bluetooth);
await page.screenshot({ path: `test/out/smoke-${process.platform}.png` });
await browser.close(); await quit();
check("quitting ends the helper too", !pids(), pids());
({ browser, page } = await start());
check("the access key survives a restart", (await info(page)).hasToken);
await browser.close(); await quit();
process.exit(bad ? 1 : 0);
