// Everything that is remembered, in one file. As BatteryStore.kt on Android; the token is encrypted by the system.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Slot } from "./battery";

export type Theme = "auto" | "light" | "dark";
/** Names as in studio/src/look.ts. The first is the one the app is installed with. */
export const ICONS = ["smoke", "gray", "blue", "green", "wine", "orange"];
interface Data {
  address?: string; name?: string; theme?: Theme; icon?: string; slots?: Slot[]; token?: string;
  /** The window was closed once and the user knows where the app is now. */
  told?: boolean;
  /** By "<key>_<address>": the work on each keyboard. */
  kept: Record<string, string>;
}
/** The screens' names for what they keep per keyboard. */
export const KEYS = ["target", "job", "project", "versions", "hosts"];

export class Store {
  private data: Data = { kept: {} };
  constructor(private file: string) {
    let text: string;
    try { text = readFileSync(file, "utf8"); } catch { return; }
    try { this.data = { ...this.data, ...JSON.parse(text) }; } catch { renameSync(file, `${file}.broken`); }
  }
  get<K extends keyof Data>(key: K): Data[K] { return this.data[key]; }
  /** Written beside the old file first: a crash leaves one of the two whole. */
  set(part: Partial<Data>) {
    this.data = { ...this.data, ...part };
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.new`, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(`${this.file}.new`, this.file);
  }
  select(address: string, name: string) {
    // Values of another keyboard must not be shown for this one.
    this.set({ address, name, ...(address === this.data.address ? {} : { slots: [] }) });
  }
  load(key: string): unknown {
    const text = this.data.kept[`${key}_${this.data.address}`];
    try { return text === undefined ? null : JSON.parse(text); } catch { return null; }
  }
  save(address: string, key: string, json: string) {
    if (!KEYS.includes(key)) return;
    const { [`${key}_${address}`]: _, ...rest } = this.data.kept;
    this.set({ kept: json === "null" ? rest : { ...rest, [`${key}_${address}`]: json } });
  }
}
