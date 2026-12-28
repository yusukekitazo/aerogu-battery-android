import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { builtFrom, commitOf, readBuild, readPairings } from "../src/bootloader";
import { crc16, FirmwareError, hciPacket, roleOf, serialDfu, uf2ToImage } from "../src/firmware";
import { bytesField, varintField } from "../src/wire";
import { bootloader, uf2 } from "./bootloader";
import { fake, listing } from "./fake";
import { keyboard } from "./keyboard";

const STUDIO = [0x2a, 0x48, 0xc2, 0xb1, 0xcf, 0xc5, 0x67, 0xc9, 0x07, 0x61, 0x96, 0x01], SPLIT = [0x2a, 0x48, 0xc2, 0xb1, 0xcf, 0xc5, 0x67, 0xc9, 0x07, 0x71, 0x96, 0x00];

const image = () => uf2ToImage(uf2(Uint8Array.from({ length: 256 * 9 }, (_, i) => (i * 7 + (i >> 8)) & 255)));

test("the whole image arrives, with its size and checksum, also when packets or answers get lost", async () => {
  for (const lose of [() => null, (n: number) => (n === 3 ? "packet" : n === 6 ? "ack" : null)] as const) {
    const b = bootloader(lose as any), im = image(), seen: number[] = [];
    await serialDfu(b.line, im, (p) => seen.push(p.sent), async () => {});
    const r = b.result();
    assert.deepEqual([r.size, r.crc, r.sd, r.stopped], [im.data.length, crc16(im.data), 0x123, true]);
    assert.deepEqual(r.data, im.data);
    assert.equal(seen.at(-1), im.data.length);
  }
});

test("a silent port gives up without having erased anything", async () => {
  let writes = 0;
  await assert.rejects(serialDfu({ write: async () => { writes++; }, read: async () => null }, image(), undefined, async () => {}), FirmwareError);
  assert.equal(writes, 4);
});

test("broken or foreign files are refused", async () => {
  assert.throws(() => uf2ToImage(new Uint8Array(100)), FirmwareError);
  assert.throws(() => uf2ToImage(uf2(new Uint8Array(256), 0x27000, 1)), FirmwareError);
  await assert.rejects(serialDfu(bootloader().line, uf2ToImage(uf2(new Uint8Array(256), 0x1000))), FirmwareError);
  assert.equal(hciPacket(1, new Uint8Array(4)).at(-1), 0xc0);
});

test("the contents tell the halves apart", () => {
  const im = (...parts: number[][]) => ({ start: 0x27000, data: Uint8Array.from([0x2a, 0x48, 1, ...parts.flat(), 9]) });
  assert.equal(roleOf(im(SPLIT, STUDIO)), "central");
  assert.equal(roleOf(im(SPLIT)), "peripheral");
  assert.equal(roleOf(im()), null); // settings_reset
});

test("the running firmware's version", async () => {
  const text = (s: string) => new TextEncoder().encode(s);
  let n = 0;
  const { t } = fake(() => (n++ ? Uint8Array.from(bytesField(1, [...varintField(1, 2), ...bytesField(100, bytesField(2, [...varintField(1, 1), ...bytesField(2, bytesField(2, bytesField(1, [...bytesField(3, text("a7e3ff5")), ...bytesField(8, text("2026-12-19T03:00:00Z"))])))]))])) : listing(["cormoran__devtool", "zmk__device_info"])));
  assert.deepEqual(await readBuild(t, 500), { version: "a7e3ff5", time: "2026-12-19T03:00:00Z" });
  assert.equal(await readBuild(fake(() => listing(["cormoran__devtool"])).t, 200), null);
  assert.deepEqual(["a7e3ff5", "v1-3-ga7e3ff5-dirty", "v1.0"].map(commitOf), ["a7e3ff5", "a7e3ff5", null]);
});

test("pairings: only used ones are listed and removed", async () => {
  const k = keyboard(readFileSync("test/boards/aerogu34/aerogu34.keymap", "utf8"));
  const found = (await readPairings(k.t, 300))!;
  assert.deepEqual(found.list.map((p) => [p.index, p.name, p.active]), [[0, "", false], [1, "Fold", true], [2, "PC", false]]);
  assert.equal(await found.unpair(found.list[0]), true);
  assert.equal(await found.unpair(found.list[1]), null);
  assert.equal(await found.unpair(found.list[2]), true);
  assert.deepEqual(k.unpaired, [0, 1, 2]);
  assert.equal(await readPairings(fake(() => listing(["zmk__device_info"])).t, 200), null);
});

test("a build without a commit is matched by its time", () => {
  const runs = [{ sha: "c", time: "2026-12-19T00:40:00Z" }, { sha: "b", time: "2026-12-19T00:07:00Z" }, { sha: "a", time: "2026-12-18T00:00:00Z" }];
  assert.equal(builtFrom("2026-12-19T00:16:00Z", runs)?.sha, "b");
  assert.equal(builtFrom("2026-12-19T00:45:00Z", runs)?.sha, "c");
  assert.equal(builtFrom("2026-12-18T09:00:00Z", runs), undefined);
  assert.equal(builtFrom("", runs), undefined);
});
