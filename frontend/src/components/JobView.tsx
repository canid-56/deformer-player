import { useCallback, useState } from "react";
import { MarkerBar, useMarkerKeys, useMarkers } from "./Markers";
import { api } from "../api/client";
import { hasFiles, type Job, type Model, type Stem } from "../api/types";
import { useEngine, useEngineSnapshot } from "../hooks";
import { fmtDuration, fmtTime, SILENT_DB } from "../util";
import { TrackList } from "./TrackList";
import { Transport } from "./Transport";

const PHASE: Record<string, string> = {
  waiting: "順番待ち", loading_model: "モデルを読み込み中", decoding: "音声を読み込み中",
  separating: "分離中", writing: "書き出し中", finished: "完了",
};

type Props = {
  job: Job; models: Model[]; stems: Stem[]; toast: (msg: string) => void;
  onCancel: () => void; onResume: () => void; onDiscard: () => void;
};

export function JobView({ job, models, stems, onCancel, onResume, onDiscard, toast }: Props) {
  // Stems the server reports as (almost) silent start muted (and are not downloaded).
  const engine = useEngine(job, SILENT_DB);
  const snap = useEngineSnapshot(engine);
  const [markers, saveMarkers] = useMarkers(job.output_dir);
  const [flashed, setFlashed] = useState<string | null>(null);
  const flash = useCallback((slot: string) => {
    setFlashed(slot);
    window.setTimeout(() => setFlashed((s) => (s === slot ? null : s)), 400);
  }, []);
  useMarkerKeys(engine, markers, saveMarkers, flash);
  const [exporting, setExporting] = useState(false);
  const model = models.find((m) => m.id === job.model);
  const sr = job.sample_rate || 44100;
  const total = job.total_samples / sr;
  const done = job.done_samples / sr;
  const running = job.status === "running" || job.status === "queued";
  const speed = done > 0 ? job.elapsed_sec / done : model?.speed ?? 0;
  const eta = running && total ? (total - done) * speed : 0;

  const exportMix = async () => {
    if (!engine) return;
    const name = window.prompt("書き出すファイル名（.wav）", `remix_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}`);
    if (!name) return;
    setExporting(true);
    try {
      const r = await api.exportMix(job.id, name, engine.exportGains());
      toast(`書き出しました: ${r.path}`);
    } catch (e) {
      toast(`書き出しに失敗しました: ${(e as Error).message}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <div className="jobhead">
        <h1 title={job.source_path ?? job.filename}>{job.filename}</h1>
        <span className="sub">
          {model?.label ?? (job.model === "external" ? "外部の分離済みフォルダ" : job.model)} · {job.stems.length}ステム
        </span>
        <div className="spacer" />
        {running && <button className="ghost" onClick={onCancel}>中止</button>}
        {job.status === "stopped" && (
          <>
            <button className="ghost" onClick={onDiscard} title="途中までの分離結果を削除">破棄</button>
            <button className="primary-btn" onClick={onResume}>▶ 続きから再開</button>
          </>
        )}
      </div>

      {job.status === "error" ? (
        <div className="error">エラー: {job.error}</div>
      ) : job.status === "cancelled" ? (
        <div className="error">中止しました</div>
      ) : job.status === "stopped" ? (
        <>
          <div className="progress stopped"><div style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></div>
          <div className="sub">
            途中で停止中 · {fmtTime(done)} / {fmtTime(total)} まで分離済み（ここまでは再生・書き出しできます）
            {job.error && <span className="error"> · 再開に失敗: {job.error}</span>}
          </div>
        </>
      ) : (
        <>
          <div className="progress"><div style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></div>
          <div className="sub">
            {job.status === "queued" ? (
              <>順番待ち（{(job.queue_position ?? 0) + 1}番目）</>
            ) : job.status === "running" && job.phase !== "separating" ? (
              <>{PHASE[job.phase]}…</>
            ) : running ? (
              <>{fmtTime(done)} / {fmtTime(total)} 分離済み · {speed.toFixed(1)}× 実時間 · 残り約{fmtDuration(eta)}</>
            ) : job.elapsed_sec > 0 ? (
              <>完了 · 曲長 {fmtTime(total)} · 処理 {fmtDuration(job.elapsed_sec)}（{(job.elapsed_sec / (total || 1)).toFixed(1)}× 実時間）</>
            ) : (
              <>曲長 {fmtTime(total)}</>
            )}
          </div>
        </>
      )}

      {engine && snap && job.total_samples > 0 && (
        <>
          <Transport engine={engine} snap={snap} hasOriginal={job.has_original} />
          <MarkerBar engine={engine} markers={markers} save={saveMarkers} active={flashed} />
          <TrackList job={job} engine={engine} snap={snap} stems={stems} running={running}
                     markers={markers} activeMarker={flashed} />
          <div className="export">
            <span className="sub path" title={job.output_dir}>書き出し先: {job.output_dir}</span>
            <button className="small" title="書き出し先をエクスプローラーで開く"
                    onClick={() => api.reveal(job.output_dir).catch((e) => toast(`開けませんでした: ${(e as Error).message}`))}>
              📂 開く
            </button>
            <button disabled={!hasFiles(job) || exporting} onClick={exportMix}
                    title={!hasFiles(job) ? "分離の完了後に使えます" : "今の音量・ミュート・ソロ・クロスフェードで書き出します"}>
              🎚️ {exporting ? "書き出し中…" : "今のミックスを書き出し"}
            </button>
            {hasFiles(job) ? (
              <a className="button" href={api.zipUrl(job.id)} download>📦 全ステムをzip</a>
            ) : (
              <button disabled>📦 全ステムをzip（完了後）</button>
            )}
          </div>
        </>
      )}
    </>
  );
}
