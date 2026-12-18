import { useEffect, useRef } from "react";
import type { EngineSnapshot, MultitrackEngine } from "../audio/engine";
import { fmtTime } from "../util";

type Props = { engine: MultitrackEngine; snap: EngineSnapshot; running: boolean };

/** Play / skip buttons and the time readout, at the left end of the timeline row. */
export function PlayControls({ engine, snap, running }: Props) {
  const timeRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      if (timeRef.current) timeRef.current.textContent = fmtTime(engine.position());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engine]);

  return (
    <div className="play-controls">
      <button className="tbtn" title="先頭へ" onClick={() => engine.seek(0)}>⏮</button>
      <button className="tbtn" title="5秒戻る（←、Shift+←で1秒）" onClick={() => engine.skip(-5)}>⏪</button>
      <button className="play" title="再生 / 一時停止（Space）" onClick={() => void engine.toggle()}>
        {snap.playing ? "⏸" : "▶"}
      </button>
      <button className="tbtn" title="5秒進む（→、Shift+→で1秒）" onClick={() => engine.skip(5)}>⏩</button>
      <div className="time">
        <b ref={timeRef}>0:00</b>
        <span className="sub"> / {fmtTime(snap.available)}</span>
        {snap.buffering ? (
          <div className="buffering">分離待ち…</div>
        ) : running ? (
          <div className="time-note sub">まで再生可能</div>
        ) : null}
      </div>
    </div>
  );
}
