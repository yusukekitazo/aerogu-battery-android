import { crc16, type DfuLine } from "../src/firmware";

export function uf2(data: Uint8Array, start = 0x27000, family = 0xada52840) {
  const n = Math.ceil(data.length / 256), out = new Uint8Array(n * 512), v = new DataView(out.buffer);
  for (let i = 0; i < n; i++) {
    [0x0a324655, 0x9e5d5157, 0x2000, start + i * 256, 256, i, n, family].forEach((x, k) => v.setUint32(i * 512 + k * 4, x, true));
    out.set(data.subarray(i * 256, i * 256 + 256), i * 512 + 32);
    v.setUint32(i * 512 + 508, 0x0ab16f30, true);
  }
  return out;
}

/** The bootloader's side of the serial protocol. `lose` drops or damages single packets. */
export function bootloader(lose: (n: number) => "packet" | "ack" | null = () => null) {
  let expected = 1, count = 0, inside: number[] | null = null, esc = false;
  let size = 0, crc = -1, sd = 0, stopped = false;
  const data: number[] = [], replies: Uint8Array[] = [];
  const got = (body: Uint8Array) => {
    const what = lose(++count);
    if (what === "packet") return;
    const payload = body.subarray(4, -2);
    const good = crc16(body.subarray(0, -2)) === (body.at(-2)! | (body.at(-1)! << 8));
    if (good && (body[0] & 7) === expected) {
      expected = (expected + 1) % 8;
      const v = new DataView(payload.slice().buffer), kind = v.getUint32(0, true);
      if (kind === 3) size = v.getUint32(16, true);
      if (kind === 1) { if (v.getUint16(4, true) !== 0x52) throw new Error("device type"); sd = v.getUint16(14, true); crc = v.getUint16(16, true); }
      if (kind === 4) data.push(...payload.subarray(4));
      if (kind === 5) stopped = true;
    }
    if (what !== "ack") replies.push(Uint8Array.of(0xc0, expected << 3, 0, 0, 0, 0xc0));
  };
  const line: DfuLine = {
    write: async (bytes) => {
      for (const b of bytes) {
        if (b === 0xc0) { if (inside?.length) { got(Uint8Array.from(inside)); inside = null; } else inside = []; }
        else if (inside) { if (b === 0xdb) esc = true; else { inside.push(esc ? (b === 0xdc ? 0xc0 : 0xdb) : b); esc = false; } }
      }
    },
    read: async (ms) => replies.shift() ?? (await new Promise<null>((r) => setTimeout(r, Math.min(ms, 1100), null))),
  };
  return { line, result: () => ({ size, crc, sd, stopped, data: Uint8Array.from(data) }) };
}
