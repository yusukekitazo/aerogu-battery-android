// aerogu Studio for Mac and Windows: the window with the screens of studio/src, and the icon in the
// menu bar or tray that shows the battery while the window is closed.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, clipboard, dialog, ipcMain, type IpcMainEvent, Menu, nativeImage, nativeTheme, powerSaveBlocker, safeStorage, session, shell, Tray } from "electron";
import { isLow, sentence, valueText } from "./battery";
import { Bridge } from "./bridge";
import { face, type Ink } from "./face";
import { ICONS, Store } from "./store";
import { UsbLink } from "./usb";

const mac = process.platform === "darwin", windows = process.platform === "win32";
const PAGE = pathToFileURL(join(__dirname, "ui", "index.html")).href;
const HIDDEN = "--hidden";
/** Stand-ins for the tests; an installed app has none. */
const pretend = app.isPackaged ? {} : process.env;
if (pretend.AEROGU_TEST_DATA) app.setPath("userData", pretend.AEROGU_TEST_DATA);

let window: BrowserWindow | null = null, tray: Tray | null = null, bridge: Bridge, store: Store;
let leaving = false, awake = -1;

const ground = () => (nativeTheme.shouldUseDarkColors ? "#181818" : "#f0f0f0");
/** Asked once, after the start: the system can take its time to answer. */
let login = false;
const readLogin = () => { login = app.getLoginItemSettings({ args: [HIDDEN] }).openAtLogin; show(); };
const setLogin = (on: boolean) => { app.setLoginItemSettings({ openAtLogin: on, args: [HIDDEN] }); readLogin(); };

function tell(name: string, ...args: unknown[]) {
  if (!window || window.isDestroyed()) return;
  const given = args.map((a) => JSON.stringify(a)).join(",");
  window.webContents.executeJavaScript(`window.${name}&&window.${name}(${given});0`).catch(() => {});
}

// --- window -------------------------------------------------------------------
/** While the app runs: closed, the system shows the one it was installed with. */
function wear() {
  const image = nativeImage.createFromPath(join(__dirname, "icons", `${store.get("icon") ?? ICONS[0]}-${mac ? "mac" : "win"}.png`));
  if (mac) app.dock?.setIcon(image); else window?.setIcon(image);
}

function open() {
  if (mac) void app.dock?.show().then(wear);
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show(); window.focus();
    return;
  }
  const w = (window = new BrowserWindow({
    width: 940, height: 900, minWidth: 430, minHeight: 520, title: "aerogu Studio", backgroundColor: ground(), show: false,
    autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  }));
  if (!mac) wear();
  void w.loadURL(PAGE);
  w.once("ready-to-show", () => w.show());
  w.on("close", (e) => { if (!leaving) { e.preventDefault(); w.hide(); } });
  w.on("hide", () => {
    tell("__aeroguPause");
    if (mac) app.dock?.hide();
    if (windows && !store.get("told")) {
      store.set({ told: true });
      tray?.displayBalloon({ iconType: "info", title: "aerogu Studio", content: "残量をここに出し続けます。終わるときは、このアイコンを右クリックして「終了」を選んでください。" });
    }
  });
  let first = true;
  w.on("show", () => { if (!first) tell("__aeroguResume"); first = false; void bridge.look(); });
  // Its own page only, and the "back" of the mouse, the keyboard and the ball's gesture.
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.on("app-command", (_, command) => { if (command === "browser-backward") tell("__aeroguBack"); });
  w.on("swipe", (_, way) => { if (way === "left") tell("__aeroguBack"); });
  w.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown" || !(mac ? input.meta && input.key === "[" : input.alt && input.key === "ArrowLeft")) return;
    e.preventDefault(); tell("__aeroguBack");
  });
  w.webContents.on("context-menu", (_, at) => {
    if (at.isEditable) Menu.buildFromTemplate([{ role: "cut", label: "切り取り" }, { role: "copy", label: "コピー" }, { role: "paste", label: "貼り付け" }]).popup({ window: w });
  });
}

// --- menu bar, tray -------------------------------------------------------------
function show() {
  if (!tray) return;
  const slots = bridge.slots, fresh = slots.some((s) => s.fresh);
  const ink: Ink = mac ? "template" : nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ? "light" : "dark";
  const image = nativeImage.createEmpty();
  for (const scale of [1, 1.25, 1.5, 2, 3]) {
    const size = 16 * scale;
    image.addRepresentation({ scaleFactor: scale, width: size, height: size, buffer: face(slots, size, ink) });
  }
  if (mac) image.setTemplateImage(true);
  tray.setImage(image);
  const name = store.get("name") ?? "aerogu Studio";
  if (mac) tray.setTitle(fresh ? ` ${slots.map((s) => (slots.length === 1 ? "" : s.label) + valueText(s)).join(" ")}` : "", { fontType: "monospacedDigit" });
  tray.setToolTip([name, slots.length ? sentence(slots) : "", fresh ? "" : "未接続"].filter(Boolean).join("\n"));
  const at = Math.max(0, ...slots.map((s) => s.timeMs));
  const clock = at ? new Date(at).toLocaleTimeString("ja-JP", { hour: "numeric", minute: "2-digit" }) : "";
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `${name}${fresh ? "" : "（未接続）"}`, enabled: false },
    ...slots.map((s) => ({ label: `${sentence([s]).trim()}${isLow(s) ? "　要充電" : ""}`, enabled: false })),
    ...(clock ? [{ label: `${clock} の値`, enabled: false }] : []),
    { type: "separator" },
    { label: "開く", click: open },
    { label: "残量を読み直す", click: () => void bridge.read() },
    { label: mac ? "ログイン時に起動" : "Windowsの起動時に始める", type: "checkbox", checked: login, click: (item) => setLogin(item.checked) },
    { type: "separator" },
    { label: "終了", click: () => app.quit() },
  ]));
}

// --- the page's requests --------------------------------------------------------
const own = (e: IpcMainEvent) => e.senderFrame?.url.split("#")[0] === PAGE;

function act(name: string, args: unknown[]) {
  switch (name) {
    case "openUrl": if (String(args[0]).startsWith("https://github.com/")) void shell.openExternal(String(args[0])); return;
    case "copy": return clipboard.writeText(String(args[0]));
    case "setLogin": return setLogin(args[0] === true);
    case "openBluetooth": void shell.openExternal(mac ? "x-apple.systempreferences:com.apple.BluetoothSettings" : "ms-settings:bluetooth"); return;
    case "askPermission": if (mac) void shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Bluetooth"); return;
    case "keepAwake":
      if (awake >= 0) powerSaveBlocker.stop(awake);
      awake = args[0] === true ? powerSaveBlocker.start("prevent-app-suspension") : -1;
      return;
    case "setToken":
      void bridge.setToken(String(args[0])).catch(() => dialog.showErrorBox("aerogu Studio", "アクセスキーを安全に保存できませんでした。次に開いたとき、もう一度入れてください。"));
      return;
  }
  bridge.do(name, args);
  if (name === "setIcon") wear();
  if (name === "setTheme") nativeTheme.themeSource = look();
}
const look = () => { const t = store.get("theme") ?? "auto"; return t === "auto" ? "system" : t; };

function start() {
  if (pretend.AEROGU_TEST_DATA && process.platform === "linux") safeStorage.setUsePlainTextEncryption(true);
  store = new Store(join(app.getPath("userData"), "aerogu.json"));
  nativeTheme.themeSource = look();
  const exe = windows ? "aerogu-ble.exe" : "aerogu-ble";
  const helper = pretend.AEROGU_TEST_BLE ? JSON.parse(pretend.AEROGU_TEST_BLE) as string[]
    : [app.isPackaged ? join(process.resourcesPath, exe) : join(__dirname, "..", "ble", "target", "release", exe)];
  const ports = pretend.AEROGU_TEST_PORTS;
  bridge = new Bridge(store, {
    system: mac ? "Mac" : windows ? "Windows" : (pretend.AEROGU_TEST_SYSTEM as "Mac") ?? "Linux", tell, changed: show,
    dark: () => nativeTheme.shouldUseDarkColors,
    pickFiles: async () => (await dialog.showOpenDialog(window!, { title: "FWのファイル（.uf2）を選ぶ", properties: ["openFile", "multiSelections"], filters: [{ name: "UF2", extensions: ["uf2"] }] })).filePaths,
    encrypt: async (text) => (await safeStorage.encryptStringAsync(text)).toString("base64"),
    decrypt: async (text) => (await safeStorage.decryptStringAsync(Buffer.from(text, "base64"))).result,
  }, join(app.getPath("userData"), "firmware"),
  new UsbLink(ports ? async () => (existsSync(ports) ? JSON.parse(readFileSync(ports, "utf8")) : []) : undefined),
  helper, pretend.AEROGU_TEST_API, pretend.AEROGU_TEST_DRIVES ? () => JSON.parse(pretend.AEROGU_TEST_DRIVES!) : undefined);

  ipcMain.on("info", (e) => { e.returnValue = own(e) ? bridge.info(login) : "{}"; });
  ipcMain.on("do", (e, name: string, args: unknown[]) => { if (own(e)) act(name, args); });
  ipcMain.on("call", (e, id: number, kind: string, argument: string) => {
    if (own(e)) bridge.call(kind, JSON.parse(argument)).then((r) => tell("__aeroguApp", id, r), () => tell("__aeroguApp", id, { error: "予期しないエラーです" }));
  });
  session.defaultSession.setPermissionRequestHandler((_, __, answer) => answer(false));

  // Copy and paste on a Mac work through this menu.
  Menu.setApplicationMenu(mac ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]) : null);
  tray = new Tray(nativeImage.createFromBitmap(face([], 32, "template"), { width: 32, height: 32, scaleFactor: 2 }));
  if (!mac) tray.on("click", open);
  show();
  nativeTheme.on("updated", () => { window?.setBackgroundColor(ground()); tell("__aeroguTheme", nativeTheme.shouldUseDarkColors); show(); });
  setInterval(() => { if (window?.isVisible()) void bridge.look(); }, 5000);
  void bridge.look();
  setTimeout(readLogin, 3000);
  if (process.argv.includes(HIDDEN) || (mac && app.getLoginItemSettings().wasOpenedAtLogin)) { if (mac) app.dock?.hide(); } else open();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setAppUserModelId("jp.aerogu.studio");
  app.on("second-instance", open);
  app.on("activate", open);
  app.on("window-all-closed", () => {}); // lives on in the menu bar or tray
  app.on("before-quit", () => { leaving = true; bridge?.stop(); });
  void app.whenReady().then(start);
}
