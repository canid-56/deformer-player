import { useEffect } from "react";
import type { Job } from "../api/types";
import { fmtTime } from "../util";

type Props = { job: Job; onKeep: () => void; onDiscard: () => void; onClose: () => void };

/** Asked when stopping a job: keep (write) the finished part, discard it, or keep going. */
export function StopDialog({ job, onKeep, onDiscard, onClose }: Props) {
  const sr = job.sample_rate || 44100;
  const done = job.done_samples / sr;
  const total = job.total_samples / sr;
  const resumedQueued = job.status === "queued" && job.done_samples > 0;
  const nothingYet = job.done_samples === 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <h2>分離を中止しますか？</h2>
        {nothingYet ? (
          <p className="sub">まだ分離済みの部分がありません。中止すると順番待ちから外します。</p>
        ) : (
          <p className="sub">
            {fmtTime(done)} / {fmtTime(total)} まで分離済みです。
            書き出しておけば、そこまでを再生・書き出しでき、あとで続きから再開できます。
          </p>
        )}
        <div className="modal-actions">
          {!nothingYet && (
            <button className="primary-btn" autoFocus onClick={onKeep}>
              {resumedQueued ? "途中までの状態に戻す" : `ここまで（${fmtTime(done)}）を書き出して中止`}
            </button>
          )}
          <button className="danger-btn" onClick={onDiscard}>
            {nothingYet ? "中止する" : "破棄して中止（この曲の分離結果を削除）"}
          </button>
          <button className="ghost" onClick={onClose}>続ける</button>
        </div>
      </div>
    </div>
  );
}
