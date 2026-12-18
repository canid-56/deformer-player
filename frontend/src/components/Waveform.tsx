import { useEffect, useRef } from "react";
import type { View } from "../util";

type Props = {
  peaks: Float32Array;   // one peak per bin over the whole song
  color: string;
  loaded: number;        // 0..1 fraction of the song that is loaded
  view: View;            // visible window (fractions of the song)
  playhead: () => number; // 0..1 playhead fraction of the song
  dim?: boolean;
  onSeek?: (fraction: number) => void; // fraction of the song
  markers?: [string, number][];         // [slot, fraction of the song]
  showMarkerLabels?: boolean;
};

/** Peak waveform of the visible window. The playhead line is moved per frame without re-rendering. */
export function Waveform({ peaks, color, loaded, view, playhead, dim, onSeek, markers, showMarkerLabels }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const draw = () => {
      const w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1;
      if (!w || !h) return;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      const g = cv.getContext("2d")!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const n = peaks.length;
      if (!n) return;
      const mid = h / 2;
      const toX = (f: number) => ((f - view.start) / view.span) * w;
      const loadedX = Math.max(0, Math.min(w, toX(loaded)));
      g.fillStyle = "#232833";
      g.fillRect(loadedX, mid - 0.5, w - loadedX, 1);
      g.fillStyle = dim ? "#4b5263" : color;
      for (let x = 0; x < loadedX; x++) {
        const f0 = view.start + (x / w) * view.span;
        const f1 = view.start + ((x + 1) / w) * view.span;
        const a = Math.floor(f0 * n);
        const b = Math.max(a + 1, Math.floor(f1 * n));
        let p = 0;
        for (let i = a; i < b && i < n; i++) if (peaks[i] > p) p = peaks[i];
        const v = Math.max(0.5, Math.sqrt(p) * (mid - 1)); // sqrt: quiet stems stay visible
        g.fillRect(x, mid - v, 1, v * 2);
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(cv);
    return () => ro.disconnect();
  }, [peaks, color, loaded, dim, view.start, view.span]);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      if (head.current) {
        const f = (playhead() - view.start) / view.span;
        head.current.style.display = f < 0 || f > 1 ? "none" : "";
        head.current.style.left = `${f * 100}%`;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playhead, view.start, view.span]);

  return (
    <div
      className="wave"
      onPointerDown={(e) => {
        if (!onSeek || e.button !== 0) return;
        const r = e.currentTarget.getBoundingClientRect();
        onSeek(view.start + ((e.clientX - r.left) / r.width) * view.span);
      }}
    >
      <canvas ref={canvas} />
      {markers?.map(([k, f]) => {
        const x = (f - view.start) / view.span;
        if (x < 0 || x > 1) return null;
        return (
          <div key={k} className="marker-line" style={{ left: `${x * 100}%` }}>
            {showMarkerLabels && <span>{k}</span>}
          </div>
        );
      })}
      <div className="wave-head" ref={head} />
    </div>
  );
}
