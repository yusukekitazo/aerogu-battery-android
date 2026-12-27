// The two custom calls the app makes itself: which firmware is running
// (zmk-feature-device-info) and restarting into the bootloader
// (zmk-module-devtool). Neither needs Studio to be unlocked.
import type { ByteTransport } from "./guard";
import { readSubsystems } from "./guard";
import { bytesField, deframer, fields, frame, varintField } from "./wire";

const request = (id: number, custom: number[]) =>
  frame(Uint8Array.from([...varintField(1, id), ...bytesField(100, custom)]));

/** One call to a custom module: its raw answer, null without one, undefined when the module is missing. */
async function custom(transport: ByteTransport, module: string, payload: number[], timeoutMs: number): Promise<Uint8Array | null | undefined> {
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
  const until = async (done: () => boolean) => {
    const end = Date.now() + timeoutMs;
    while (!done()) {
      const left = end - Date.now();
      if (left <= 0) return false;
      const r = await Promise.race([reader.read(), new Promise<null>((ok) => setTimeout(ok, left, null))]);
      if (!r || r.done) return done();
      feed(r.value);
    }
    return true;
  };
  await writer.write(request(1, bytesField(1, [])));
  if (!(await until(() => subsystems.size > 0))) return undefined;
  const index = [...subsystems].find(([, name]) => name === module)?.[0];
  if (index === undefined) return undefined;
  await writer.write(request(2, bytesField(2, [...varintField(1, index), ...bytesField(2, payload)])));
  await until(() => answers.has(2));
  return answers.get(2) ?? null;
}

/** Resolves true once the request was delivered, false when the keyboard lacks the module. */
export const enterBootloader = async (transport: ByteTransport, timeoutMs = 8000): Promise<boolean> =>
  (await custom(transport, "cormoran__devtool", bytesField(2, []), timeoutMs)) !== undefined;

export interface Build { /** Version of the keyboard's repository, usually a short commit. */ version: string; time: string }

/** The firmware running on the half the phone is connected to; null when it cannot tell. */
export async function readBuild(transport: ByteTransport, timeoutMs = 8000): Promise<Build | null> {
  const reply = await custom(transport, "zmk__device_info", bytesField(1, []), timeoutMs);
  if (!reply) return null;
  // Response.custom.call.payload > device_info > build
  let m: Uint8Array | undefined = reply;
  for (const no of [100, 2, 2, 2, 1]) m = m && fields(m).find((f) => f.no === no)?.bytes;
  if (!m) return null;
  const text = (no: number) => new TextDecoder().decode(fields(m!).find((f) => f.no === no)?.bytes);
  return { version: text(3), time: text(8) };
}

/** The commit in a "git describe" text such as "a7e3ff5", "v1-3-ga7e3ff5" or "a7e3ff5-dirty". */
export const commitOf = (version: string): string | null => /(?:^|-g)([0-9a-f]{7,40})(?:-dirty)?$/.exec(version)?.[1] ?? null;
