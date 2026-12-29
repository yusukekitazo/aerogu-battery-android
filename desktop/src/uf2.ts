// Refuses anything that is not a complete UF2 application for an nRF52840. As Uf2.kt on Android.
const NRF52840 = 0xada52840;
/** Below this is the SoftDevice, from 0xEC000 the stored settings and pairings. */
const START = 0x26000, END = 0xec000;

/** What is wrong, or null when the file is good. */
export function check(data: Uint8Array): string | null {
  if (!data.length || data.length % 512) return "FWのファイルが壊れています";
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength), count = data.length / 512;
  for (let block = 0; block < count; block++) {
    const word = (at: number) => v.getUint32(block * 512 + at, true);
    if (word(0) !== 0x0a324655 || word(4) !== 0x9e5d5157 || word(508) !== 0x0ab16f30) return "FWのファイルが壊れています";
    if (word(20) !== block || word(24) !== count) return "FWのファイルが途中で切れています";
    const address = word(12), size = word(16);
    if (size < 1 || size > 476 || address < START || address + size > END) return "書き込み先が想定と違うFWです";
    if (word(28) !== NRF52840) return "XIAO nRF52840用のFWではありません";
  }
  return null;
}

/** Whether a file that passed `check` belongs on the board with this INFO_UF2.TXT. What is wrong, or null. */
export function boardProblem(info: string, data: Uint8Array): string | null {
  const line = (name: string) => new RegExp(`^\\s*${name}:(.*)$`, "im").exec(info)?.[1].trim();
  const model = line("Model") ?? line("Board-ID") ?? "別の機種";
  if (!/nrf52840/i.test(`${line("Model")} ${line("Board-ID")}`)) return `つながっているのは「${model}」です。nRF52840用のFWなので、書き込みをやめました`;
  // The application starts right behind the SoftDevice: the wrong one would not run.
  const start = new DataView(data.buffer, data.byteOffset).getUint32(12, true);
  const needs = start === 0x26000 ? 6 : start === 0x27000 ? 7 : null;
  const has = /(\d+)\.\d+\.\d+/.exec(line("SoftDevice") ?? "")?.[1];
  return needs === null || !has || Number(has) === needs ? null : `このFWはSoftDevice ${needs} 用ですが、「${model}」は ${has} です。書き込みをやめました`;
}
