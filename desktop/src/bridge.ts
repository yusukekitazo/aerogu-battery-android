// Answers the screens. As StudioActivity.kt on Android; nothing here knows about windows.
import { readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { isLow, isUnstable, record, shown, type Slot } from "./battery";
import { Ble, type Found } from "./ble";
import { Drive } from "./drive";
import { Github, keep, Problem, safeName } from "./github";
import { ICONS, type Store, type Theme } from "./store";
import { check } from "./uf2";
import type { UsbLink } from "./usb";

/** What only the shell (main.ts) can do. */
export interface Shell {
  system: "Mac" | "Windows" | "Linux";
  /** Runs `window[name](...args)` in the page, if there is one. */
  tell(name: string, ...args: unknown[]): void;
  dark(): boolean;
  pickFiles(): Promise<string[]>;
  encrypt(text: string): Promise<string>;
  /** Can take long: the system may ask the user first. */
  decrypt(text: string): Promise<string>;
  /** New battery values, or another keyboard. */
  changed(): void;
}
const BUSY = 20_000;
const MAX = 4 * 1024 * 1024;

export class Bridge {
  private ble: Ble;
  private drive: Drive;
  private found: Found = { on: true, devices: [] };
  private watching = false;
  private lastError: string | null | undefined;
  private reading: (() => void)[] = [];
  /** Null: the system does not hand it out. */
  private token: Promise<string | null> = Promise.resolve(null);
  /** One thing at a time, in the order asked, as on Android. */
  private queue: Promise<unknown> = Promise.resolve();
  /** When the last whole reading arrived. */
  readAt = 0;

  constructor(private store: Store, private shell: Shell, private firmware: string, private usb: UsbLink, helper: string[], private api?: string, roots?: () => string[]) {
    this.ble = new Ble(helper, {
      battery: (device, readings, error) => {
        if (device !== store.get("address")) return;
        // The same failure over and over is no news.
        const news = error === null || error !== this.lastError;
        this.lastError = error;
        if (news) {
          if (error === null) this.readAt = Date.now();
          store.set({ slots: record(this.slots, readings, error, Date.now()) });
          shell.changed();
        }
        if (this.reading.length) for (const done of this.reading.splice(0)) done();
        else if (news && this.watching) shell.tell("__aeroguBattery", this.battery());
      },
      studio: (event, payload) => shell.tell("__aeroguBle", event, event === "open" ? store.get("name") ?? "keyboard" : payload),
    });
    this.drive = new Drive((text) => shell.tell("__aeroguProgress", text), roots);
    this.ble.follow(this.address);
    const kept = store.get("token");
    if (kept) this.token = shell.decrypt(kept).catch(() => null);
  }

  get slots(): Slot[] { return this.store.get("slots") ?? []; }
  /** Of the keyboard over Bluetooth; one that was chosen on the cable has none. */
  private get address(): string { const a = this.store.get("address") ?? ""; return a.startsWith("usb:") ? "" : a; }

  private battery() {
    return {
      error: this.lastError ?? null,
      slots: this.slots.map((s) => ({ label: s.label, percent: shown(s), fresh: s.fresh, low: isLow(s), unstable: isUnstable(s), timeMs: s.timeMs })),
    };
  }

  info(login: boolean): string {
    const s = this.store, name = s.get("name") ?? "", address = s.get("address") ?? null;
    const devices = [...this.found.devices];
    // It stays in the list while it sleeps.
    if (address && !devices.some((d) => d.address === address)) devices.push({ address, name });
    return JSON.stringify({
      system: this.shell.system, login, open: null, theme: s.get("theme") ?? "auto", icon: s.get("icon") ?? ICONS[0], live: true, minutes: 0, dark: this.shell.dark(),
      permission: true, bluetooth: this.found.on, devices, address, name, hasToken: this.store.get("token") !== undefined, slots: this.battery().slots,
      target: s.load("target"), job: s.load("job"), project: s.load("project"), versions: s.load("versions"), hosts: s.load("hosts"),
    });
  }

  /** Looks which keyboards are connected, and tells the page when that changed. */
  async look() {
    const now = await this.ble.list();
    if (JSON.stringify(now) === JSON.stringify(this.found)) return;
    this.found = now;
    this.shell.tell("__aeroguDevices");
  }

  do(name: string, args: unknown[]) {
    const text = (n: number) => String(args[n] ?? "");
    switch (name) {
      case "select":
        this.store.select(text(0), text(1));
        this.lastError = undefined;
        this.ble.follow(this.address);
        return this.shell.changed();
      case "save": return this.store.save(text(0), text(1), text(2));
      case "setTheme": if (["auto", "light", "dark"].includes(text(0))) this.store.set({ theme: text(0) as Theme }); return;
      case "setIcon": if (ICONS.includes(text(0))) this.store.set({ icon: text(0) }); return;
      case "watch": this.watching = args[0] === true; return;
      case "stopDrive": return this.drive.stop();
      case "bleOpen": return this.ble.open(this.address);
      case "bleWrite": return this.ble.write(text(0));
      case "bleClose": return this.ble.close();
    }
  }

  /** Usable at once; kept once the system has encrypted it. */
  async setToken(token: string) {
    this.token = Promise.resolve(token);
    this.store.set({ token: await this.shell.encrypt(token) });
  }

  call(kind: string, argument: any): Promise<object> {
    if (kind === "battery") return this.read();
    // Writing does not wait for a read that is still listening.
    if (kind === "usbWrite") return this.perform(kind, argument);
    const work = this.queue.then(() => this.perform(kind, argument));
    this.queue = work.catch(() => {});
    return work;
  }

  /** Asks for the battery now. */
  async read() {
    if (this.address) await new Promise<void>((ok) => {
      this.reading.push(ok);
      setTimeout(ok, BUSY);
      this.ble.follow(this.address);
    });
    return this.battery();
  }

  private file(name: string): Uint8Array {
    let names: string[] = [];
    try { names = readdirSync(this.firmware); } catch { /* none yet */ }
    if (!names.includes(name)) throw new Problem("FWのファイルがありません。はじめからやり直してください");
    return new Uint8Array(readFileSync(join(this.firmware, name)));
  }

  private async perform(kind: string, a: any): Promise<object> {
    // The system refused to hand out the key: the same as one that GitHub does not take.
    if (kind === "github" && (await this.token) === null) return { status: 401, body: "" };
    const github = async () => new Github((await this.token) ?? "", this.api);
    const said = (e: unknown, other: string) => (e instanceof Problem ? e.message : other);
    switch (kind) {
      case "github": return (await github()).request(a.method, a.path, a.body ?? null);
      case "download":
        try { return { files: await (await github()).download(a.repo, a.artifact, a.digest ?? null, this.firmware) }; }
        catch (e) { return { files: [], error: said(e, "ダウンロードできません") }; }
      case "image":
        try {
          const data = this.file(a.file), wrong = check(data);
          if (wrong) throw new Problem(wrong);
          return { data: Buffer.from(data).toString("base64") };
        } catch (e) { return { error: said(e, "FWのファイルを読めません") }; }
      case "pickFile": return this.pick();
      case "usbList": return { devices: await this.usb.list() };
      case "usbOpen": return this.usb.open(a.name);
      case "usbTouch": return this.usb.touch(a.name);
      case "usbWrite": return this.usb.write(Buffer.from(a.data, "base64"));
      case "usbRead": return this.usb.read(a.timeout);
      case "usbClose": await this.usb.close(); return {};
      case "flash":
        try { return { ok: true, message: await this.drive.flash(a.file, this.file(a.file)) }; }
        catch (e) { return { ok: false, message: said(e, "書き込めませんでした") }; }
      default: throw new Error(kind);
    }
  }

  /** Copies one or both halves' files of the user's choice to where the downloaded ones go. */
  private async pick(): Promise<object> {
    const paths = await this.shell.pickFiles();
    if (!paths.length) return {};
    try {
      if (paths.length > 2) throw new Problem("一度に選べるのは、左右の2つまでです");
      const files = paths.map((p) => ({ name: safeName(basename(p)), data: new Uint8Array(readFileSync(p)) }));
      if (new Set(files.map((f) => f.name)).size < files.length) throw new Problem("同じ名前のファイルが2つあります");
      for (const f of files) {
        const wrong = f.data.length > MAX ? "ファイルが大きすぎます" : check(f.data);
        if (wrong) throw new Problem(`${f.name}: ${wrong}`);
      }
      keep(this.firmware, files);
      return { files: files.map((f) => ({ name: f.name, size: f.data.length })) };
    } catch (e) { return { error: e instanceof Problem ? e.message : "ファイルを読めません" }; }
  }

  stop() { this.ble.stop(); void this.usb.close(); }
}
