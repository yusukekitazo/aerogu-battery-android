// Stands in for aerogu-ble: one keyboard over Bluetooth, simulated by studio/test/keyboard.ts.
// Argument: a file with {"here": bool, "left": n, "right": n}, read again and again.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { keyboard } from "../../studio/test/keyboard";

const [, , file, keymap] = process.argv, source = readFileSync(keymap, "utf8");
const state = () => JSON.parse(readFileSync(file, "utf8")) as { here: boolean; left: number; right: number; silent?: boolean };
const say = (m: object) => process.stdout.write(`${JSON.stringify(m)}\n`);
let following = "", last = "", kb: ReturnType<typeof keyboard> | null = null, writer: WritableStreamDefaultWriter<Uint8Array>;
const battery = (force = false) => {
  const s = state(), now = JSON.stringify([s, following]);
  if (!following || (now === last && !force)) return;
  last = now;
  say({ event: "battery", device: following, error: s.here ? null : "未接続", readings: s.here ? [{ described: false, description: null, percent: s.right }, { described: true, description: "Peripheral 0", percent: s.left }] : [] });
};
setInterval(battery, 100);
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line), s = state();
  if (m.do === "list") say({ id: m.id, on: true, devices: s.here ? [{ id: "AA", name: "Aerogu34" }, { id: "BB", name: "Mouse" }] : [] });
  if (m.do === "follow") { following = m.device; battery(true); }
  if (m.do === "open") {
    if (!s.here) return say({ event: "closed", message: "キーボードがつながっていません" });
    const mine = (kb = keyboard(source)); writer = mine.t.writable.getWriter();
    void (async () => { for await (const b of mine.t.readable as any) if (kb === mine && !s.silent) say({ event: "data", data: Buffer.from(b).toString("base64") }); })();
    say({ event: "open" });
  }
  if (m.do === "write") void writer.write(new Uint8Array(Buffer.from(m.data, "base64"))).then(() => say({ event: "written" }));
  if (m.do === "close") kb = null;
}).on("close", () => process.exit());
