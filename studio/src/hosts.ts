// Settings per connection: Ctrl/Command and US/JIS. They need two modules in the
// firmware, which are added to west.yml and the keymap the first time.
import { parse, setProp, splice, value, type Node } from "./dts";

/** 0 = as in the keymap, 1 = always swapped, 2 = swapped for a Mac, iPhone or iPad. */
export type Command = 0 | 1 | 2;
/** USB, then BT_SEL 0 to 4. */
/** 0 = US, 1 = JIS, 2 = as the system on the other side says (Hosts.osJis). */
export type Layout = 0 | 1 | 2;
/** The systems that can have a rule, in the order of the firmware. */
export const SYSTEMS = ["Windows", "Mac・iPhone", "Android"];
/** `first`: the layer that is on while a connection is in use. 0 = none, BY_OS = as `osFirst` says. */
export interface Hosts { command: Command[]; jis: Layout[]; osJis: boolean[]; first: number[]; osFirst: number[] }
export const BY_OS = 255;
export const HOSTS = 6;
export const hostName = (i: number) => (i ? `${i}番` : "USB");
/** Which rule belongs to a system the keyboard named; -1 without one. Over USB, Android looks like Linux. */
export const ruleOf = (os: string) => (os === "Windows" ? 0 : os === "Mac" || os === "iPhone・iPad" ? 1 : os === "Android" || os === "Linux" ? 2 : -1);
/** What the firmware will do on connection `i`, with this system on the other side. */
export function outcome(h: Hosts, i: number, os: string): { jis: boolean; swap: boolean } {
  const rule = ruleOf(os);
  return { jis: h.jis[i] === 1 || (h.jis[i] === 2 && rule >= 0 && h.osJis[rule]), swap: h.command[i] === 1 || (h.command[i] === 2 && rule === 1) };
}

const INCLUDE = "#include <aerogu_host.dtsi>";
/** Fixed commits, like every other module: an update elsewhere must not break a build. */
const MODULES = [
  { name: "zmk-layout-shift", url: "https://github.com/kot149/zmk-layout-shift", revision: "48cf0ab8d322c2d04b3a1bd47431f0eeb7f4e0c9" },
  // The branch zmk-host of this app's repository.
  { name: "zmk-aerogu-host", url: "https://github.com/yusukekitazo/aerogu-battery-android", revision: "95ed646dcaf9ca977c6a565abff5b40ca0469205" },
];

const node = (keymap: string): Node | undefined => parse(keymap).children.find((n) => n.name === "&aerogu_host");
const numbers = (keymap: string, n: Node, name: string, count = HOSTS) =>
  Array.from({ length: count }, (_, i) => Number((value(keymap, n, name) ?? "").match(/\d+/g)?.[i] ?? 0));

export function readHosts(keymap: string): Hosts {
  const n = node(keymap);
  if (!n) return { command: Array(HOSTS).fill(0), jis: Array(HOSTS).fill(0), osJis: SYSTEMS.map(() => false), first: Array(HOSTS).fill(0), osFirst: SYSTEMS.map(() => 0) };
  return { command: numbers(keymap, n, "command") as Command[], jis: numbers(keymap, n, "jis") as Layout[], osJis: numbers(keymap, n, "os-jis", SYSTEMS.length).map(Boolean), first: numbers(keymap, n, "first-layer"), osFirst: numbers(keymap, n, "os-first-layer", SYSTEMS.length) };
}

/** Why this keyboard cannot have these settings, or null. */
export function hostsProblem(keymap: string, west: string | undefined): string | null {
  if (node(keymap)) return null;
  if (west === undefined || !/^[ \t]+projects:[ \t]*\r?$/m.test(west)) return "west.yml に部品を足せない形のリポジトリです。";
  if (/layout_shift/.test(keymap) || /zmk-layout-shift\b/.test(west)) return "配列変換の部品（zmk-layout-shift）をすでに別の形で使っています。";
  if (!/^#include\s+<behaviors\.dtsi>/m.test(keymap)) return "キーマップに behaviors.dtsi の読み込みがありません。";
  return null;
}

export function writeHosts(keymap: string, west: string, h: Hosts): { keymap: string; west: string } {
  const command = `<${h.command.join(" ")}>`, jis = `<${h.jis.join(" ")}>`, osJis = `<${h.osJis.map(Number).join(" ")}>`, first = `<${h.first.join(" ")}>`, osFirst = `<${h.osFirst.join(" ")}>`;
  if (node(keymap)) {
    keymap = setProp(keymap, node(keymap)!, "command", command);
    keymap = setProp(keymap, node(keymap)!, "jis", jis);
    keymap = setProp(keymap, node(keymap)!, "os-jis", osJis);
    // Only where they are needed: an older module does not know them.
    for (const [name, text, on] of [["first-layer", first, h.first.some(Boolean)], ["os-first-layer", osFirst, h.osFirst.some(Boolean)]] as const) {
      if (on || value(keymap, node(keymap)!, name) !== undefined) keymap = setProp(keymap, node(keymap)!, name, text);
    }
    return { keymap, west: addModules(west) };
  }
  const problem = hostsProblem(keymap, west);
  if (problem) throw new Error(problem);
  // Below the last include: it replaces &kp, which has to exist by then.
  const last = [...keymap.matchAll(/^#include .*(?:\r?\n|$)/gm)].at(-1)!;
  const at = last.index! + last[0].length;
  const text = [INCLUDE, "", "/* 接続先ごとの設定: USB、BT_SEL 0〜4。aerogu Studioが書き換えます */",
    "&aerogu_host {", `    command = ${command};`, `    jis = ${jis};`, `    os-jis = ${osJis};`, ...(h.first.some(Boolean) ? [`    first-layer = ${first};`] : []), ...(h.osFirst.some(Boolean) ? [`    os-first-layer = ${osFirst};`] : []), "};", ""].join("\n");
  return { keymap: splice(keymap, at, at, text), west: addModules(west) };
}

/** As first entries of the project list, in its own indentation. */
function addModules(west: string): string {
  // An older version of this app's own module does not know every setting.
  const own = MODULES[1];
  west = west.replace(new RegExp(`(name:\\s*${own.name}\\s*\\n\\s*url:.*\\n\\s*revision:\\s*)[0-9a-f]+`), `$1${own.revision}`);
  const head = /^([ \t]+)projects:[ \t]*\r?\n/m.exec(west);
  if (!head) return west;
  const at = head.index + head[0].length;
  const indent = /^([ \t]*)- /m.exec(west.slice(at))?.[1] ?? `${head[1]}  `;
  const text = MODULES.filter((m) => !new RegExp(`name:\\s*${m.name}\\s*$`, "m").test(west))
    .map((m) => `${indent}- name: ${m.name}\n${indent}  url: ${m.url}\n${indent}  revision: ${m.revision}\n`).join("");
  return splice(west, at, at, text);
}
