// Settings per connection: Ctrl/Command and US/JIS. They need two modules in the
// firmware, which are added to west.yml and the keymap the first time.
import { parse, setProp, splice, value, type Node } from "./dts";

/** 0 = as in the keymap, 1 = always swapped, 2 = swapped for a Mac, iPhone or iPad. */
export type Command = 0 | 1 | 2;
/** USB, then BT_SEL 0 to 4. */
export interface Hosts { command: Command[]; jis: boolean[] }
export const HOSTS = 6;
export const hostName = (i: number) => (i ? `Bluetooth ${i}` : "USB");

const INCLUDE = "#include <aerogu_host.dtsi>";
/** Fixed commits, like every other module: an update elsewhere must not break a build. */
const MODULES = [
  { name: "zmk-layout-shift", url: "https://github.com/kot149/zmk-layout-shift", revision: "48cf0ab8d322c2d04b3a1bd47431f0eeb7f4e0c9" },
  // The branch zmk-host of this app's repository.
  { name: "zmk-aerogu-host", url: "https://github.com/yusukekitazo/aerogu-battery-android", revision: "29d05cb9ac7463f87eb74d3996f2444796611d5f" },
];

const node = (keymap: string): Node | undefined => parse(keymap).children.find((n) => n.name === "&aerogu_host");
const numbers = (keymap: string, n: Node, name: string) =>
  Array.from({ length: HOSTS }, (_, i) => Number((value(keymap, n, name) ?? "").match(/\d+/g)?.[i] ?? 0));

export function readHosts(keymap: string): Hosts {
  const n = node(keymap);
  if (!n) return { command: Array(HOSTS).fill(0), jis: Array(HOSTS).fill(false) };
  return { command: numbers(keymap, n, "command") as Command[], jis: numbers(keymap, n, "jis").map(Boolean) };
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
  const command = `<${h.command.join(" ")}>`, jis = `<${h.jis.map(Number).join(" ")}>`;
  if (node(keymap)) {
    keymap = setProp(keymap, node(keymap)!, "command", command);
    return { keymap: setProp(keymap, node(keymap)!, "jis", jis), west };
  }
  const problem = hostsProblem(keymap, west);
  if (problem) throw new Error(problem);
  // Below the last include: it replaces &kp, which has to exist by then.
  const last = [...keymap.matchAll(/^#include .*(?:\r?\n|$)/gm)].at(-1)!;
  const at = last.index! + last[0].length;
  const text = [INCLUDE, "", "/* 接続先ごとの設定: USB、BT_SEL 0〜4。aerogu Studioが書き換えます */",
    "&aerogu_host {", `    command = ${command};`, `    jis = ${jis};`, "};", ""].join("\n");
  return { keymap: splice(keymap, at, at, text), west: addModules(west) };
}

/** As first entries of the project list, in its own indentation. */
function addModules(west: string): string {
  const head = /^([ \t]+)projects:[ \t]*\r?\n/m.exec(west)!;
  const at = head.index + head[0].length;
  const indent = /^([ \t]*)- /m.exec(west.slice(at))?.[1] ?? `${head[1]}  `;
  const text = MODULES.filter((m) => !new RegExp(`name:\\s*${m.name}\\s*$`, "m").test(west))
    .map((m) => `${indent}- name: ${m.name}\n${indent}  url: ${m.url}\n${indent}  revision: ${m.revision}\n`).join("");
  return splice(west, at, at, text);
}
