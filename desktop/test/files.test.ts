import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { zipSync } from "fflate";
import { Drive } from "../src/drive";
import { Github, Problem, safeName } from "../src/github";
import { Store } from "../src/store";
import { boardProblem, check } from "../src/uf2";
import { uf2 } from "../../studio/test/bootloader";

const folder = () => mkdtempSync(join(tmpdir(), "aerogu-"));
const good = uf2(new Uint8Array(40_000).fill(7));
const XIAO = "UF2 Bootloader 0.6.1\r\nModel: Seeed XIAO nRF52840\r\nBoard-ID: nRF52840-SeeedXiao-v1\r\nSoftDevice: S140 7.3.0\r\n";

test("only whole applications for an nRF52840 are accepted", () => {
  assert.equal(check(good), null);
  for (const [name, bad] of Object.entries({ empty: new Uint8Array(0), zeros: new Uint8Array(512), cut: good.slice(0, 700), short: good.slice(0, 1024), settings: uf2(new Uint8Array(300), 0xec000), softdevice: uf2(new Uint8Array(300), 0x1000), chip: uf2(new Uint8Array(300), 0x27000, 0x1234) })) assert.ok(check(bad), name);
});
test("the file is compared with the board", () => {
  assert.equal(boardProblem(XIAO, good), null);
  assert.ok(boardProblem(XIAO, uf2(new Uint8Array(300), 0x26000)));
  assert.equal(boardProblem("Model: nice!nano\nBoard-ID: nRF52840-nicenano\nSoftDevice: S140 version 6.1.1", uf2(new Uint8Array(300), 0x26000)), null);
  assert.ok(boardProblem("Model: Seeeduino XIAO\nBoard-ID: SAMD21G18A-XIAO-v0", good));
  assert.ok(boardProblem("Model: Raspberry Pi RP2\nBoard-ID: RPI-RP2", good));
});

test("the drive: skips other sticks, writes, and waits for the restart", async () => {
  const stick = folder(), board = folder(), said: string[] = [];
  writeFileSync(join(board, "INFO_UF2.TXT"), XIAO);
  const d = new Drive((t) => { said.push(t); if (t.includes("再起動")) setTimeout(() => rmSync(join(board, "INFO_UF2.TXT")), 50); }, () => [stick, "/nowhere", board], { find: 5000, restart: 5000 });
  assert.match(await d.flash("a.uf2", good), /再起動しました/);
  assert.deepEqual(new Uint8Array(readFileSync(join(board, "a.uf2"))), good);
  assert.deepEqual(readdirSync(stick), []);
  assert.ok(said.some((t) => t.includes("100%")));
});
test("the drive: another board gets nothing, waiting can be stopped, no restart is told", async () => {
  const board = folder();
  writeFileSync(join(board, "INFO_UF2.TXT"), "Model: Raspberry Pi RP2");
  await assert.rejects(new Drive(() => {}, () => [board]).flash("a.uf2", good), /書き込みをやめました/);
  assert.deepEqual(readdirSync(board), ["INFO_UF2.TXT"]);
  const d = new Drive(() => {}, () => []);
  setTimeout(() => d.stop(), 50);
  await assert.rejects(d.flash("a.uf2", good), /中止しました/);
  writeFileSync(join(board, "INFO_UF2.TXT"), XIAO);
  await assert.rejects(new Drive(() => {}, () => [board], { find: 1000, restart: 100 }).flash("a.uf2", good), /再起動を確認できません/);
});

test("GitHub: the token goes to the API and never to the storage", async () => {
  const zip = zipSync({ "firmware/left.uf2": good, "firmware/readme.txt": new Uint8Array(3), "../../evil.uf2": good });
  const hash = `sha256:${createHash("sha256").update(zip).digest("hex")}`, seen: [string, string | undefined][] = [];
  const server = createServer((q, r) => {
    seen.push([q.url!, q.headers.authorization]);
    if (q.url!.endsWith("/zip")) r.writeHead(302, { location: `http://127.0.0.1:${(server.address() as any).port}/storage` }).end();
    else if (q.url === "/storage") r.end(zip);
    else r.writeHead(422).end("{}");
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(server.address() as any).port}`, gh = new Github("secret", base), to = join(folder(), "fw");
  assert.deepEqual(await gh.download("a/b", 5, hash, to), ["evil.uf2", "left.uf2"]);
  assert.deepEqual(readdirSync(to).sort(), ["evil.uf2", "left.uf2"]);
  assert.deepEqual(seen, [["/repos/a/b/actions/artifacts/5/zip", "Bearer secret"], ["/storage", undefined]]);
  await assert.rejects(gh.download("a/b", 5, "sha256:00", to), /壊れています/);
  assert.deepEqual(await gh.request("PATCH", "/x", "{}"), { status: 422, body: "{}" });
  await assert.rejects(gh.request("DELETE", "/x", null)); await assert.rejects(gh.request("GET", "//evil.example/x", null)); await assert.rejects(gh.request("GET", "@evil.example/x", null));
  await assert.rejects(gh.download("a/../b", 5, null, to));
  server.close(); server.closeAllConnections();
  assert.deepEqual(await gh.request("GET", "/x", null), { status: 0, body: "" });
  await assert.rejects(gh.download("a/b", 5, null, to), Problem);
});
test("file names are safe on Windows too", () => {
  assert.equal(safeName("a\\b/c:d.uf2"), "c_d.uf2"); assert.equal(safeName("..\\..\\x.uf2"), "x.uf2");
});

test("the store: per keyboard, whole after a crash, and a broken file does not stop the app", () => {
  const dir = folder(), file = join(dir, "sub", "s.json"), s = new Store(file);
  s.select("A", "Aerogu34"); s.save("A", "job", '{"run":1}'); s.save("A", "nonsense", "1"); s.save("B", "job", '{"run":2}');
  s.set({ slots: [{ label: "L", percent: 1, timeMs: 0, fresh: true, history: [] }] });
  const again = new Store(file);
  assert.deepEqual(again.load("job"), { run: 1 }); assert.equal(again.load("nonsense"), null);
  again.select("B", "x"); assert.deepEqual(again.load("job"), { run: 2 }); assert.deepEqual(again.get("slots"), []);
  again.save("B", "job", "null"); assert.equal(new Store(file).load("job"), null);
  writeFileSync(file, "{broken"); assert.equal(new Store(file).get("address"), undefined); assert.ok(existsSync(`${file}.broken`));
  mkdirSync(join(dir, "x"), { recursive: true });
});
