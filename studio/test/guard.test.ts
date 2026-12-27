import assert from "node:assert/strict";
import test from "node:test";
import { enterBootloader } from "../src/bootloader";
import { guard, isAllowed, readSubsystems, type ByteTransport } from "../src/guard";
import { bytesField, deframer, fields, frame, varintField } from "../src/wire";

const u8 = (a: number[]) => Uint8Array.from(a);
const req = (sub: number, inner: number[], id = 7) => u8([...varintField(1, id), ...bytesField(sub, inner)]);
const custom = (index: number, payload: number[]) =>
  req(100, bytesField(2, [...(index ? varintField(1, index) : []), ...bytesField(2, payload)]));
const text = (s: string) => new TextEncoder().encode(s);
const listing = (names: string[]) => u8(bytesField(1, [...varintField(1, 1), ...bytesField(100, bytesField(1,
  names.flatMap((n, i) => bytesField(1, [...(i ? varintField(1, i) : []), ...bytesField(2, text(n))]))))]));
const names = ["cormoran__fast_keymap", "cormoran__devtool", "cormoran_ble", "someone_else"];
const subs = new Map<number, string>();
readSubsystems(listing(names), subs);

test("subsystem list", () => assert.deepEqual([...subs], names.map((n, i) => [i, n])));

test("trying a key is allowed, everything stored on the keyboard is not", () => {
  const binding = bytesField(2, [...varintField(1, 1), ...varintField(2, 3)]);
  assert.ok(isAllowed(req(5, binding), subs));
  assert.ok(isAllowed(req(5, varintField(5, 1)), subs)); // discard
  for (const no of [4, 7]) assert.ok(!isAllowed(req(5, varintField(no, 1)), subs));
  for (const no of [8, 9, 10, 11, 12]) assert.ok(!isAllowed(req(5, bytesField(no, [])), subs));
  assert.ok(!isAllowed(req(3, varintField(4, 1)), subs)); // reset_settings
  assert.ok(!isAllowed(req(5, [...binding, ...varintField(4, 1)]), subs)); // save hidden behind another
  assert.ok(!isAllowed(u8([...req(5, binding), ...bytesField(5, varintField(4, 1))]), subs)); // merged twice
  assert.ok(!isAllowed(u8([0xff]), subs));
});

test("custom subsystems", () => {
  assert.ok(isAllowed(custom(0, varintField(1, 1)), subs));
  assert.ok(!isAllowed(custom(0, bytesField(12, [])), subs));
  assert.ok(isAllowed(custom(2, bytesField(1, [])), subs));
  assert.ok(!isAllowed(custom(2, bytesField(4, [])), subs)); // unpair
  assert.ok(!isAllowed(custom(1, bytesField(2, [])), subs)); // bootloader
  assert.ok(!isAllowed(custom(3, bytesField(1, [])), subs)); // unknown subsystem
  assert.ok(!isAllowed(custom(9, bytesField(1, [])), subs));
  assert.ok(!isAllowed(custom(0, []), subs));
});

function fake(answer: (m: Uint8Array) => Uint8Array | null) {
  const seen: Uint8Array[] = [];
  let c!: ReadableStreamDefaultController<Uint8Array>;
  const feed = deframer((m) => { seen.push(m); const a = answer(m); if (a) for (const b of frame(a)) c.enqueue(u8([b])); });
  const t: ByteTransport = {
    label: "x", abortController: new AbortController(),
    readable: new ReadableStream({ start: (x) => { c = x; } }), writable: new WritableStream({ write: feed }),
  };
  return { t, seen };
}

test("guarded stream: refused requests get an answer and never reach the keyboard", async () => {
  const { t, seen } = fake(() => listing(names));
  let refused = 0;
  const g = guard(t, () => refused++);
  const w = g.writable.getWriter();
  const save = req(5, varintField(4, 1), 0xab); // id needs escaping
  for (const b of frame(save)) await w.write(u8([b]));
  const got: Uint8Array[] = [];
  const feed = deframer((m) => got.push(m));
  const r = g.readable.getReader();
  while (!got.length) feed((await r.read()).value!);
  assert.equal(seen.length, 0);
  assert.equal(refused, 1);
  const answer = fields(fields(got[0])[0].bytes!);
  assert.equal(answer.find((f) => f.no === 1)!.value, 0xab);
  assert.deepEqual([...answer.find((f) => f.no === 2)!.bytes!], [0x10, 0]);
  await w.write(frame(req(5, varintField(1, 1))));
  assert.equal(seen.length, 1);
});

test("bootloader request", async () => {
  const { t, seen } = fake(() => listing(names));
  assert.equal(await enterBootloader(t, 500), true);
  assert.deepEqual([...seen[1]], [8, 2, 0xa2, 6, 6, 0x12, 4, 8, 1, 0x12, 2, 0x12, 0].map((x, i) => (i === 4 ? 8 : i === 6 ? 6 : x)));
  assert.equal(await enterBootloader(fake(() => listing(["cormoran_ble"])).t, 500), false);
  assert.equal(await enterBootloader(fake(() => null).t, 100), false);
});
