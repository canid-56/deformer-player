export const STEM_COLORS: Record<string, string> = {
  vocals: "#f472b6", drums: "#f59e0b", bass: "#a78bfa", keys: "#22d3ee", e_guitar: "#ef4444",
  ac_guitar: "#84cc16", piano: "#60a5fa", wind: "#fb923c", pitched_perc: "#2dd4bf",
  sitar: "#e879f9", sfx: "#94a3b8", strings: "#facc15", mix: "#9ca3af",
};

/** Default display order of the mixer (most common parts first). */
export const MIXER_ORDER = ["vocals", "drums", "bass", "keys", "e_guitar", "ac_guitar", "piano",
  "strings", "wind", "pitched_perc", "sitar", "sfx"];

const ORDER_KEY = "deformer-player.track-order";

/** The user's track order (stem ids), remembered across songs in this browser. */
export function loadTrackOrder(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(ORDER_KEY) ?? "null");
    if (Array.isArray(v)) return v.filter((x) => typeof x === "string");
  } catch {
    /* storage unavailable */
  }
  return MIXER_ORDER;
}

export function saveTrackOrder(order: string[]) {
  try {
    localStorage.setItem(ORDER_KEY, JSON.stringify(order));
  } catch {
    /* storage unavailable */
  }
}

export const SILENT_DB = -45;

/** Visible window of the timeline, as fractions of the song: [start, start + span]. */
export type View = { start: number; span: number };
export const FULL_VIEW: View = { start: 0, span: 1 };

export function clampView(v: View, minSpan: number): View {
  const span = Math.max(minSpan, Math.min(1, v.span));
  return { span, start: Math.max(0, Math.min(1 - span, v.start)) };
}

export function fmtTime(sec: number) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** m:ss.s (markers) */
export function fmtTimeFine(sec: number) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = (sec - m * 60).toFixed(1).padStart(4, "0");
  return `${m}:${s}`;
}

export function fmtDuration(sec: number) {
  if (sec < 60) return `${Math.round(sec)}秒`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return s ? `${m}分${s}秒` : `${m}分`;
}

/** Mix two #rrggbb colors; t=0 -> a, t=1 -> b. */
export function mixColor(a: string, b: string, t: number) {
  const p = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  const ch = (i: number) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t).toString(16).padStart(2, "0");
  return `#${ch(0)}${ch(1)}${ch(2)}`;
}
