import { useEffect, useRef } from "react";
import type { EngineSnapshot, MultitrackEngine } from "../audio/engine";
import { fmtTime, type View } from "../util";

type Props = {
  engine: MultitrackEngine; snap: EngineSnapshot; running: boolean; view: View;
  markers: Record<string, number>; activeMarker: string | null;
};

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/**
 * Timeline seek bar over the visible window. It sits in the waveform column of
 * the track grid, so its playhead lines up with every waveform's playhead.
 */
export function SeekBar({ engine, snap, running, view, markers, activeMarker }: Props) {
  const playedRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const total = snap.total || 1;
  const toPct = (sec: number) => clamp01((sec / total - view.start) / view.span) * 100;
  const availPct = toPct(snap.available);
  const availVisible = (snap.available / total - view.start) / view.span;

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const f = (engine.position() / total - view.start) / view.span;
      if (playedRef.current) playedRef.current.style.width = `${clamp01(f) * 100}%`;
      if (headRef.current) {
        headRef.current.style.display = f < 0 || f > 1 ? "none" : "";
        headRef.current.style.left = `${f * 100}%`;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engine, total, view.start, view.span]);

  const seekFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    engine.seek((view.start + clamp01((e.clientX - r.left) / r.width) * view.span) * total);
  };

  // Tick marks for the visible window (seconds), about every 80 px.
  const visibleSec = view.span * total;
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => visibleSec / s <= 12) ?? 600;
  const first = Math.ceil((view.start * total) / step) * step;
  const ticks: number[] = [];
  for (let t = first; t <= (view.start + view.span) * total; t += step) ticks.push(t);

  return (
    <div
      className="seek"
      onPointerDown={(e) => {
        if (e.button !== 0) return; // middle button pans (TrackList)
        e.currentTarget.setPointerCapture(e.pointerId);
        seekFromPointer(e);
      }}
      onPointerMove={(e) => { if (e.buttons & 1) seekFromPointer(e); }}
    >
      {ticks.map((t) => (
        <span key={t} className="tick" style={{ left: `${toPct(t)}%` }}>{fmtTime(t)}</span>
      ))}
      <div className="rail" />
      <div className="avail" style={{ width: `${availPct}%` }} />
      <div className="played" ref={playedRef} />
      <div className="head" ref={headRef} />
      {Object.entries(markers).map(([k, sec]) => {
        const f = (sec / total - view.start) / view.span;
        if (f < 0 || f > 1) return null;
        return (
          <button key={k} className={`flag ${activeMarker === k ? "flash" : ""}`} style={{ left: `${f * 100}%` }}
                  title={`${k}キー: ここから再生`}
                  onPointerDown={(e) => { e.stopPropagation(); void engine.playFrom(sec); }}>{k}</button>
        );
      })}
      {running && availVisible > 0 && availVisible < 0.995 && (
        <div className="label" style={{ left: `${availPct}%` }}>ここまで分離済み ▾</div>
      )}
    </div>
  );
}
