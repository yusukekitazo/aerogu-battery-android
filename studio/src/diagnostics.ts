// What the keyboard knows about its own health. Reads only, but for the log of
// crashes, which can be cleared when the user asks for it.
import type { ByteTransport } from "./guard";
import { modules, Silent, type Modules } from "./bootloader";
import { bytesField, fields, varintField } from "./wire";

const part = (m: Uint8Array | null | undefined, no: number) => m ? fields(m).find((f) => f.no === no)?.bytes : undefined;
const num = (m: Uint8Array | null | undefined, no: number) => (m ? fields(m).find((f) => f.no === no)?.value ?? 0 : 0);
const text = (m: Uint8Array | null | undefined, no: number) => new TextDecoder().decode(part(m, no));
const list = (m: Uint8Array | null | undefined, no: number) => (m ? fields(m).filter((f) => f.no === no && f.bytes).map((f) => f.bytes!) : []);

export interface Stack { name: string; used: number; size: number }
export interface Device { flashKb: number; ramKb: number; version: string; zmk: string; zephyr: string; built: string; board: string; id: string; uptimeMs: number; resets: string[]; failed: string[] }
export interface Incident { id: number; kind: "freeze" | "fatal" | "reset"; boot: number; uptimeS: number; detail: string }
export interface Health { device: Device | null; /** Null: that half cannot be asked. */ incidents: { right: Incident[] | null; left: Incident[] | null }; stopped: boolean; /** The fullest first. */ stacks: Stack[] }

/** Zephyr's hwinfo.h, by bit. */
const RESETS = ["リセットボタン", "ソフトウェアによる再起動", "電圧の低下", "電源を入れた", "見張りタイマー（固まった）", "デバッガー", "セキュリティ", "スリープからの復帰", "CPUの停止"];
export const resetText = (bits: number) => RESETS.filter((_, i) => Math.floor(bits / 2 ** i) % 2);

/** To the second: which timer had just fired tells what stopped the keyboard, and "5 minutes" hides it. */
export function sinceStart(sec: number): string {
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
  return sec < 60 ? `${sec}秒` : `${sec}秒（${h ? `${h}時間` : ""}${m}分${s}秒）`;
}

const KINDS = ["freeze", "fatal", "reset"] as const;
function incident(m: Uint8Array): Incident {
  const kind = KINDS[num(m, 3)] ?? "reset";
  const freeze = part(m, 6), fatal = part(m, 7), reset = part(m, 8);
  return {
    id: num(m, 1), kind, boot: num(m, 4), uptimeS: num(m, 5),
    detail: kind === "freeze" ? text(freeze, 2) : kind === "fatal" ? `${text(fatal, 4)} 理由${num(fatal, 1)} pc=0x${num(fatal, 2).toString(16)} lr=0x${num(fatal, 3).toString(16)}`.trim() : resetText(num(reset, 1)).join("、"),
  };
}

/** @param source 0: the half the phone talks to, 1: the other one, asked through the first */
async function incidents(m: Modules, source: number): Promise<Incident[] | null> {
  const call = m("cormoran__watchdog");
  if (!call) return null;
  const all: Incident[] = [];
  for (let page = 0; page < 40; page++) {
    const request = bytesField(2, [...(all.length ? varintField(1, all.length) : []), ...(source ? varintField(2, source) : [])]);
    let reply = await call(request);
    const later = part(reply, 5);
    if (later) {
      const id = num(later, 1);
      reply = await m.notice("cormoran__watchdog", (n) => {
        const p = part(n, 2);
        return p && num(p, 2) === id ? part(p, 3) : undefined;
      }, 3000);
    }
    const found = part(reply, 3);
    // An empty list comes as an empty message.
    if (!reply || !found) return all.length ? all : null;
    const got = list(found, 1).map(incident);
    all.push(...got);
    if (!got.length || all.length >= num(found, 2)) break;
  }
  return all.sort((a, b) => b.id - a.id);
}

/** Null when the firmware has none of these modules; throws Silent when nothing answers. */
export async function readHealth(transport: ByteTransport, timeoutMs = 8000): Promise<Health | null> {
  const m = await modules(transport, timeoutMs);
  if (!m.answered) throw new Silent();
  const info = part(await m("zmk__device_info")?.(bytesField(1, [])), 2);
  if (!info && !m("cormoran__watchdog")) return null;
  const build = part(info, 1), hardware = part(info, 2);
  const device = info ? {
    version: text(build, 3), zmk: text(build, 1), zephyr: text(build, 7), built: text(build, 8), board: text(build, 9), id: text(hardware, 1), flashKb: num(hardware, 3), ramKb: num(hardware, 4),
    uptimeMs: num(part(info, 5), 1), resets: resetText(num(hardware, 2)), failed: list(info, 3).filter((d) => !num(d, 2)).map((d) => text(d, 1)),
  } : null;
  const right = await incidents(m, 0);
  const status = part(await m("cormoran__watchdog")?.(bytesField(1, [])), 2);
  const stacks: Stack[] = [], dev = m("cormoran__devtool");
  for (let cursor = 0, page = 0; dev && page < 20; page++) {
    const got = part(await dev(bytesField(17, cursor ? varintField(1, cursor) : [])), 18);
    stacks.push(...list(got, 1).map((b) => ({ name: text(b, 1), size: num(b, 2), used: num(b, 3) })).filter((k) => k.size));
    cursor = num(got, 2);
    if (!cursor) break;
  }
  stacks.sort((a, b) => b.used / b.size - a.used / a.size);
  return { stacks, device, incidents: { right, left: right && await incidents(m, 1) }, stopped: !!num(status, 4) };
}

/** Clears the crash log of the half the phone talks to. Pairings and settings are elsewhere. */
export async function clearIncidents(transport: ByteTransport): Promise<boolean> {
  return !!part(await (await modules(transport, 8000))("cormoran__watchdog")?.(bytesField(3, varintField(2, 1))), 4);
}

/** Since the keyboard was switched on. `soon`: pressed again within 5, 10, 20 and 50 ms (each only its own range). */
export interface Switch { presses: number; releases: number; soon: [number, number, number, number] }

/** Nobody presses a key twice within 20 ms: the contact bounced. */
export const bounced = (k: Switch) => k.soon[0] + k.soon[1] + k.soon[2];

/** Null when the firmware does not count. Each call of the result reads all keys again. */
export async function openSwitches(transport: ByteTransport, count: number, timeoutMs = 8000): Promise<(() => Promise<Switch[] | null>) | null> {
  const call = (await modules(transport, timeoutMs))("cormoran__kscan_diagnostics");
  return call ? async () => {
    const all: Switch[] = Array.from({ length: count }, () => ({ presses: 0, releases: 0, soon: [0, 0, 0, 0] }));
    for (let at = 0; at < count;) {
      const entries = list(part(await call(bytesField(6, at ? varintField(1, at) : [])), 7), 3);
      if (!entries.length) return null;
      for (const e of entries) if (num(e, 1) < count) all[num(e, 1)] = { presses: num(e, 2), releases: num(e, 3), soon: [num(e, 6), num(e, 7), num(e, 8), num(e, 9)] };
      at += entries.length;
    }
    return all;
  } : null;
}
