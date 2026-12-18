import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { hasFiles, type Job, type Stem } from "../api/types";
import type { EngineSnapshot, MultitrackEngine } from "../audio/engine";
import { ORIGINAL } from "../audio/engine";
import {
  clampView, FULL_VIEW, fmtTime, loadTrackOrder, saveTrackOrder, SILENT_DB, STEM_COLORS, type View,
} from "../util";
import { PlayControls } from "./PlayControls";
import { StemIcon } from "./StemIcon";
import type { Markers } from "./Markers";
import { SeekBar } from "./SeekBar";
import { Waveform } from "./Waveform";

type Props = {
  job: Job; engine: MultitrackEngine; snap: EngineSnapshot; stems: Stem[]; running: boolean;
  markers: Markers; activeMarker: string | null;
};

const MIN_VISIBLE_SEC = 2;

/** Magnifier glyph for the zoom buttons (so they read as "view zoom", not volume). */
function Magnifier({ plus }: { plus: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="6.5" cy="6.5" r="4.5" />
      <path d="M10 10l4.5 4.5" strokeLinecap="round" />
      <path d="M4.5 6.5h4" strokeLinecap="round" />
      {plus && <path d="M6.5 4.5v4" strokeLinecap="round" />}
    </svg>
  );
}

export function TrackList({ job, engine, snap, stems, running, markers, activeMarker }: Props) {
  const label = (id: string) => job.stem_labels[id] ?? stems.find((s) => s.id === id)?.label ?? id;
  const [order, setOrder] = useState<string[]>(loadTrackOrder);
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length : i;
  };
  const rows = snap.tracks.filter((t) => t.id !== ORIGINAL).sort((a, b) => rank(a.id) - rank(b.id));
  const total = job.total_samples || 1;
  const playhead = useCallback(() => (snap.total ? engine.position() / snap.total : 0), [engine, snap.total]);
  const seek = (f: number) => engine.seek(f * snap.total);
  const allMuted = rows.every((t) => t.mute);
  const noneMuted = rows.every((t) => !t.mute);
  const done = hasFiles(job);

  // ---------------------------------------------------------------- zoom / scroll
  const [view, setViewRaw] = useState<View>(FULL_VIEW);
  const minSpan = snap.total ? Math.min(1, MIN_VISIBLE_SEC / snap.total) : 1;
  const setView = useCallback((v: View) => setViewRaw(clampView(v, minSpan)), [minSpan]);
  const viewRef = useRef(view);
  viewRef.current = view;
  const zoomAt = useCallback((factor: number, anchor: number) => {
    const v = viewRef.current;
    const span = v.span * factor;
    setView({ span, start: anchor - (anchor - v.start) * (span / v.span) });
  }, [setView]);

  // Middle-button (wheel click) drag on the waveforms / timeline pans the view horizontally.
  const box = useRef<HTMLDivElement>(null);
  const panning = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let lastX = 0;
    let width = 1;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 1) return;
      const lane = (e.target as HTMLElement).closest(".wave, .seek") as HTMLElement | null;
      if (!lane) return;
      e.preventDefault(); // no autoscroll cursor
      panning.current = true;
      lastX = e.clientX;
      width = lane.getBoundingClientRect().width || 1;
      try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      el.classList.add("panning");
    };
    const onMove = (e: PointerEvent) => {
      if (!panning.current) return;
      const v = viewRef.current;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      // Update the ref right away so fast moves between renders all add up.
      const next = clampView({ span: v.span, start: v.start - (dx / width) * v.span }, minSpan);
      viewRef.current = next;
      setView(next);
    };
    const onUp = (e: PointerEvent) => {
      if (!panning.current) return;
      panning.current = false;
      try { el.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
      el.classList.remove("panning");
    };
    // Windows starts its autoscroll mode on middle mousedown: suppress it inside the track area.
    const noAuto = (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("mousedown", noAuto);
    el.addEventListener("auxclick", noAuto);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("mousedown", noAuto);
      el.removeEventListener("auxclick", noAuto);
    };
  }, [setView, minSpan]);

  // Zoom slider: logarithmic, 0 = whole song, 1 = MIN_VISIBLE_SEC on screen.
  const maxZoomLog = Math.log(1 / minSpan);
  const zoomLevel = maxZoomLog > 0 ? Math.log(1 / view.span) / maxZoomLog : 0;
  const zoomAnchor = () => {
    const p = playhead();
    const v = viewRef.current;
    return p >= v.start && p <= v.start + v.span ? p : v.start + v.span / 2;
  };
  const setZoomLevel = (z: number) => {
    const v = viewRef.current;
    const span = Math.exp(-z * maxZoomLog);
    const a = zoomAnchor();
    setView({ span, start: a - (a - v.start) * (span / v.span) });
  };

  // ---------------------------------------------------------------- per-frame: meters + follow
  const meters = useRef(new Map<string, { icon: HTMLElement | null; bar: HTMLElement | null }>());
  const meterRef = (id: string, key: "icon" | "bar") => (el: HTMLElement | null) => {
    const m = meters.current.get(id) ?? { icon: null, bar: null };
    m[key] = el;
    meters.current.set(id, m);
  };
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const levels = engine.levels();
      for (const [id, m] of meters.current) {
        const l = levels[id] ?? 0;
        if (m.icon) m.icon.style.transform = `scale(${1 + 0.55 * l})`;
        if (m.icon) m.icon.style.filter = l > 0.02 ? `drop-shadow(0 0 ${2 + 8 * l}px var(--glow))` : "";
        if (m.bar) m.bar.style.height = `${l * 100}%`;
      }
      // Keep the playhead on screen while zoomed in (page forward like a DAW), unless the user is panning.
      const v = viewRef.current;
      if (v.span < 1 && engine.getSnapshot().playing && !panning.current) {
        const f = playhead();
        if (f > v.start + v.span * 0.97 || f < v.start) setView({ span: v.span, start: f - v.span * 0.05 });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engine, playhead, setView]);

  // ---------------------------------------------------------------- drag & drop reordering
  const [armed, setArmed] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  const drop = () => {
    if (!dragging || !over || dragging === over.id) return;
    const ids = rows.map((t) => t.id).filter((id) => id !== dragging);
    ids.splice(ids.indexOf(over.id) + (over.after ? 1 : 0), 0, dragging);
    // Keep the positions of stems this song does not have (other separators' names, etc.).
    const next = [...ids, ...order.filter((id) => !ids.includes(id))];
    setOrder(next);
    saveTrackOrder(next);
  };
  const endDrag = () => {
    setArmed(null);
    setDragging(null);
    setOver(null);
  };

  const zoomed = view.span < 0.999;
  const markerFracs: [string, number][] = snap.total
    ? Object.entries(markers).map(([k, sec]) => [k, sec / snap.total] as [string, number])
    : [];
  const firstLoaded = rows.find((t) => t.loadedUntil > 0)?.id;

  return (
    <div className="tracks" ref={box}>
      <div className="grid thead">
        <span>パート <span className="h2note">（⋮⋮ をドラッグで並べ替え）</span></span>
        <span className="center" title="ソロ">S</span>
        <span className="center" title="ミュート">M</span>
        <div className="bulk">
          <button className={`small ${allMuted ? "on-danger" : ""}`} onClick={() => engine.setAllMuted(true)}>全ミュート</button>
          <button className="small" disabled={noneMuted} onClick={() => engine.setAllMuted(false)}
                  title="全パートのミュートとソロを解除">全解除</button>
        </div>
        <span className="sub small-note">ホイールボタンを押したままドラッグで横スクロール</span>
        <span />
      </div>

      {/* timeline: same column as the waveforms, so every playhead lines up */}
      <div className="grid ruler">
        <PlayControls engine={engine} snap={snap} running={running} />
        <div className="zoom">
          <button className="zbtn" title="縮小" onClick={() => zoomAt(2, zoomAnchor())} disabled={!zoomed}>
            <Magnifier plus={false} />
          </button>
          <input type="range" className="zoom-slider" min={0} max={1} step={0.001} value={zoomLevel}
                 title={`表示の拡大率 ×${(1 / view.span).toFixed(1)}（ダブルクリックで全体）`}
                 onChange={(e) => setZoomLevel(Number(e.target.value))}
                 onDoubleClick={() => setView(FULL_VIEW)} disabled={maxZoomLog <= 0} />
          <button className="zbtn" title="拡大" onClick={() => zoomAt(0.5, zoomAnchor())}
                  disabled={view.span <= minSpan + 1e-6}>
            <Magnifier plus />
          </button>
        </div>
        <SeekBar engine={engine} snap={snap} running={running} view={view}
                 markers={markers} activeMarker={activeMarker} />
        <span className="sub total">{fmtTime(snap.total)}</span>
      </div>

      {/* horizontal scrollbar, right under the timeline (always shown so the layout never jumps) */}
      <div className="grid hscroll-row">
        <span />
        <span />
        <span />
        <span className="sub small-note view-range">
          {zoomed
            ? `表示 ${fmtTime(view.start * snap.total)}–${fmtTime((view.start + view.span) * snap.total)}`
            : "全体を表示中"}
        </span>
        <input className="hscroll" type="range" min={0} max={Math.max(1e-6, 1 - view.span)} step={0.0005}
               value={view.start} disabled={!zoomed}
               onChange={(e) => setView({ span: view.span, start: Number(e.target.value) })}
               style={{ "--thumb": `${Math.max(4, view.span * 100)}%` } as React.CSSProperties}
               title="ドラッグで横スクロール" />
        <span />
      </div>

      {rows.map((t) => {
        const rms = job.stem_rms_db[t.id];
        const silent = rms !== undefined && rms < SILENT_DB;
        const color = STEM_COLORS[t.id] ?? "#7c9cff";
        const cls = [
          "grid", "track", t.mute ? "muted" : "", dragging === t.id ? "dragging" : "",
          over?.id === t.id && dragging !== t.id ? (over.after ? "drop-after" : "drop-before") : "",
        ].join(" ");
        return (
          <div
            key={t.id}
            className={cls}
            style={{ "--glow": color } as React.CSSProperties}
            draggable={armed === t.id}
            onDragStart={(e) => {
              setDragging(t.id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", t.id);
            }}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              setOver({ id: t.id, after: e.clientY > r.top + r.height / 2 });
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation(); // not a file drop for the app
              drop();
              endDrag();
            }}
            onDragEnd={endDrag}
          >
            <div className="name">
              <span className="grip" title="ドラッグで並べ替え"
                    onPointerDown={() => setArmed(t.id)} onPointerUp={() => !dragging && setArmed(null)}>⋮⋮</span>
              <i className="meter" title="音量メーター"><b ref={meterRef(t.id, "bar")} style={{ background: color }} /></i>
              <span className="icon" ref={meterRef(t.id, "icon")} style={{ color }}><StemIcon id={t.id} /></span>
              <div className="label">
                {label(t.id)}
                <div className="hint">
                  {silent ? "ほぼ無音" : rms !== undefined ? `${rms.toFixed(0)} dB` : ""}
                  {t.loading ? " · 読み込み中" : ""}
                </div>
              </div>
            </div>
            <button className={`ms solo ${t.solo ? "on" : ""}`} title="ソロ（他のパートをミュート）"
                    onClick={() => engine.setSolo(t.id, !t.solo)}>S</button>
            <button className={`ms mute ${t.mute ? "on" : ""}`} title="ミュート"
                    onClick={() => engine.setTrack(t.id, { mute: !t.mute })}>M</button>
            <input type="range" className="vol" min={0} max={1.5} step={0.01} value={t.volume}
                   style={{ "--p": `${(t.volume / 1.5) * 100}%`, "--c": t.mute ? "#4b5263" : color } as React.CSSProperties}
                   title={`音量 ${Math.round(t.volume * 100)}%（ダブルクリックで100%）`}
                   onDoubleClick={() => engine.setTrack(t.id, { volume: 1 })}
                   onChange={(e) => engine.setTrack(t.id, { volume: Number(e.target.value) })} />
            {t.loadedUntil > 0 ? (
              <Waveform peaks={t.peaks} color={color} loaded={t.loadedUntil / total} view={view}
                        playhead={playhead} dim={t.mute} onSeek={seek}
                        markers={markerFracs} showMarkerLabels={t.id === firstLoaded} />
            ) : (
              <div className="wave placeholder">
                {t.mute ? "ミュート中（解除すると読み込みます）" : "読み込み待ち…"}
              </div>
            )}
            {done ? (
              <a className="dl" href={api.stemWavUrl(job.id, t.id)} download>⬇ wav</a>
            ) : (
              <span className="dl disabled">⬇ wav</span>
            )}
          </div>
        );
      })}

    </div>
  );
}
