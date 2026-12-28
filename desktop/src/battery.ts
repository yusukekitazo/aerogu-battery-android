// What is known about each half's battery. The same judgement as BatteryState.kt and
// BatteryLabel.kt on Android: change both.

export interface Sample { timeMs: number; percent: number }
export interface Slot {
  label: string;
  /** Last known value; null when there is none (shown as "--"). */
  percent: number | null;
  timeMs: number;
  /** False when the latest attempt did not deliver this half. */
  fresh: boolean;
  history: Sample[];
}
/** One Battery Level as aerogu-ble tells it. */
export interface Reading { described: boolean; description: string | null; percent: number | null }

export const LOW = 20;
const MINUTE = 60_000, WINDOW = 30 * MINUTE, UNSTABLE = 6 * MINUTE, ZERO = 3 * MINUTE;
/** A battery does not move this much within minutes in normal use (it is 0.15 V). */
const RANGE = 20, SAMPLES = 20;

/** Zeros are left out: ZMK reports 0 until its first measurement after a restart. */
function recent(history: Sample[]): number[] {
  const now = history.at(-1)?.timeMs ?? 0;
  return history.filter((x) => now - x.timeMs <= UNSTABLE && x.percent > 0).map((x) => x.percent);
}
export function isUnstable({ history }: Slot): boolean {
  const all = recent(history);
  // A single step is a cable, a charger or a restart. Going back and forth is not.
  const steps = all.slice(1).map((p, i) => p - all[i]).filter((d) => Math.abs(d) >= RANGE);
  return steps.length > 1;
}
/** The middle of the last minutes while the reading swings. */
export function shown(slot: Slot): number | null {
  if (slot.percent === null || !isUnstable(slot)) return slot.percent;
  const all = recent(slot.history).sort((a, b) => a - b);
  return all[Math.floor(all.length / 2)] ?? null;
}
export const isLow = (slot: Slot) => !isUnstable(slot) && slot.percent !== null && slot.percent <= LOW;
export const valueText = (slot: Slot) => (slot.percent === null ? "--" : `${isUnstable(slot) ? "約" : ""}${shown(slot)}%`);

/** The connected half is the right one: only the other has a description, "Peripheral 0". */
export function labels(descriptions: (string | null)[]): string[] {
  const other = descriptions.map((d) => /peripheral/i.test(d ?? ""));
  // Only an unambiguous pair is judged; anything else stays "1", "2", ...
  if (other.length === 2 && other[0] !== other[1]) return other.map((x) => (x ? "L" : "R"));
  return descriptions.map((_, i) => String(i + 1));
}

const failed = (previous: Slot[]) => previous.map((s) => ({ ...s, fresh: false }));

/** One finished read. An interrupted one must change nothing but the age. */
export function record(previous: Slot[], readings: Reading[], error: string | null, now: number): Slot[] {
  const unnamed = readings.some((r) => r.described && r.description === null);
  if (error !== null || (unnamed && previous.length > 0)) return failed(previous);
  const names = labels(readings.map((r) => r.description));
  return merge(previous, readings.map((r, i) => [names[i], r.percent]), now);
}

export function merge(previous: Slot[], values: [string, number | null][], now: number): Slot[] {
  if (!values.length) return failed(previous);
  return values.map(([label, percent]): Slot => {
    const old = previous.find((s) => s.label === label);
    const history = (old?.history ?? []).filter((x) => now - x.timeMs >= 0 && now - x.timeMs <= WINDOW);
    const more = (p: number) => [...history, { timeMs: now, percent: p }].slice(-SAMPLES);
    if (percent === null) return old ? { ...old, fresh: false, history } : { label, percent: null, timeMs: now, fresh: false, history: [] };
    // ZMK reports 0 for a disconnected peripheral: not a measurement.
    if (label === "L" && percent === 0) return { label, percent: null, timeMs: now, fresh: true, history };
    // The connected half says 0 right after a restart. Only believe it when it lasts
    // or when the battery was nearly empty before.
    if (percent === 0 && (old?.percent ?? 100) > LOW && !history.some((x) => x.percent === 0 && now - x.timeMs >= ZERO))
      return { label, percent: old?.percent ?? null, timeMs: old?.timeMs ?? now, fresh: false, history: more(0) };
    return { label, percent, timeMs: now, fresh: true, history: more(percent) };
  }).sort((a, b) => (a.label < b.label ? -1 : 1));
}

/** All halves in one line, for the menu bar and the tray. */
export const sentence = (slots: Slot[]): string => slots.map((s) => {
  const hand = s.label === "L" ? "左 " : s.label === "R" ? "右 " : slots.length === 1 ? "" : `${s.label}: `;
  return hand + valueText(s);
}).join("　");
