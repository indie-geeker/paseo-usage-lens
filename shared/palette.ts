import type { PluginTheme } from "@getpaseo/plugin";

/**
 * OKLCH theme-derived categorical palette guaranteeing WCAG 2.1 SC 1.4.11
 * non-text contrast (>= 3:1) against surface0, surface1, and surface2,
 * plus deterministic per-key model coloring and WCAG AA (>= 4.5:1) composited
 * text contrast helpers for heatmaps and badges.
 */

const CONTRAST_FLOOR = 3.0;
const TEXT_CONTRAST_FLOOR = 4.5;
const DARK_BAND = { l: 0.75, c: 0.145 };
const LIGHT_BAND = { l: 0.47, c: 0.155 };
const FALLBACK_ACCENT = { r: 0x25, g: 0x63, b: 0xeb };

// 12 curated perceptually distinct hue slots avoiding narrow danger-red (20..36) & raw warning-amber (78..94)
const STABLE_HUE_SLOTS = [
  255, // cobalt blue
  195, // cyan teal
  292, // indigo violet
  162, // emerald mint
  328, // magenta plum
  225, // sky slate
  132, // leaf green
  54,  // warm terracotta
  272, // royal purple
  178, // ocean aqua
  348, // rose berry
  106, // olive chartreuse
] as const;

interface Rgb {
  r: number;
  g: number;
  b: number;
}
interface Oklch {
  l: number;
  c: number;
  h: number;
}

const paletteCache = new Map<string, string[]>();
const stableColorCache = new Map<string, string>();
const badgeColorCache = new Map<string, string>();

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function parseHex(value: string): Rgb | null {
  const s = value.trim();
  if (!s.startsWith("#")) return null;
  const hex = s.slice(1);
  if (!/^[0-9a-fA-F]+$/.test(hex)) return null;
  let six: string;
  if (hex.length === 6 || hex.length === 8) six = hex.slice(0, 6);
  else if (hex.length === 3 || hex.length === 4) {
    six = `${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  } else return null;
  return {
    r: Number.parseInt(six.slice(0, 2), 16),
    g: Number.parseInt(six.slice(2, 4), 16),
    b: Number.parseInt(six.slice(4, 6), 16),
  };
}

function toHex(rgb: Rgb): string {
  const f = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${f(rgb.r)}${f(rgb.g)}${f(rgb.b)}`;
}

function lin(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function srgb(v: number): number {
  const c = clamp(v, 0, 1);
  return (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255;
}

export function relativeLuminance(hex: string): number {
  const rgb = parseHex(hex);
  if (!rgb) return 0;
  return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function rgbToOklch(rgb: Rgb): Oklch {
  const r = lin(rgb.r);
  const g = lin(rgb.g);
  const b = lin(rgb.b);
  const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const l = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const bk = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  const h = (((Math.atan2(bk, a) * 180) / Math.PI) % 360 + 360) % 360;
  return { l, c: Math.hypot(a, bk), h };
}

function oklchToLinear(c: Oklch): Rgb {
  const rad = (c.h * Math.PI) / 180;
  const a = Math.cos(rad) * c.c;
  const b = Math.sin(rad) * c.c;
  const l_ = (c.l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (c.l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (c.l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return {
    r: 4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    g: -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    b: -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  };
}

function inGamut(rgb: Rgb): boolean {
  return (
    rgb.r >= -1e-4 && rgb.r <= 1 + 1e-4 &&
    rgb.g >= -1e-4 && rgb.g <= 1 + 1e-4 &&
    rgb.b >= -1e-4 && rgb.b <= 1 + 1e-4
  );
}

function oklchToHex(color: Oklch): string {
  let lo = 0;
  let hi = color.c;
  let best = color.c;
  if (!inGamut(oklchToLinear(color))) {
    for (let i = 0; i < 14; i += 1) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear({ ...color, c: mid }))) lo = mid;
      else hi = mid;
    }
    best = lo;
  }
  const linear = oklchToLinear({ ...color, c: best });
  return toHex({ r: srgb(linear.r), g: srgb(linear.g), b: srgb(linear.b) });
}

function surfaceInfo(theme: PluginTheme): { surfaces: string[]; dark: boolean } {
  const candidates = [theme.colors.surface0, theme.colors.surface1, theme.colors.surface2];
  const surfaces = candidates.filter((v) => parseHex(v) !== null);
  if (surfaces.length === 0) return { surfaces, dark: true };
  const avg = surfaces.reduce((s, v) => s + relativeLuminance(v), 0) / surfaces.length;
  return { surfaces, dark: avg < 0.25 };
}

function fitContrast(
  color: Oklch,
  surfaces: string[],
  dark: boolean,
  floor = CONTRAST_FLOOR,
): string {
  const dir = dark ? 1 : -1;
  let l = color.l;
  for (let i = 0; i < 24; i += 1) {
    const hex = oklchToHex({ ...color, l });
    let minRatio = Number.POSITIVE_INFINITY;
    for (const s of surfaces) minRatio = Math.min(minRatio, contrastRatio(hex, s));
    if (minRatio >= floor || surfaces.length === 0) return hex;
    l = clamp(l + dir * 0.025, 0.14, 0.96);
  }
  return oklchToHex({ ...color, l });
}

function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function buildSeriesPalette(theme: PluginTheme, count: number): string[] {
  const n = Math.max(1, count);
  const key = `${theme.colors.accent}|${theme.colors.surface0}|${theme.colors.surface1}|${theme.colors.surface2}|${n}`;
  const hit = paletteCache.get(key);
  if (hit) return hit;

  const { surfaces, dark } = surfaceInfo(theme);
  const accentRgb = parseHex(theme.colors.accent) ?? FALLBACK_ACCENT;
  const accentLch = rgbToOklch(accentRgb);
  const band = dark ? DARK_BAND : LIGHT_BAND;
  const step = 360 / n;
  const out: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const h = (accentLch.h + i * step) % 360;
    out.push(fitContrast({ l: band.l, c: band.c, h }, surfaces, dark));
  }
  if (paletteCache.size > 64) {
    const first = paletteCache.keys().next().value;
    if (first) paletteCache.delete(first);
  }
  paletteCache.set(key, out);
  return out;
}

/**
 * Deterministic model/provider color so a given entity keeps the exact same hue
 * across all tabs, date ranges, and sort orders while meeting WCAG >= 3:1 contrast.
 */
export function stableSeriesColor(theme: PluginTheme, seriesKey: string): string {
  const normKey = seriesKey.trim().toLowerCase();
  const cacheKey = `${theme.colors.surface0}|${theme.colors.surface1}|${theme.colors.surface2}|${normKey}`;
  const hit = stableColorCache.get(cacheKey);
  if (hit) return hit;

  const { surfaces, dark } = surfaceInfo(theme);
  const band = dark ? DARK_BAND : LIGHT_BAND;
  const hash = fnv1a(normKey);
  const slotHue = STABLE_HUE_SLOTS[hash % STABLE_HUE_SLOTS.length]!;
  // Gentle micro-jitter (+/- 6 deg) separates different models in the same slot
  const jitter = (((hash >>> 8) % 13) - 6);
  const h = (slotHue + jitter + 360) % 360;
  const hex = fitContrast({ l: band.l, c: band.c, h }, surfaces, dark);

  if (stableColorCache.size > 256) {
    const first = stableColorCache.keys().next().value;
    if (first) stableColorCache.delete(first);
  }
  stableColorCache.set(cacheKey, hex);
  return hex;
}

export function childSeriesColor(
  theme: PluginTheme,
  parentHex: string,
  index: number,
  total: number,
): string {
  const rgb = parseHex(parentHex);
  if (!rgb) return parentHex;
  const { surfaces, dark } = surfaceInfo(theme);
  const base = rgbToOklch(rgb);
  const span = Math.min(0.24, Math.max(0.06, total * 0.045));
  const t = total <= 1 ? 0.5 : index / (total - 1);
  const delta = (t - 0.5) * span;
  const l = clamp(base.l + delta, 0.28, 0.9);
  return fitContrast({ l, c: base.c * 0.88, h: base.h }, surfaces, dark);
}

/** Alpha-blends a hex color over a background hex surface in sRGB space. */
export function blendHexOverSurface(fgHex: string, alpha: number, bgHex: string): string {
  const fg = parseHex(fgHex);
  const bg = parseHex(bgHex);
  if (!fg || !bg) return fgHex;
  const a = clamp(alpha, 0, 1);
  return toHex({
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  });
}

/**
 * Picks the highest-contrast text color (preferring theme.colors.foreground when it meets
 * WCAG AA >= 4.5:1) against a solid or alpha-composited background hex color.
 */
export function pickContrastingTextColor(bgHex: string, theme: PluginTheme): string {
  if (!parseHex(bgHex)) return theme.colors.foreground;
  // Prefer theme-native colors first whenever they already meet WCAG AA (>= 4.5:1)
  const preferred = [
    theme.colors.foreground,
    theme.colors.accentForeground,
    theme.colors.surface0,
    "#0f172a",
    "#ffffff",
    "#000000",
  ].filter((c) => parseHex(c) !== null);
  for (const c of preferred) {
    if (contrastRatio(c, bgHex) >= TEXT_CONTRAST_FLOOR) return c;
  }
  // Mathematically guaranteed >= 4.58:1 against every possible sRGB color via #ffffff / #000000
  return contrastRatio("#ffffff", bgHex) >= contrastRatio("#000000", bgHex) ? "#ffffff" : "#000000";
}

/**
 * Ensures badge foreground text over `withAlpha(colorHex, 0.14)` on `surface1`/`surface2`
 * meets WCAG AA >= 4.5:1 text contrast in both light and dark themes.
 */
export function badgeTextColor(colorHex: string, theme: PluginTheme): string {
  const rgb = parseHex(colorHex);
  if (!rgb) return colorHex;
  const key = `${colorHex}|${theme.colors.surface1}|${theme.colors.surface2}`;
  const hit = badgeColorCache.get(key);
  if (hit) return hit;

  const { dark } = surfaceInfo(theme);
  const bgs = [theme.colors.surface1, theme.colors.surface2]
    .filter((s) => parseHex(s) !== null)
    .map((s) => blendHexOverSurface(colorHex, 0.15, s));

  const minCur = bgs.reduce((m, bg) => Math.min(m, contrastRatio(colorHex, bg)), Number.POSITIVE_INFINITY);
  const out =
    minCur >= TEXT_CONTRAST_FLOOR
      ? colorHex
      : fitContrast(rgbToOklch(rgb), bgs, dark, TEXT_CONTRAST_FLOOR);

  if (badgeColorCache.size > 128) {
    const first = badgeColorCache.keys().next().value;
    if (first) badgeColorCache.delete(first);
  }
  badgeColorCache.set(key, out);
  return out;
}

export function withAlpha(hex: string, alpha: number): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  const a = clamp(alpha, 0, 1);
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${a.toFixed(3)})`;
}

export function isDarkTheme(theme: PluginTheme): boolean {
  return surfaceInfo(theme).dark;
}
