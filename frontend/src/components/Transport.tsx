import { useEffect } from "react";
import type { EngineSnapshot, MultitrackEngine } from "../audio/engine";
import { mixColor } from "../util";

const ORIG_COLOR = "#9ca3af";
const REMIX_COLOR = "#7c9cff";

type Props = { engine: MultitrackEngine; snap: EngineSnapshot; hasOriginal: boolean };

/**
 * Crossfader (original <-> remix), master volume and the global playback keys.
 * The play buttons themselves sit at the left of the timeline row (PlayControls).
 */
export function Transport({ engine, snap, hasOriginal }: Props) {
  // Space: play / pause. Left / Right: skip 5 s (Shift: 1 s). Ignored while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === "SELECT" || el.tagName === "TEXTAREA" ||
        (el.tagName === "INPUT" && (el as HTMLInputElement).type !== "range");
      if (typing || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.code === "Space") {
        // A focused button would also "click" on Space and toggle back; Space is always play/pause.
        e.preventDefault();
        if (el.tagName === "BUTTON" || el.tagName === "A") el.blur();
        if (!e.repeat) void engine.toggle();
      } else if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
        e.preventDefault(); // also keeps a focused slider from moving
        engine.skip((e.code === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1 : 5));
      }
    };
    // Buttons activate on keyup for Space: swallow that too.
    const onKeyUp = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (e.code === "Space" && (tag === "BUTTON" || tag === "A")) e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKeyUp, true);
    };
  }, [engine]);

  const x = snap.crossfade;
  const xColor = mixColor(ORIG_COLOR, REMIX_COLOR, x);

  return (
    <div className="transport">
      {hasOriginal ? (
        <div className="xfade" style={{ "--x": xColor } as React.CSSProperties}>
          <button className="xlabel" style={{ opacity: 0.45 + 0.55 * (1 - x), color: x < 0.5 ? ORIG_COLOR : undefined }}
                  onClick={() => engine.setCrossfade(0)} title="原曲だけを聴く">原曲</button>
          <input type="range" className="xfader" min={0} max={1} step={0.01} value={x}
                 onDoubleClick={() => engine.setCrossfade(1)}
                 onChange={(e) => engine.setCrossfade(Number(e.target.value))}
                 title="クロスフェーダー（ダブルクリックでリミックスへ）" />
          <button className="xlabel" style={{ opacity: 0.45 + 0.55 * x, color: x > 0.5 ? REMIX_COLOR : undefined }}
                  onClick={() => engine.setCrossfade(1)} title="リミックスだけを聴く">リミックス</button>
        </div>
      ) : (
        <span className="sub small-note xfade">原曲ファイルがないため、原曲との切り替えはできません</span>
      )}
      <span className="sub small-note keys-help">Space 再生/停止 · ←→ 5秒（Shift 1秒）</span>
      <div className="master" title={`マスター音量 ${Math.round(snap.master * 100)}%`}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true" className="sub">
          <path d="M2 6h3l4-3v10L5 10H2z" />
          <path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.5a6 6 0 0 1 0 9" stroke="currentColor" strokeWidth="1.3" fill="none" strokeLinecap="round" />
        </svg>
        <span className="sub">マスター</span>
        <input type="range" className="vol" min={0} max={1.2} step={0.01} value={snap.master}
               style={{ "--p": `${(snap.master / 1.2) * 100}%`, "--c": "#7c9cff" } as React.CSSProperties}
               onChange={(e) => engine.setMaster(Number(e.target.value))} />
      </div>
    </div>
  );
}
