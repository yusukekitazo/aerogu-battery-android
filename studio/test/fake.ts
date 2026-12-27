import type { ByteTransport } from "../src/guard";
import { bytesField, deframer, frame, varintField } from "../src/wire";

const u8 = (a: ArrayLike<number>) => Uint8Array.from(a);
const text = (s: string) => new TextEncoder().encode(s);

export const listing = (names: string[]) => u8(bytesField(1, [...varintField(1, 1), ...bytesField(100, bytesField(1,
  names.flatMap((n, i) => bytesField(1, [...(i ? varintField(1, i) : []), ...bytesField(2, text(n))]))))]));

export function fake(answer: (m: Uint8Array) => Uint8Array | null) {
  const seen: Uint8Array[] = [];
  let c!: ReadableStreamDefaultController<Uint8Array>;
  const feed = deframer((m) => { seen.push(m); const a = answer(m); if (a) for (const b of frame(a)) c.enqueue(u8([b])); });
  const t: ByteTransport = {
    label: "x", abortController: new AbortController(),
    readable: new ReadableStream({ start: (x) => { c = x; } }), writable: new WritableStream({ write: feed }),
  };
  return { t, seen };
}
