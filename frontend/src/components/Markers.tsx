import { useCallback, useEffect, useState } from "react";
import type { MultitrackEngine } from "../audio/engine";
import { fmtTimeFine } from "../util";

/** Cue points for ear-copying: slot "1".."9","0" -> seconds. */
export type Markers = Record<string, number>;
export const MARKER_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

const storageKey = (songKey: string) => `deformer-player.markers:${songKey}`;

/** Markers of one song, remembered in this browser (keyed by the result folder). */
export function useMarkers(songKey: string) {
  const [markers, setMarkers] = useState<Markers>(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey(songKey)) ?? "{}") as Markers;
    } catch {
      return {};
    }
  });
  const save = useCallback((next: Markers) => {
    setMarkers(next);
    try {
      localStorage.setItem(storageKey(songKey), JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
  }, [songKey]);
  return [markers, save] as const;
}

/**
 * Number keys: an empty slot is set to the current position, a set slot jumps there and plays.
 * Shift + number re-sets the slot to the current position.
 */
export function useMarkerKeys(engine: MultitrackEngine | null, markers: Markers, save: (m: Markers) => void,
                              flash: (slot: string) => void) {
  useEffect(() => {
    if (!engine) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === "SELECT" || el.tagName === "TEXTAREA" ||
        (el.tagName === "INPUT" && (el as HTMLInputElement).type !== "range");
      if (typing || e.ctrlKey || e.altKey || e.metaKey) return;
      // e.code keeps Shift+1 ("!") mapped to slot 1 on any keyboard layout.
      const m = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
      if (!m) return;
      e.preventDefault();
      const slot = m[1];
      if (e.shiftKey || markers[slot] === undefined) {
        save({ ...markers, [slot]: engine.position() });
      } else {
        void engine.playFrom(markers[slot]);
      }
      flash(slot);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [engine, markers, save, flash]);
}

type BarProps = {
  engine: MultitrackEngine;
  markers: Markers;
  save: (m: Markers) => void;
  active: string | null;
};

/**
 * Ten key-cap slots (1..9, 0) mirroring the number keys: an empty slot registers the
 * current position, a set slot plays from it. Shift+click re-registers, ✕ clears.
 */
export function MarkerBar({ engine, markers, save, active }: BarProps) {
  const any = MARKER_KEYS.some((k) => markers[k] !== undefined);
  const register = (k: string) => save({ ...markers, [k]: engine.position() });
  return (
    <div className="markerbar">
      <div className="marker-title">
        <b>📍 マーカー</b>
        <span className="sub small-note">
          数字キー（またはクリック）: <span className="kbd-ex">空き</span> → 今の位置を登録 ／
          <span className="kbd-ex set">登録済み</span> → そこから再生 · Shift で登録し直し
        </span>
        {any && <button className="small clear-all" onClick={() => save({})} title="この曲のマーカーをすべて削除">全削除</button>}
      </div>
      <div className="slots">
        {MARKER_KEYS.map((k) => {
          const sec = markers[k];
          const set = sec !== undefined;
          return (
            <div key={k} className={`slot ${set ? "set" : "empty"} ${active === k ? "flash" : ""}`}>
              <button
                className="slot-main"
                title={set ? `${k}キー: ${fmtTimeFine(sec)} から再生（Shift+クリックで今の位置に登録し直し）` : `${k}キー: 今の位置を登録`}
                onClick={(e) => (set && !e.shiftKey ? void engine.playFrom(sec) : register(k))}
              >
                <span className="keycap">{k}</span>
                <span className="slot-time">{set ? `▶ ${fmtTimeFine(sec)}` : "＋ 登録"}</span>
              </button>
              {set && (
                <button className="slot-x" title="このマーカーを削除" onClick={() => {
                  const next = { ...markers };
                  delete next[k];
                  save(next);
                }}>✕</button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
