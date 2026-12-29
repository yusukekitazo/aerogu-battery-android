import assert from "node:assert/strict";
import { test } from "node:test";
import { SerialPort } from "serialport";
import { serialDfu, uf2ToImage } from "../../studio/src/firmware";
import { Usb } from "../../studio/src/usb";
import { bootloader, uf2 } from "../../studio/test/bootloader";
import { firstPorts, type PortInfo, serialOf, UsbLink } from "../src/usb";
import { pty } from "./pty";

test("one port per keyboard, the first one", () => {
  const mac = [{ path: "/dev/tty.usbmodem1103", vendorId: "1d50", productId: "615e", serialNumber: "AA", locationId: "1" }, { path: "/dev/tty.usbmodem1101", vendorId: "1d50", productId: "615e", serialNumber: "AA", locationId: "1" },
    { path: "/dev/tty.usbmodem2101", vendorId: "2886", productId: "0045", serialNumber: "BB", locationId: "2" }, { path: "/dev/tty.Bluetooth-Incoming-Port" }];
  assert.deepEqual(firstPorts(mac).map((p) => p.path), ["/dev/tty.usbmodem1101", "/dev/tty.usbmodem2101"]);
  const win = [{ path: "COM11", vendorId: "1D50", productId: "615E", pnpId: "USB\\VID_1D50&PID_615E&MI_03\\6&1A2B3C&0&0003" }, { path: "COM12", vendorId: "1D50", productId: "615E", pnpId: "USB\\VID_1D50&PID_615E&MI_00\\6&1A2B3C&0&0000" },
    { path: "COM3", vendorId: "1D50", productId: "615E", pnpId: "USB\\VID_1D50&PID_615E&MI_00\\6&99999&0&0000" }];
  assert.deepEqual(firstPorts(win).map((p) => p.path).sort(), ["COM12", "COM3"]);
});
test("Windows: the keyboard's own number comes from the parent, and an invented one does not count", () => {
  assert.equal(serialOf("USB\\VID_2886&PID_0045\\E0C1A5B2D3F40617\r\n"), "E0C1A5B2D3F40617");
  assert.equal(serialOf("USB\\VID_2886&PID_0045\\5&2F1A&0&3"), "");
  assert.equal(serialOf(""), "");
});

const over = (link: UsbLink) => new Usb(((kind: string, a: any) => ({ usbList: async () => ({ devices: await link.list() }), usbOpen: () => link.open(a.name), usbWrite: () => link.write(Buffer.from(a.data, "base64")), usbRead: () => link.read(a.timeout), usbClose: async () => { await link.close(); return {}; } } as any)[kind]()) as any);

test("a whole firmware goes through a real serial port, with the app's own code", { skip: process.platform === "win32" }, async () => {
  const data = new Uint8Array(60_000).map((_, i) => (i * 31) ^ (i >> 8)), sim = bootloader();
  let work = Promise.resolve();
  const port = await pty((b) => { work = work.then(async () => { await sim.line.write(b); for (let r; (r = await sim.line.read(1)); ) port.say(r); }); });
  const info: PortInfo = { path: port.path, vendorId: "2886", productId: "0045", serialNumber: "RIGHT" };
  const usb = over(new UsbLink(async () => [info])), [device] = await usb.list();
  assert.deepEqual(device, { name: port.path, vid: 0x2886, pid: 0x45, serial: true });
  const line = await usb.open(device);
  assert.equal(line.id, "RIGHT");
  const seen: string[] = [];
  await serialDfu(line, uf2ToImage(uf2(data)), ({ phase }) => { if (seen.at(-1) !== phase) seen.push(phase); });
  await line.close(); await work;
  assert.ok(sim.result().stopped);
  assert.deepEqual(Uint8Array.from(sim.result().data).subarray(0, data.length), data);
  port.unplug();
});

test("reading waits, gives what came, and notices an unplugged cable", { skip: process.platform === "win32" }, async () => {
  const port = await pty(() => {}); let plugged = true;
  const link = new UsbLink(async () => (plugged ? [{ path: port.path, vendorId: "1d50", productId: "615e" }] : []));
  assert.deepEqual(await link.open("/dev/none"), { error: "キーボードが抜かれました" });
  assert.deepEqual(await link.open(port.path), { id: "" });
  assert.deepEqual(await link.read(20), {});
  setTimeout(() => port.say(Uint8Array.of(1, 2)), 20);
  assert.deepEqual(await link.read(2000), { data: "AQI=" });
  setTimeout(() => { plugged = false; port.unplug(); }, 20);
  let gone: string | undefined;
  for (let i = 0; i < 30 && !gone; i++) gone = (await link.read(100)).error;
  assert.ok(gone); assert.ok((await link.write(Uint8Array.of(1))).error);
  await link.close();
});

test("a board that has just restarted is opened again until the system is ready", { skip: process.platform === "win32" }, async () => {
  const port = await pty(() => {}), tries: string[] = [];
  let ready = 4, plugged = true, vendorId = "2886";
  const link = new UsbLink(async () => (plugged ? [{ path: port.path, vendorId, productId: "0045", serialNumber: "R" }] : []), (path, baudRate) => {
    const real = new SerialPort({ path, baudRate, autoOpen: false }), open = real.open.bind(real);
    real.open = (done) => { tries.push(path); if (tries.length < ready) done?.(new Error("Access denied")); else open(done); };
    return real;
  }, 5);
  assert.deepEqual(await link.open(port.path), { id: "R" });
  assert.equal(tries.length, 4);
  tries.length = 0; ready = 99;
  assert.match((await link.open(port.path)).error!, /開けませんでした/);
  assert.equal(tries.length, 11);
  tries.length = 0; vendorId = "1d50"; await link.list();
  assert.ok((await link.open(port.path)).error);
  assert.equal(tries.length, 1, "the running keyboard is asked once");
  tries.length = 0; vendorId = "2886"; await link.list();
  const opening = link.open(port.path); plugged = false;
  assert.deepEqual(await opening, { error: "キーボードが抜かれました" });
  port.unplug();
});
