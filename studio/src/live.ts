// Trying keys out on the connected keyboard, over Bluetooth, in memory only.
import { connectNative } from "./ble";
import { guard, type ByteTransport } from "./guard";
import { parse, value, walk } from "./dts";
import { cells, parseBindings, planEdits, sourceDefines, STANDARD, type DeviceKeymap, type Mismatch } from "./keymap";
import { bytesField, deframer, fields, frame, varintField, type Field } from "./wire";

const text = (f?: Field) => new TextDecoder().decode(f?.bytes);
const get = (m: Uint8Array | undefined, no: number) => (m ? fields(m).find((f) => f.no === no) : undefined);
const zigzag = (n: number) => (n % 2 ? -(n + 1) / 2 : n / 2);

export class LiveError extends Error {}

export class Live {
  private nextId = 1;
  private waiting = new Map<number, (m: Uint8Array | null) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private ids = new Map<string, number>();
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  open = true;

  constructor(private transport: ByteTransport) {
    this.writer = transport.writable.getWriter();
    const feed = deframer((m) => {
      const reply = get(m, 1)?.bytes; // the rest are notifications
      const event = [2, 100, 1].reduce<Uint8Array | undefined>((x, no) => get(x, no)?.bytes, m);
      if (event && this.streaming >= 0 && (get(event, 1)?.value ?? 0) === this.streaming) this.heard(get(event, 2)?.bytes);
      if (reply) this.waiting.get(get(reply, 1)?.value ?? 0)?.(reply);
    });
    void (async () => {
      const reader = transport.readable.getReader();
      try {
        for (let r = await reader.read(); !r.done; r = await reader.read()) feed(r.value);
      } catch { /* handled as closed */ }
      this.open = false;
      for (const w of this.waiting.values()) w(null);
    })();
  }

  static async connect(allowReset = false): Promise<Live> {
    return new Live(guard(await connectNative(), () => {}, allowReset));
  }

  close() { this.open = false; this.transport.abortController.abort(); }

  /** One request at a time: the keyboard has a single small buffer. */
  private request(subsystem: number, body: number[], timeoutMs = 8000): Promise<Uint8Array> {
    const run = async () => {
      if (!this.open) throw new LiveError("キーボードとの接続が切れました");
      const id = this.nextId++;
      const answer = new Promise<Uint8Array | null>((resolve) => {
        const timer = setTimeout(() => resolve(null), timeoutMs);
        this.waiting.set(id, (m) => { clearTimeout(timer); resolve(m); });
      });
      await this.writer.write(frame(Uint8Array.from([...varintField(1, id), ...bytesField(subsystem, body)])));
      const reply = await answer;
      this.waiting.delete(id);
      if (!reply) throw new LiveError("キーボードが応答しません");
      const meta = get(reply, 2)?.bytes;
      if (meta) {
        const code = get(meta, 2)?.value;
        throw new LiveError(code === 1 ? "キーボードがロックされています。ロック解除のキーを押してください。" : "キーボードがこの操作を受け付けませんでした");
      }
      const result = get(reply, subsystem)?.bytes;
      if (!result) throw new LiveError("キーボードの返事を読めません");
      return result;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  private streaming = -1;
  private pressed: (position: number) => void = () => {};
  /** The highest layer that is on, as far as the keyboard has told. */
  layer = 0;

  /** Hears which keys are pressed on the keyboard itself, until the link closes. */
  async stream(pressed: (position: number) => void) {
    const list = get(await this.request(100, bytesField(1, [])), 1)?.bytes;
    const info = list && fields(list).map((f) => f.bytes!).find((b) => text(get(b, 2)) === "zmk__input_stream");
    if (!info) return;
    this.pressed = pressed;
    this.streaming = get(info, 1)?.value ?? 0;
    await this.request(100, bytesField(2, [...varintField(1, this.streaming), ...bytesField(2, bytesField(1, []))]));
  }

  private heard(event?: Uint8Array) {
    const layer = get(event, 2)?.bytes, key = get(event, 1)?.bytes;
    if (layer) this.layer = get(layer, 1)?.value ?? 0;
    if (key && get(key, 2)?.value) this.pressed(get(key, 1)?.value ?? 0);
  }

  /** Drops earlier trials, then compares what is stored with the source. */
  async load(source: string): Promise<Mismatch[]> {
    await this.request(5, varintField(5, 1)); // discard_changes
    const keymap = get(await this.request(5, varintField(1, 1)), 1)?.bytes;
    const list = get(get(await this.request(4, varintField(1, 1)), 1)?.bytes, 1);
    const ids: number[] = [];
    if (list?.bytes) {
      let n = 0, scale = 1;
      for (const b of list.bytes) { n += (b & 127) * scale; scale *= 128; if (b < 128) { ids.push(n); n = 0; scale = 1; } }
    }
    const behaviors = [];
    for (const id of ids) {
      const details = get(await this.request(4, bytesField(2, varintField(1, id))), 2)?.bytes;
      behaviors.push({ id, name: text(get(details, 2)) });
    }
    const layers = fields(keymap!).filter((f) => f.no === 1).map(({ bytes }) => {
      const own = fields(bytes!).filter((f) => f.no === 3).map(({ bytes: b }) => ({
        b: zigzag(get(b, 1)?.value ?? 0), p1: get(b, 2)?.value ?? 0, p2: get(b, 3)?.value ?? 0,
      }));
      return { id: get(bytes, 1)?.value ?? 0, name: text(get(bytes, 2)), def: own, cur: own };
    });
    const device: DeviceKeymap = { device: "", layers, behaviors };
    const plan = planEdits(source, device);
    if (plan.problems.length) throw new LiveError(plan.problems[0]);
    this.ids = plan.labels!;
    for (const b of behaviors) if (STANDARD[b.name]) this.ids.set(STANDARD[b.name][0], b.id);
    // Behaviors used only inside others show up under their node name.
    for (const n of walk(parse(source))) {
      if (!n.label || this.ids.has(n.label)) continue;
      const shown = value(source, n, "label")?.replace(/"/g, "") ?? n.name;
      const match = behaviors.filter((b) => b.name === shown);
      if (match.length === 1) this.ids.set(n.label, match[0].id);
    }
    return plan.mismatches;
  }

  /** False when the behavior does not exist in the firmware yet (new macros). */
  async tryKey(layer: number, position: number, binding: string, source: string): Promise<boolean> {
    const [b] = parseBindings(binding, 0, binding.length);
    const id = this.ids.get(b.label);
    const values = cells(b, sourceDefines(source));
    if (id === undefined || values.some((v) => v === null)) return false;
    const message = [
      ...varintField(1, id < 0 ? -id * 2 - 1 : id * 2),
      ...(values[0] ? varintField(2, values[0]) : []), ...(values[1] ? varintField(3, values[1]) : []),
    ];
    const reply = await this.request(5, bytesField(2, [...varintField(1, layer), ...varintField(2, position), ...bytesField(3, message)]));
    const code = get(reply, 2)?.value ?? 0;
    if (code) throw new LiveError("この割り当ては試し打ちできません");
    return true;
  }

  /** Clears bindings stored on the keyboard, which would win over new firmware. */
  async clearStored(): Promise<void> { await this.request(3, varintField(4, 1), 15000); }
}
