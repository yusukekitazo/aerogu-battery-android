// The keyboard's USB serial port, through the app (UsbLink.kt).
import type { ByteTransport } from "./guard";
import type { DfuLine } from "./firmware";

export interface UsbDevice { name: string; vid: number; pid: number; serial: boolean }
type Call = <T>(kind: string, argument?: unknown) => Promise<T>;

const encode = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
export const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seeed's, Adafruit's and the shared ID of the Adafruit nRF52 bootloader. */
export const isBootloader = (d: UsbDevice) => d.vid === 0x2886 || d.vid === 0x239a || (d.vid === 0x16c0 && d.pid === 0x27dd);
/** Bootloader IDs of nRF52840 boards common in keyboards, from Adafruit_nRF52_Bootloader: XIAO, XIAO Sense, nice!nano. */
const NRF52840 = ["2886:0044", "2886:0045", "239a:00b3"];
const hex = (n: number) => n.toString(16).padStart(4, "0");
export const isKnownBoard = (d: UsbDevice) => NRF52840.includes(`${hex(d.vid)}:${hex(d.pid)}`);
/** ZMK's own ID: the running keyboard. */
export const isKeyboard = (d: UsbDevice) => d.vid === 0x1d50 && d.pid === 0x615e;

export class Usb {
  constructor(private call: Call) {}
  async list(): Promise<UsbDevice[]> { return (await this.call<{ devices: UsbDevice[] }>("usbList")).devices; }

  /** Asks Android's permission when needed. `id` is the half's own serial number. */
  async open(d: UsbDevice): Promise<DfuLine & { id: string; close(): Promise<void> }> {
    const r = await this.call<{ id?: string; error?: string }>("usbOpen", { name: d.name });
    if (r.error !== undefined) throw new Error(r.error);
    return {
      id: r.id ?? "",
      write: async (bytes) => { const w = await this.call<{ error?: string }>("usbWrite", { data: encode(bytes) }); if (w.error) throw new Error(w.error); },
      read: async (timeoutMs) => {
        const got = await this.call<{ data?: string; error?: string }>("usbRead", { timeout: Math.max(1, Math.round(timeoutMs)) });
        if (got.error) throw new Error(got.error);
        return got.data ? decode(got.data) : null;
      },
      close: async () => { await this.call("usbClose"); },
    };
  }

  /** Asks a running board for its bootloader the Arduino way. Null, or why that was not possible. */
  async touch(d: UsbDevice): Promise<string | null> { return (await this.call<{ error?: string }>("usbTouch", { name: d.name })).error ?? null; }

  /** The same port for Studio messages, while the keyboard is running. */
  async transport(d: UsbDevice): Promise<ByteTransport> {
    const line = await this.open(d);
    const abortController = new AbortController();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const readable = new ReadableStream<Uint8Array>({ start: (c) => { controller = c; } });
    const writable = new WritableStream<Uint8Array>({ write: (b) => line.write(b) });
    void (async () => {
      try {
        while (!abortController.signal.aborted) { const b = await line.read(100); if (b) controller.enqueue(b); }
      } catch { /* unplugged, or restarted into its bootloader */ }
      try { controller.close(); } catch { /* closed already */ }
      await line.close();
    })();
    return { label: d.name, abortController, readable, writable };
  }
}
