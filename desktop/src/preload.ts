// What the screens of studio/src may ask for: the same functions as on Android (StudioActivity.kt, StudioLink.kt).
import { contextBridge, ipcRenderer } from "electron";

const act = (name: string) => (...args: unknown[]) => ipcRenderer.send("do", name, args);
const names = ["select", "save", "setTheme", "setIcon", "watch", "copy", "setToken", "openUrl", "openBluetooth", "keepAwake", "stopDrive", "setLogin", "askPermission", "addWidget", "setWidgetTime"];

contextBridge.exposeInMainWorld("AeroguApp", {
  info: () => ipcRenderer.sendSync("info") as string,
  call: (id: number, kind: string, argument: string) => ipcRenderer.send("call", id, kind, argument),
  ...Object.fromEntries(names.map((n) => [n, act(n)])),
});
contextBridge.exposeInMainWorld("AeroguBle", { connect: act("bleOpen"), write: act("bleWrite"), close: act("bleClose") });
