// Asks the keyboard to restart into its UF2 bootloader over Bluetooth, using
// the devtool module (cormoran/zmk-module-devtool, EnterBootloaderRequest).
import type { ByteTransport } from "./guard";
import { readSubsystems } from "./guard";
import { bytesField, deframer, frame, varintField } from "./wire";

const request = (id: number, custom: number[]) =>
  frame(Uint8Array.from([...varintField(1, id), ...bytesField(100, custom)]));

/** Resolves true once the request was delivered, false when the keyboard lacks the module. */
export async function enterBootloader(transport: ByteTransport, timeoutMs = 8000): Promise<boolean> {
  const subsystems = new Map<number, string>();
  const reader = transport.readable.getReader();
  const writer = transport.writable.getWriter();
  let answered = 0;
  const feed = deframer((m) => { answered++; try { readSubsystems(m, subsystems); } catch { /* ignore */ } });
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
  if (!(await until(() => subsystems.size > 0))) return false;
  const index = [...subsystems].find(([, name]) => name === "cormoran__devtool")?.[0];
  if (index === undefined) return false;
  const before = answered;
  const payload = bytesField(2, []); // Request.enter_bootloader = {}
  await writer.write(request(2, bytesField(2, [...varintField(1, index), ...bytesField(2, payload)])));
  await until(() => answered > before);
  return true;
}
