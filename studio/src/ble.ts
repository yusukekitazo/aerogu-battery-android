// Studio RPC over the Android app's native GATT connection. The native side
// only ever talks to the keyboard chosen in the app, so there is no picker.
import type { ByteTransport } from "./guard";

/** Implemented by StudioLink.kt, and by desktop/src/ble.ts. Results arrive through `__aeroguBle`. */
export interface NativeBle { connect(): void; write(base64: string): void; close(): void }
declare global {
  interface Window {
    AeroguBle?: NativeBle;
    __aeroguBle?: (event: "open" | "data" | "written" | "closed", payload: string) => void;
  }
}

const encode = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

let cable: (() => Promise<ByteTransport | null>) | null = null;
/** Mac and Windows: a way to ask over the USB cable first. */
export const preferCable = (way: typeof cable) => { cable = way; };

export async function connectNative(): Promise<ByteTransport> {
  return (await cable?.().catch(() => null)) ?? overBluetooth();
}

function overBluetooth(): Promise<ByteTransport> {
  const native = window.AeroguBle!;
  return new Promise((resolve, reject) => {
    const abortController = new AbortController();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    let open = false, ended = false;
    let pending: { resolve: () => void; reject: (e: Error) => void } | null = null;
    const end = (message: string) => {
      if (ended) return;
      ended = true;
      const error = new Error(message || "Bluetooth接続が切れました");
      pending?.reject(error);
      pending = null;
      if (open) try { controller.close(); } catch { /* already closed */ }
      else reject(error);
    };
    const readable = new ReadableStream<Uint8Array>({ start: (c) => { controller = c; } });
    const writable = new WritableStream<Uint8Array>({
      write: (chunk) => new Promise<void>((ok, fail) => {
        if (ended) return fail(new Error("Bluetooth接続が切れました"));
        pending = { resolve: ok, reject: fail };
        native.write(encode(chunk));
      }),
    });
    window.__aeroguBle = (event, payload) => {
      if (event === "open") { open = true; resolve({ label: payload, abortController, readable, writable }); }
      else if (event === "data") { if (!ended) controller.enqueue(decode(payload)); }
      else if (event === "written") { const p = pending; pending = null; p?.resolve(); }
      else end(payload);
    };
    abortController.signal.addEventListener("abort", () => { native.close(); end(""); });
    native.connect();
  });
}
