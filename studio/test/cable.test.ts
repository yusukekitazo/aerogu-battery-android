import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readBuild } from "../src/bootloader";
import { cableStudio, Usb, type UsbDevice } from "../src/usb";
import { keyboard } from "./keyboard";

const KEYMAP = readFileSync("test/keymaps/aerogu34.keymap", "utf8");
const RUNNING: UsbDevice = { name: "/dev/a", vid: 0x1d50, pid: 0x615e, serial: true };
const usb = (devices: UsbDevice[], answers = true) => {
  const closed: string[] = [];
  return { closed, usb: { list: async () => devices, transport: async (d: UsbDevice) => {
    const { t } = keyboard(KEYMAP);
    let end!: () => void;
    const silent = new ReadableStream<Uint8Array>({ start: (c) => { end = () => c.close(); } });
    t.abortController.signal.addEventListener("abort", () => { closed.push(d.name); if (!answers) end(); });
    return { ...t, readable: answers ? t.readable : silent };
  } } as unknown as Usb };
};

test("the keyboard on the cable is used, and stays usable after the question", async () => {
  const { usb: u, closed } = usb([RUNNING]);
  const t = (await cableStudio(u, "Aerogu34"))!;
  assert.equal(t.label, "Aerogu34");
  assert.equal((await readBuild(t, 500))!.version, "a7e3ff5");
  assert.deepEqual(closed, []);
});

test("another keyboard, a silent one and a bootloader are left alone", async () => {
  const other = usb([RUNNING]);
  assert.equal(await cableStudio(other.usb, "LiNEA40"), null);
  assert.deepEqual(other.closed, ["/dev/a"]);
  // It types to Bluetooth now, or it is the half without the keymap.
  const silent = usb([RUNNING], false);
  assert.equal(await cableStudio(silent.usb, "Aerogu34", 30), null);
  assert.deepEqual(silent.closed, ["/dev/a"]);
  assert.equal(await cableStudio(usb([{ ...RUNNING, vid: 0x2886, pid: 0x45 }]).usb, null), null);
  assert.equal(await cableStudio(usb([]).usb, null), null);
});

test("closing late does not close the port that was opened after it", async () => {
  const log: string[] = [];
  const u = new Usb((async (kind: string) => { log.push(kind); return {}; }) as never);
  const old = await u.open(RUNNING), next = await u.open(RUNNING);
  await old.close(); await assert.rejects(old.read(1)); await assert.rejects(old.write(Uint8Array.of(1)));
  assert.deepEqual(log, ["usbOpen", "usbOpen"]);
  await next.close();
  assert.equal(log.at(-1), "usbClose");
});
