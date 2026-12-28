// The custom calls the app makes itself: which firmware is running
// (zmk-feature-device-info), restarting into the bootloader (zmk-module-devtool)
// and removing pairings (zmk-module-ble-management). None needs Studio to be unlocked.
import type { ByteTransport } from "./guard";
import { readSubsystems } from "./guard";
import { bytesField, deframer, fields, frame, varintField } from "./wire";

const request = (id: number, custom: number[]) =>
  frame(Uint8Array.from([...varintField(1, id), ...bytesField(100, custom)]));

type Call = (payload: number[], timeoutMs?: number) => Promise<Uint8Array | null>;

/** Calls to one custom module: each gives the module's answer, or null without one. Undefined when the module is missing. */
const custom = async (transport: ByteTransport, module: string, timeoutMs: number) => (await modules(transport, timeoutMs))(module);

/** The same for several modules over one connection. */
async function modules(transport: ByteTransport, timeoutMs: number): Promise<(module: string) => Call | undefined> {
  const subsystems = new Map<number, string>();
  const reader = transport.readable.getReader();
  const writer = transport.writable.getWriter();
  const answers = new Map<number, Uint8Array>();
  const feed = deframer((m) => {
    try {
      readSubsystems(m, subsystems);
      const reply = fields(m).find((f) => f.no === 1)?.bytes;
      if (reply) answers.set(fields(reply).find((f) => f.no === 1)?.value ?? 0, reply);
    } catch { /* not for us */ }
  });
  // A read that ran into a timeout stays pending and serves the next call.
  let pending: ReturnType<typeof reader.read> | null = null;
  const until = async (done: () => boolean, ms: number) => {
    const end = Date.now() + ms;
    while (!done()) {
      const left = end - Date.now();
      if (left <= 0) return false;
      pending ??= reader.read();
      const r = await Promise.race([pending, new Promise<null>((ok) => setTimeout(ok, left, null))]);
      if (!r) return done();
      pending = null;
      if (r.done) return done();
      feed(r.value);
    }
    return true;
  };
  await writer.write(request(1, bytesField(1, [])));
  await until(() => subsystems.size > 0, timeoutMs);
  let id = 1;
  return (module) => {
  const index = [...subsystems].find(([, name]) => name === module)?.[0];
  return index === undefined ? undefined : async (payload, ms = timeoutMs) => {
    const own = ++id;
    await writer.write(request(own, bytesField(2, [...varintField(1, index), ...bytesField(2, payload)])));
    await until(() => answers.has(own), ms);
    // Response.custom.call.payload
    let m = answers.get(own);
    for (const no of [100, 2, 2]) m = m && fields(m).find((f) => f.no === no)?.bytes;
    return m ?? null;
  };
  };
}

/** Resolves true once the request was delivered, false when the keyboard lacks the module. */
export async function enterBootloader(transport: ByteTransport, timeoutMs = 8000): Promise<boolean> {
  const call = await custom(transport, "cormoran__devtool", timeoutMs);
  if (!call) return false;
  await call(bytesField(2, []));
  return true;
}

export interface Pairing { index: number; name: string; address: string; connected: boolean; active: boolean }

/** The devices the keyboard is paired with. Null when its firmware cannot tell. */
export async function readPairings(transport: ByteTransport, timeoutMs = 8000): Promise<{ list: Pairing[]; unpair(p: Pairing): Promise<boolean | null> } | null> {
  const call = await custom(transport, "cormoran_ble", timeoutMs);
  const reply = await call?.(bytesField(1, []));
  const found = reply && fields(reply).find((f) => f.no === 2)?.bytes;
  if (!call || !found) return null;
  const list = fields(found).filter((f) => f.no === 1).map(({ bytes }) => {
    const all = fields(bytes!), text = (no: number) => new TextDecoder().decode(all.find((f) => f.no === no)?.bytes);
    const on = (no: number) => !!all.find((f) => f.no === no)?.value;
    return { index: all.find((f) => f.no === 1)?.value ?? 0, name: text(2), address: text(3), connected: on(4), open: on(5), active: on(6) };
  });
  return {
    list: list.filter((p) => !p.open).map(({ open, ...p }) => p),
    /** Null: no answer. Expected for the phone's own pairing, which ends the connection. */
    async unpair(p) {
      const answer = await call(bytesField(4, varintField(1, p.index)));
      if (!answer) return null;
      const done = fields(answer).find((f) => f.no === 5)?.bytes;
      return !!done && !!fields(done).find((f) => f.no === 1)?.value;
    },
  };
}

/** One connection of the keyboard. In the order of the settings: USB, then BT_SEL 0 to 4. */
export interface Host { os: string; paired: boolean; connected: boolean; active: boolean; address: string; name: string }
const OS = ["", "", "Windows", "Mac", "Linux", "iPhone・iPad", "Android"];

/** Null when the firmware can tell nothing. Reads only. */
export async function readHosts(transport: ByteTransport, timeoutMs = 8000): Promise<Host[] | null> {
  const module = await modules(transport, timeoutMs), get = bytesField(1, []);
  const part = (m: Uint8Array | null | undefined, no: number) => m && fields(m).find((f) => f.no === no)?.bytes;
  const slots = part(await module("cormoran_ble")?.(get), 2);
  const state = part(await module("cormoran__os_detection")?.(get), 2);
  if (!slots && !state) return null;
  const num = (m: Uint8Array | null | undefined, no: number) => (m ? fields(m).find((f) => f.no === no)?.value ?? 0 : 0);
  const text = (m: Uint8Array | undefined, no: number) => new TextDecoder().decode(m && fields(m).find((f) => f.no === no)?.bytes);
  const list = (m: Uint8Array | null | undefined, no: number) => (m ? fields(m).filter((f) => f.no === no).map((f) => f.bytes!) : []);
  const usb = part(state, 1);
  return Array.from({ length: 6 }, (_, i) => {
    if (!i) return { os: num(usb, 1) ? OS[num(usb, 2)] ?? "" : "", paired: false, connected: !!num(usb, 1), active: false, address: "", name: "" };
    const slot = list(slots, 1).find((b) => num(b, 1) === i - 1), seen = list(state, 2).find((b) => num(b, 1) === i - 1);
    const paired = slot ? !num(slot, 5) : !!num(seen, 2);
    return {
      os: paired ? OS[num(seen, 6) || num(seen, 4)] ?? "" : "", paired, connected: paired && !!(num(slot, 4) || num(seen, 3)),
      active: slot ? !!num(slot, 6) : !!state && num(state, 3) === i - 1, address: paired ? text(slot, 3) : "", name: text(slot, 2),
    };
  });
}

export interface Build { /** Version of the keyboard's repository, usually a short commit. */ version: string; time: string }

/** The firmware running on the half the phone is connected to; null when it cannot tell. */
export async function readBuild(transport: ByteTransport, timeoutMs = 8000): Promise<Build | null> {
  let m = await (await custom(transport, "zmk__device_info", timeoutMs))?.(bytesField(1, [])) ?? undefined;
  // device_info > build
  for (const no of [2, 1]) m = m && fields(m).find((f) => f.no === no)?.bytes;
  if (!m) return null;
  const text = (no: number) => new TextDecoder().decode(fields(m!).find((f) => f.no === no)?.bytes);
  return { version: text(3), time: text(8) };
}

/** The commit in a "git describe" text such as "a7e3ff5", "v1-3-ga7e3ff5" or "a7e3ff5-dirty". */
export const commitOf = (version: string): string | null => /(?:^|-g)([0-9a-f]{7,40})(?:-dirty)?$/.exec(version)?.[1] ?? null;

/**
 * Some builds carry no commit. Then the build time tells: it lies shortly after the start of its own run,
 * and before the next run started.
 */
export function builtFrom<T extends { time: string }>(builtAt: string, runs: T[]): T | undefined {
  const at = Date.parse(builtAt);
  const before = runs.filter((r) => Date.parse(r.time) <= at).sort((a, b) => Date.parse(b.time) - Date.parse(a.time))[0];
  return before && at - Date.parse(before.time) <= 30 * 60_000 ? before : undefined;
}
