import type { ByteTransport } from "../src/guard";
import { cells, parseKeymap, sourceDefines } from "../src/keymap";
import { bytesField, deframer, fields, frame, varintField } from "../src/wire";

const NAMES: Record<string, string> = { kp: "Key Press", trans: "Transparent", mo: "Momentary Layer", lt: "Layer-Tap", mt: "Mod-Tap", bt: "Bluetooth", mkp: "Mouse Key Press", sk: "Sticky Key", bootloader: "Bootloader", studio_unlock: "Studio Unlock" };

const profile = (i: number, bonded: number, detected: number, effective: number) => bytesField(2, [...(i ? varintField(1, i) : []), ...varintField(2, bonded), ...varintField(4, detected), ...varintField(6, effective)]);
/** USB empty, Android on 1, a Mac set by hand and in use on 2, Windows on 3, the rest unpaired. */
const HOST_STATE = [...bytesField(1, varintField(2, 1)), ...profile(0, 1, 6, 6), ...profile(1, 1, 5, 3), ...profile(2, 1, 2, 2), ...varintField(3, 1), ...varintField(4, 3)];

const words = (t: string) => [...new TextEncoder().encode(t)];
const deviceInfo = (build: number[]) => [...build, ...bytesField(2, [...bytesField(1, words("DE12")), ...varintField(2, 0b10010), ...varintField(3, 1024), ...varintField(4, 256)]), ...bytesField(3, [...bytesField(1, words("spi")), ...varintField(2, 1)]), ...bytesField(3, bytesField(1, words("trackball@0"))), ...bytesField(5, varintField(1, 3_723_000))];
/** Three: stuck, crashed, voltage. */
const INCIDENTS = [
  [...varintField(1, 1), ...varintField(4, 3), ...varintField(5, 60), ...bytesField(6, bytesField(2, words("system")))],
  [...varintField(1, 2), ...varintField(3, 1), ...varintField(4, 5), ...varintField(5, 4000), ...bytesField(7, [...varintField(1, 4), ...varintField(2, 0x27abc), ...varintField(3, 0x27def), ...bytesField(4, words("input"))])],
  [...varintField(1, 3), ...varintField(3, 2), ...varintField(4, 9), ...varintField(5, 2), ...bytesField(8, varintField(1, 4))],
];

/** A keyboard running firmware built from `source`. */
export function keyboard(source: string, locked = false, version = "a7e3ff5") {
  const labels = [...Object.keys(NAMES)];
  const id = (l: string) => { if (!labels.includes(l)) labels.push(l); return labels.indexOf(l) + 100; };
  const defines = sourceDefines(source);
  const bind = (b: number, p: (number | null)[]) => [...varintField(1, b * 2), ...(p[0] ? varintField(2, p[0]) : []), ...(p[1] ? varintField(3, p[1]) : [])];
  const layers = parseKeymap(source).map((l) => l.bindings.map((b) => bind(id(b.label), cells(b, defines))));
  const pairs: (string | null)[] = ["", "Fold", "PC", null, null], unpaired: number[] = [];
  const set: number[][] = [], log: number[] = [];
  /** `counts`: position to [presses, within 5, 10, 20, 50 ms]. `left`: whether the left half answers. */
  const state = { usbFirst: true, active: 1, left: true, cleared: false, streaming: false, counts: new Map<number, number[]>([[0, [40, 0, 2, 1, 4]], [1, [12, 0, 0, 0, 3]]]) };
  let c!: ReadableStreamDefaultController<Uint8Array>;
  const reply = (n: number, sub: number, body: number[]) => { for (const b of frame(Uint8Array.from(bytesField(1, [...varintField(1, n), ...bytesField(sub, body)])))) c.enqueue(Uint8Array.of(b)); };
  const notify = (index: number, payload: number[]) => { for (const b of frame(Uint8Array.from(bytesField(2, bytesField(100, bytesField(1, [...varintField(1, index), ...bytesField(2, payload)])))))) c.enqueue(Uint8Array.of(b)); };
  /** Somebody presses a key on the keyboard itself. */
  const press = (position: number, layer?: number) => {
    if (!state.streaming) return;
    if (layer !== undefined) notify(9, bytesField(2, layer ? varintField(1, layer) : []));
    for (const down of [1, 0]) notify(9, bytesField(1, [...(position ? varintField(1, position) : []), ...(down ? varintField(2, 1) : [])]));
  };
  const feed = deframer((m) => {
    const [n, call] = fields(m);
    const [r] = fields(call.bytes!);
    log.push(call.no * 100 + r.no);
    if (call.no === 3 && r.no === 1) return reply(n.value, 3, bytesField(1, [...bytesField(1, words("Aerogu34")), ...bytesField(2, [1, 2])]));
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
    if (call.no === 100 && r.no === 1) return reply(n.value, 100, bytesField(1, ["cormoran__devtool", "zmk__device_info", "cormoran_ble", "cormoran__os_detection", "cormoran__watchdog", "cormoran__kscan_diagnostics", "zmk__input_stream"].flatMap((name, i) => bytesField(1, [...varintField(1, i + 3), ...bytesField(2, new TextEncoder().encode(name))]))));
    if (call.no === 100 && r.no === 2 && fields(r.bytes!)[0].value === 4) {
      const build = bytesField(1, [...bytesField(3, words(version)), ...bytesField(8, words("2026-12-19T03:00:00Z")), ...bytesField(1, words("e5c9b69"))]);
      return reply(n.value, 100, bytesField(2, [...varintField(1, 4), ...bytesField(2, bytesField(2, deviceInfo(build)))]));
    }
    if (call.no === 100 && r.no === 2 && fields(r.bytes!)[0].value === 5) {
      const [q] = fields(fields(r.bytes!)[1].bytes!), text = (t: string) => [...new TextEncoder().encode(t)];
      const answer = (b: number[]) => reply(n.value, 100, bytesField(2, [...varintField(1, 5), ...bytesField(2, b)]));
      if (q.no === 1) return answer(bytesField(2, pairs.flatMap((name, i) => bytesField(1, [...(i ? varintField(1, i) : []), ...bytesField(2, text(name ?? "")), ...bytesField(3, text(`AA:BB:CC:DD:EE:0${i} (public)`)), ...varintField(name === null ? 5 : 4, 1), ...(i === state.active ? varintField(6, 1) : [])]))));
      if (q.no === 8) return answer(bytesField(9, state.usbFirst ? [] : varintField(1, 1)));
      if (q.no === 7) { state.usbFirst = !fields(q.bytes!).length; return answer(bytesField(8, varintField(1, 1))); }
      const i = fields(q.bytes!)[0]?.value ?? 0;
      if (q.no === 3) { state.active = i; return answer(bytesField(4, varintField(1, 1))); }
      pairs[i] = null; unpaired.push(i);
      return i === 1 ? undefined : answer(bytesField(5, varintField(1, 1))); // 1 is this phone: the link drops
    }
    if (call.no === 100 && r.no === 2 && fields(r.bytes!)[0].value === 6) return reply(n.value, 100, bytesField(2, [...varintField(1, 6), ...bytesField(2, bytesField(2, HOST_STATE))]));
    if (call.no === 100 && r.no === 2 && fields(r.bytes!)[0].value === 3 && fields(fields(r.bytes!)[1].bytes!)[0].no === 17) {
      const at = fields(fields(fields(r.bytes!)[1].bytes!)[0].bytes!)[0]?.value ?? 0;
      const one = at ? [...bytesField(1, words("main")), ...varintField(2, 1000), ...varintField(3, 950)] : [...bytesField(1, words("idle")), ...varintField(2, 320), ...varintField(3, 80)];
      return reply(n.value, 100, bytesField(2, [...varintField(1, 3), ...bytesField(2, bytesField(18, [...bytesField(1, one), ...(at ? [] : varintField(2, 1))]))]));
    }
    if (call.no === 100 && r.no === 2 && fields(r.bytes!)[0].value >= 7) {
      const index = fields(r.bytes!)[0].value, [q] = fields(fields(r.bytes!)[1].bytes!), of = (no: number) => fields(q.bytes!).find((f) => f.no === no)?.value ?? 0;
      const answer = (b: number[]) => reply(n.value, 100, bytesField(2, [...varintField(1, index), ...bytesField(2, b)]));
      if (index === 8 && q.no === 6) return answer(bytesField(7, [...varintField(1, 128), ...Array.from({ length: 8 }, (_, i) => i + of(1)).flatMap((p) => {
        const k = state.counts.get(p) ?? [0, 0, 0, 0, 0];
        return bytesField(3, [...(p ? varintField(1, p) : []), ...varintField(2, k[0]), ...varintField(3, k[0]), ...varintField(4, 65535), ...k.slice(1).flatMap((v, i) => (v ? varintField(6 + i, v) : []))]);
      })]));
      if (index === 9 && q.no === 1) { state.streaming = true; return answer(bytesField(2, [])); }
      if (index === 7 && q.no === 3 && of(2)) { state.cleared = true; return answer(bytesField(4, varintField(1, 3))); }
      if (index === 7 && q.no === 1) return answer(bytesField(2, varintField(1, 16)));
      if (index === 7 && q.no === 2) {
        const all = of(2) || state.cleared ? [] : INCIDENTS, page = all.slice(of(1), of(1) + 2);
        const list = bytesField(3, [...page.flatMap((b) => bytesField(1, b)), ...varintField(2, all.length), ...varintField(3, of(1))]);
        if (!of(2)) return answer(list);
        answer(bytesField(5, varintField(1, 77)));
        // Somebody else's answer first.
        notify(7, bytesField(2, [...varintField(1, 1), ...varintField(2, 76), ...bytesField(3, bytesField(1, []))]));
        if (state.left) setTimeout(() => notify(7, bytesField(2, [...varintField(1, 1), ...varintField(2, 77), ...bytesField(3, list)])), 5);
        return;
      }
    }
    reply(n.value, call.no, varintField(r.no, 1));
  });
  const t: ByteTransport = { label: "x", abortController: new AbortController(), readable: new ReadableStream({ start: (x) => { c = x; } }), writable: new WritableStream({ write: feed }) };
  return { t, state, press, pairs, unpaired, set, log, id, bind, layers };
}

