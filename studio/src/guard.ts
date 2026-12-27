// Lets Studio try out key bindings but never write to the keyboard's flash.
// Unknown requests are refused: only what is listed here reaches the keyboard.
import { bytesField, deframer, fields, frame, varintField } from "./wire";

const CORE = [1, 2, 3]; // device info, lock state, lock
const BEHAVIORS = [1, 2];
// get, set binding (memory only), check unsaved, discard, layouts.
// Not 4 = save, 7 = layout, 8-12 = layer add/remove/move/rename.
const KEYMAP = [1, 2, 3, 5, 6];
/** Read-only (and discard) requests of each custom subsystem. */
const CUSTOM: Record<string, number[]> = {
  cormoran__fast_keymap: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  cormoran__runtime_macro: [1, 2, 5, 10],
  cormoran__runtime_combo: [1, 2, 6, 10],
  cormoran__runtime_tapdance: [1, 5, 9, 11],
  cormoran__kscan_diagnostics: [1, 2, 3, 4, 5, 6, 8],
  cormoran__watchdog: [1, 2],
  cormoran__os_detection: [1],
  cormoran__default_layer: [1],
  cormoran__pmw3610: [1, 2],
  cormoran__devtool: [4, 5, 17],
  cormoran_custom_settings: [1, 2, 5],
  cormoran_ble: [1, 5, 8],
  cormoran_rip: [1, 2, 12],
  cormoran_rsr: [3, 4],
  cormoran__physical_layouts: [1],
  zmk__physical_layouts: [1],
  zmk__device_info: [1],
  zmk__settings: [1, 3],
  zmk__input_stream: [1, 2],
};

const only = (message: Uint8Array | undefined, allowed: number[]) => {
  const list = message ? fields(message) : [];
  return list.length > 0 && list.every((f) => allowed.includes(f.no));
};

/** Learns the per-device numbering of custom subsystems from the reply that lists them. */
export function readSubsystems(response: Uint8Array, into: Map<number, string>): void {
  const pick = (m: Uint8Array | undefined, no: number) => (m ? fields(m).find((f) => f.no === no)?.bytes : undefined);
  const list = pick(pick(pick(response, 1), 100), 1);
  if (!list) return;
  for (const { no, bytes } of fields(list)) {
    if (no !== 1 || !bytes) continue;
    const info = fields(bytes);
    const name = info.find((f) => f.no === 2)?.bytes;
    if (name) into.set(info.find((f) => f.no === 1)?.value ?? 0, new TextDecoder().decode(name));
  }
}

export function isAllowed(request: Uint8Array, subsystems: Map<number, string>, allowReset = false): boolean {
  try {
    const parts = fields(request).filter((f) => f.no !== 1);
    if (parts.length !== 1 || !parts[0].bytes) return false;
    const { no, bytes } = parts[0];
    if (no === 3) return only(bytes, allowReset ? [...CORE, 4] : CORE);
    if (no === 4) return only(bytes, BEHAVIORS);
    if (no === 5) return only(bytes, KEYMAP);
    if (no !== 100) return false;
    const custom = fields(bytes!);
    if (custom.length !== 1) return false;
    if (custom[0].no === 1) return true;
    if (custom[0].no !== 2 || !custom[0].bytes) return false;
    const call = fields(custom[0].bytes);
    if (call.filter((f) => f.no === 1).length > 1 || call.filter((f) => f.no === 2).length !== 1) return false;
    const name = subsystems.get(call.find((f) => f.no === 1)?.value ?? 0);
    return name !== undefined && Object.hasOwn(CUSTOM, name) && only(call.find((f) => f.no === 2)!.bytes, CUSTOM[name]);
  } catch {
    return false;
  }
}

function isUnknownModule(request: Uint8Array, subsystems: Map<number, string>): boolean {
  try {
    const custom = fields(request).find((f) => f.no === 100)?.bytes;
    const call = custom && fields(custom).find((f) => f.no === 2)?.bytes;
    if (!call) return false;
    const name = subsystems.get(fields(call).find((f) => f.no === 1)?.value ?? 0);
    return name === undefined || !Object.hasOwn(CUSTOM, name);
  } catch {
    return false;
  }
}

/** Framed "generic error" answer to a refused request. */
export function refusal(request: Uint8Array): Uint8Array {
  let id = 0;
  try { id = fields(request).find((f) => f.no === 1)?.value ?? 0; } catch { /* unreadable: id 0 */ }
  const meta = varintField(2, 0); // meta.Response.simple_error = GENERIC
  return frame(Uint8Array.from(bytesField(1, [...varintField(1, id), ...bytesField(2, meta)])));
}

export interface ByteTransport {
  label: string;
  abortController: AbortController;
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
}

/** `onRefused` gets false for reads of modules this app does not know.
 * `allowReset` is set only after the user agreed to clear the stored keymap. */
export function guard<T extends ByteTransport>(inner: T, onRefused: (isWrite: boolean) => void, allowReset = false): T {
  const subsystems = new Map<number, string>();
  let controller: ReadableStreamDefaultController<Uint8Array>;
  const reader = inner.readable.getReader();
  const writer = inner.writable.getWriter();
  const readable = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      const watch = deframer((m) => { try { readSubsystems(m, subsystems); } catch { /* not a list */ } });
      void (async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            watch(value);
            c.enqueue(value);
          }
          c.close();
        } catch (e) {
          c.error(e);
        }
      })();
    },
    cancel: (reason) => reader.cancel(reason),
  });
  const ready: Uint8Array[] = [];
  const collect = deframer((m) => ready.push(m));
  const writable = new WritableStream<Uint8Array>({
    async write(chunk) {
      collect(chunk);
      for (let m = ready.shift(); m; m = ready.shift()) {
        if (isAllowed(m, subsystems, allowReset)) await writer.write(frame(m));
        else { onRefused(!isUnknownModule(m, subsystems)); controller.enqueue(refusal(m)); }
      }
    },
    close: () => writer.close(),
    abort: (reason) => writer.abort(reason),
  });
  return { ...inner, readable, writable };
}
