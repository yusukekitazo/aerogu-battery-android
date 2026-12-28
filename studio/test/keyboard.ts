import type { ByteTransport } from "../src/guard";
import { cells, parseKeymap, sourceDefines } from "../src/keymap";
import { bytesField, deframer, fields, frame, varintField } from "../src/wire";

const NAMES: Record<string, string> = { kp: "Key Press", trans: "Transparent", mo: "Momentary Layer", lt: "Layer-Tap", mt: "Mod-Tap", bt: "Bluetooth", mkp: "Mouse Key Press", sk: "Sticky Key", bootloader: "Bootloader", studio_unlock: "Studio Unlock" };

const profile = (i: number, bonded: number, detected: number, effective: number) => bytesField(2, [...(i ? varintField(1, i) : []), ...varintField(2, bonded), ...varintField(4, detected), ...varintField(6, effective)]);
/** USB empty, Android on 1, a Mac set by hand and in use on 2, Windows on 3, the rest unpaired. */
const HOST_STATE = [...bytesField(1, varintField(2, 1)), ...profile(0, 1, 6, 6), ...profile(1, 1, 5, 3), ...profile(2, 1, 2, 2), ...varintField(3, 1), ...varintField(4, 3)];

/** A keyboard running firmware built from `source`. */
export function keyboard(source: string, locked = false, version = "a7e3ff5") {
  const labels = [...Object.keys(NAMES)];
  const id = (l: string) => { if (!labels.includes(l)) labels.push(l); return labels.indexOf(l) + 100; };
  const defines = sourceDefines(source);
  const bind = (b: number, p: (number | null)[]) => [...varintField(1, b * 2), ...(p[0] ? varintField(2, p[0]) : []), ...(p[1] ? varintField(3, p[1]) : [])];
  const layers = parseKeymap(source).map((l) => l.bindings.map((b) => bind(id(b.label), cells(b, defines))));
  const pairs: (string | null)[] = ["", "Fold", "PC", null, null], unpaired: number[] = [];
  const set: number[][] = [], log: number[] = [];
  let c!: ReadableStreamDefaultController<Uint8Array>;
  const reply = (n: number, sub: number, body: number[]) => { for (const b of frame(Uint8Array.from(bytesField(1, [...varintField(1, n), ...bytesField(sub, body)])))) c.enqueue(Uint8Array.of(b)); };
  const feed = deframer((m) => {
    const [n, call] = fields(m);
    const [r] = fields(call.bytes!);
    log.push(call.no * 100 + r.no);
    if (call.no === 5 && r.no === 1) return reply(n.value, 5, bytesField(1, layers.flatMap((l, i) => bytesField(1, [...varintField(1, i), ...bytesField(2, [65]), ...l.flatMap((b) => bytesField(3, b))]))));
    if (call.no === 5 && r.no === 5) return reply(n.value, 5, varintField(5, 1));
    if (call.no === 5 && r.no === 2) {
      if (locked) return reply(n.value, 2, varintField(2, 1));
      const f = fields(r.bytes!);
      set.push([f.find((x) => x.no === 1)!.value, f.find((x) => x.no === 2)!.value, ...[...f.find((x) => x.no === 3)!.bytes!]]);
      return reply(n.value, 5, varintField(2, 0));
    }
    if (call.no === 4 && r.no === 1) return reply(n.value, 4, bytesField(1, bytesField(1, labels.flatMap((_, i) => (i + 100 < 128 ? [i + 100] : [((i + 100) & 127) | 128, 1])))));
    if (call.no === 4 && r.no === 2) { const i = fields(r.bytes!)[0].value; const l = labels[i - 100]; return reply(n.value, 4, bytesField(2, [...varintField(1, i), ...bytesField(2, new TextEncoder().encode(NAMES[l] ?? l.toUpperCase()))])); }
    if (call.no === 100 && r.no === 1) return reply(n.value, 100, bytesField(1, ["cormoran__devtool", "zmk__device_info", "cormoran_ble", "cormoran__os_detection"].flatMap((name, i) => bytesField(1, [...varintField(1, i + 3), ...bytesField(2, new TextEncoder().encode(name))]))));
    if (call.no === 100 && r.no === 2 && fields(r.bytes!)[0].value === 4) return reply(n.value, 100, bytesField(2, [...varintField(1, 4), ...bytesField(2, bytesField(2, bytesField(1, [...bytesField(3, new TextEncoder().encode(version)), ...bytesField(8, new TextEncoder().encode("2026-12-19T03:00:00Z"))])))]));
    if (call.no === 100 && r.no === 2 && fields(r.bytes!)[0].value === 5) {
      const [q] = fields(fields(r.bytes!)[1].bytes!), text = (t: string) => [...new TextEncoder().encode(t)];
      const answer = (b: number[]) => reply(n.value, 100, bytesField(2, [...varintField(1, 5), ...bytesField(2, b)]));
      if (q.no === 1) return answer(bytesField(2, pairs.flatMap((name, i) => bytesField(1, [...(i ? varintField(1, i) : []), ...bytesField(2, text(name ?? "")), ...bytesField(3, text(`AA:BB:CC:DD:EE:0${i} (public)`)), ...varintField(name === null ? 5 : 4, 1), ...(i === 1 ? varintField(6, 1) : [])]))));
      const i = fields(q.bytes!)[0].value;
      pairs[i] = null; unpaired.push(i);
      return i === 1 ? undefined : answer(bytesField(5, varintField(1, 1))); // 1 is this phone: the link drops
    }
    if (call.no === 100 && r.no === 2 && fields(r.bytes!)[0].value === 6) return reply(n.value, 100, bytesField(2, [...varintField(1, 6), ...bytesField(2, bytesField(2, HOST_STATE))]));
    reply(n.value, call.no, varintField(r.no, 1));
  });
  const t: ByteTransport = { label: "x", abortController: new AbortController(), readable: new ReadableStream({ start: (x) => { c = x; } }), writable: new WritableStream({ write: feed }) };
  return { t, pairs, unpaired, set, log, id, bind, layers };
}

