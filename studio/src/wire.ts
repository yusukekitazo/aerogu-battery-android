// Just enough of ZMK Studio's framing and protobuf to inspect requests and
// to send the two requests the flasher needs.
const SOF = 0xab, ESC = 0xac, EOF = 0xad;

export function frame(message: Uint8Array): Uint8Array {
  const out = [SOF];
  for (const b of message) {
    if (b === SOF || b === ESC || b === EOF) out.push(ESC);
    out.push(b);
  }
  out.push(EOF);
  return Uint8Array.from(out);
}

/** Collects bytes in any chunking and calls back with each unescaped message. */
export function deframer(onMessage: (message: Uint8Array) => void): (chunk: Uint8Array) => void {
  let data: number[] | null = null;
  let escaped = false;
  return (chunk) => {
    for (const b of chunk) {
      if (data === null) { if (b === SOF) data = []; continue; }
      if (escaped) { data.push(b); escaped = false; }
      else if (b === ESC) escaped = true;
      else if (b === SOF) data = [];
      else if (b === EOF) { const message = Uint8Array.from(data); data = null; onMessage(message); }
      else data.push(b);
    }
  };
}

export interface Field { no: number; value: number; bytes?: Uint8Array }

/** Top-level fields of a message. Throws on anything malformed. */
export function fields(message: Uint8Array): Field[] {
  let i = 0;
  const varint = () => {
    let result = 0, scale = 1;
    for (let n = 0; n < 10; n++) {
      if (i >= message.length) throw new Error("truncated");
      const b = message[i++];
      result += (b & 0x7f) * scale;
      scale *= 128;
      if (b < 0x80) return result;
    }
    throw new Error("bad varint");
  };
  const take = (n: number) => {
    if (i + n > message.length) throw new Error("truncated");
    return message.subarray(i, (i += n));
  };
  const result: Field[] = [];
  while (i < message.length) {
    const tag = varint();
    const no = Math.floor(tag / 8);
    const type = tag % 8;
    if (no < 1) throw new Error("bad field");
    if (type === 0) result.push({ no, value: varint() });
    else if (type === 2) result.push({ no, value: 0, bytes: take(varint()) });
    else if (type === 5) { take(4); result.push({ no, value: 0 }); }
    else if (type === 1) { take(8); result.push({ no, value: 0 }); }
    else throw new Error("bad wire type");
  }
  return result;
}

export function varintField(no: number, value: number, wireType = 0): number[] {
  const out: number[] = [];
  for (let n of [no * 8 + wireType, value]) {
    while (n > 127) { out.push((n % 128) | 128); n = Math.floor(n / 128); }
    out.push(n);
  }
  return out;
}

export function bytesField(no: number, bytes: ArrayLike<number>): number[] {
  return [...varintField(no, bytes.length, 2), ...Array.from(bytes)];
}
