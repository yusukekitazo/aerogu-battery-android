// Colors for the background of the widgets, and the icons built into the Android app.

/** `color`: "#rrggbb", or empty for the armor. `clear`: how much of the wallpaper shows through, 0 to 100. */
export interface Look { color: string; clear: number }

export const COLORS: [name: string, color: string][] = [
  ["装甲", ""], ["スモーク", "#34373c"], ["黒", "#0c0d0f"], ["白", "#f7f8fa"], ["青", "#4d7295"],
  ["緑", "#3f7d6b"], ["ワイン", "#7d3f58"], ["紫", "#5d5490"], ["砂", "#cdbb9a"],
];

/** Names as in AppIcon.kt. */
export const ICONS: [id: string, name: string][] = [
  ["smoke", "スモーク"], ["gray", "グレー"], ["blue", "青"], ["green", "緑"], ["wine", "ワイン"], ["orange", "オレンジ（3D）"],
];

/** Hue 0 to 360, saturation and lightness 0 to 100. */
export type Hsl = [h: number, s: number, l: number];

export function toHex([h, s, l]: Hsl): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const part = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${part(0)}${part(8)}${part(4)}`;
}

export function toHsl(hex: string): Hsl {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d ? (d / (1 - Math.abs(2 * l - 1))) * 100 : 0, l * 100].map(Math.round) as Hsl;
}

export const colorName = (color: string) => COLORS.find(([, c]) => c === color)?.[0] ?? "好きな色";
export const lookText = (l: Look) => `${colorName(l.color)}${l.clear ? `、${l.clear}%透ける` : ""}`;
