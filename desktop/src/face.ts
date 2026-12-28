// The tray icon: one bar per half, filled like its battery. Drawn as raw BGRA pixels.
import { isLow, shown, type Slot } from "./battery";

export type Ink = "light" | "dark" | "template";

/** `size` pixels square. A "template" is black on nothing: a Mac colors it itself. */
export function face(slots: Slot[], size: number, ink: Ink): Buffer {
  const out = Buffer.alloc(size * size * 4);
  const u = size / 16;
  const put = (x0: number, y0: number, x1: number, y1: number, [r, g, b]: number[], a = 255) => {
    for (let y = Math.round(y0 * u); y < Math.round(y1 * u); y++) for (let x = Math.round(x0 * u); x < Math.round(x1 * u); x++) {
      const at = (y * size + x) * 4;
      // Electron wants the colors already multiplied by the transparency.
      out[at] = (b * a) / 255; out[at + 1] = (g * a) / 255; out[at + 2] = (r * a) / 255; out[at + 3] = a;
    }
  };
  const line = ink === "light" ? [235, 235, 235] : ink === "dark" ? [40, 40, 40] : [0, 0, 0];
  const ok = ink === "template" ? line : ink === "light" ? [143, 208, 168] : [44, 122, 75];
  const bad = ink === "template" ? line : [225, 70, 60];
  const halves: (Slot | null)[] = slots.length === 1 ? [slots[0]] : [slots[0] ?? null, slots[1] ?? null];
  halves.forEach((slot, i) => {
    const left = halves.length === 1 ? 4 : 1 + i * 8, right = left + (halves.length === 1 ? 8 : 6);
    put(left, 1, right, 15, line, slot?.fresh ? 255 : 120);
    put(left + 1, 2, right - 1, 14, [0, 0, 0], 0);
    const p = slot ? shown(slot) : null;
    if (p !== null) put(left + 1, 14 - Math.max(1, (12 * p) / 100), right - 1, 14, isLow(slot!) ? bad : ok, slot!.fresh ? 255 : 120);
  });
  return out;
}
