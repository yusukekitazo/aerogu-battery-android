// One USB serial port: the running keyboard or its bootloader. Bytes only; what they mean
// is in studio/src. As UsbLink.kt on Android.
import { execFile } from "node:child_process";
import { SerialPort } from "serialport";

export interface PortInfo { path: string; vendorId?: string; productId?: string; serialNumber?: string; pnpId?: string; locationId?: string }
type Answer = { error?: string; id?: string; data?: string };
const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
/** With half a second in between: about 5 seconds. */
const OPEN_AGAIN = 10;
const LOST = "USBの接続が切れました";

/** A keyboard can have several ports: the first one is the one that talks. */
export function firstPorts(ports: PortInfo[]): PortInfo[] {
  const order = (p: PortInfo) => p.pnpId ?? p.path;
  const seen = new Set<string>();
  return ports.filter((p) => p.vendorId && p.productId)
    .sort((a, b) => order(a).localeCompare(order(b), "en", { numeric: true }))
    .filter((p) => {
      // Windows names each port on its own: the part after the last "&" counts the ports of one device.
      const one = p.pnpId?.includes("\\") ? p.pnpId.replace(/&MI_\w\w/i, "").replace(/&[^&\\]*$/, "") : `${p.serialNumber ?? ""}@${p.locationId ?? p.path}`;
      const key = `${p.vendorId}:${p.productId}:${one}`.toLowerCase();
      return !seen.has(key) && !!seen.add(key);
    });
}

/** Windows tells the number of the port, not of the keyboard: that is in the name of the port's parent. */
export function serialOf(parent: string): string {
  const last = /^USB\\VID_\w{4}&PID_\w{4}\\([^\\]+)\s*$/i.exec(parent.trim())?.[1] ?? "";
  return last.includes("&") ? "" : last; // with "&" Windows made it up
}
const parentOf = (pnpId: string) => new Promise<string>((ok) => {
  execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(Get-PnpDeviceProperty -InstanceId $env:AEROGU_PORT -KeyName DEVPKEY_Device_Parent).Data"],
    { env: { ...process.env, AEROGU_PORT: pnpId }, timeout: 10_000, windowsHide: true }, (_, out) => ok(String(out ?? "")));
});

export class UsbLink {
  private port: SerialPort | null = null;
  private got: Buffer[] = [];
  private wake: () => void = () => {};
  private known = new Map<string, PortInfo>();
  private seen = 0;
  private name = "";
  constructor(
    private ports: () => Promise<PortInfo[]> = SerialPort.list,
    private make = (path: string, baudRate: number) => new SerialPort({ path, baudRate, autoOpen: false }),
    private pause = 500,
  ) {}

  async list() {
    const all = firstPorts(await this.ports().catch(() => []));
    this.known = new Map(all.map((p) => [p.path, p]));
    return all.map((p) => ({ name: p.path, vid: parseInt(p.vendorId!, 16), pid: parseInt(p.productId!, 16), serial: true }));
  }

  async open(name: string, baudRate = 115200): Promise<Answer> {
    await this.close();
    if (!this.known.has(name)) await this.list();
    const info = this.known.get(name);
    if (!info) return { error: "キーボードが抜かれました" };
    // On a Mac "cu" is the side for calling out; "tty" would wait for a call.
    const port = this.make(name.replace(/^\/dev\/tty\./, "/dev/cu."), baudRate);
    const attempt = () => new Promise<Error | null>((ok) => port.open((e) => ok(e ?? null)));
    // A board that has just restarted is listed before the system is done setting it up.
    // A running keyboard is not worth the wait: there is Bluetooth, and another app may have it for long.
    const again = info.vendorId?.toLowerCase() === "1d50" ? 0 : OPEN_AGAIN;
    let wrong = await attempt();
    for (let i = 0; wrong && i < again; i++) {
      await wait(this.pause);
      if (!(await this.list()).some((p) => p.name === name)) return { error: "キーボードが抜かれました" };
      wrong = await attempt();
    }
    if (wrong) return { error: "USBを開けませんでした。ほかのアプリやブラウザで、このキーボードを開いていたら閉じてください" };
    this.port = port; this.got = []; this.seen = Date.now(); this.name = name;
    port.on("data", (b: Buffer) => { if (this.port === port) { this.got.push(b); this.wake(); } });
    port.on("error", () => {});
    port.on("close", () => { if (this.port === port) { this.port = null; this.wake(); } });
    await new Promise<void>((ok) => port.set({ dtr: true, rts: true }, () => ok()));
    await wait(100);
    const id = info.pnpId?.includes("\\") ? serialOf(await parentOf(info.pnpId)) : info.serialNumber ?? "";
    return { id };
  }

  /**
   * The "1200 baud touch": the firmware looks at the port every 100 ms and wants to see it open
   * at 1200 baud, then closed; both states last long enough for that here.
   */
  async touch(name: string): Promise<Answer> {
    const opened = await this.open(name, 1200), port = this.port;
    if (opened.error || !port) return { error: opened.error ?? LOST };
    await wait(300);
    await new Promise<void>((ok) => port.set({ dtr: false }, () => ok()));
    await wait(300);
    await this.close();
    return {};
  }

  async write(bytes: Uint8Array): Promise<Answer> {
    const port = this.port;
    if (!port) return { error: LOST };
    const sent = new Promise<boolean>((ok) => { port.write(Buffer.from(bytes), (e) => (e ? ok(false) : port.drain((d) => ok(!d)))); });
    return (await Promise.race([sent, wait(5000).then(() => false)])) ? {} : { error: LOST };
  }

  async read(timeoutMs: number): Promise<Answer> {
    if (!this.got.length && this.port) {
      await new Promise<void>((ok) => { const t = setTimeout(ok, Math.min(timeoutMs, 60_000)); this.wake = () => { clearTimeout(t); ok(); }; });
      this.wake = () => {};
    }
    if (this.got.length) return { data: Buffer.concat(this.got.splice(0)).toString("base64") };
    // Silence looks the same as an unplugged cable, and not every system tells.
    if (this.port && Date.now() - this.seen > 1000) {
      const name = this.name;
      if (!(await this.list()).some((p) => p.name === name) && this.name === name) await this.close();
      this.seen = Date.now();
    }
    return this.port ? {} : { error: LOST };
  }

  async close() {
    const port = this.port;
    this.port = null; this.got = []; this.wake();
    if (port?.isOpen) await Promise.race([new Promise<void>((ok) => port.close(() => ok())), wait(2000)]);
  }
}
