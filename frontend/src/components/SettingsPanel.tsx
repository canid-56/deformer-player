import type { FsEntry, Model, Stem } from "../api/types";
import { fmtDuration, fmtTime } from "../util";

export type RunOptions = { model: string; stems: string[]; overlap: number };

type Props = {
  file: FsEntry | null;
  models: Model[];
  stems: Stem[];
  opts: RunOptions;
  setOpts: (o: RunOptions) => void;
  onStart: () => void;
  busy: boolean;
};

export function SettingsPanel({ file, models, stems, opts, setOpts, onStart, busy }: Props) {
  const model = models.find((m) => m.id === opts.model);
  const all = opts.stems.length === stems.length;
  const toggleStem = (id: string) => {
    const set = new Set(opts.stems);
    if (set.has(id)) set.delete(id); else set.add(id);
    setOpts({ ...opts, stems: stems.map((s) => s.id).filter((s) => set.has(s)) });
  };
  // Decoding scales with the number of stems; the shared trunk does not (rough estimate).
  const est = file?.duration && model ? file.duration * model.speed * (0.45 + 0.55 * (opts.stems.length / stems.length)) : null;

  return (
    <div className="settings">
      <h2>分離する曲</h2>
      <div className="selected">
        {file ? (
          <>
            <div className="file" title={file.path}>🎵 {file.name}</div>
            <div className="meta">
              {file.duration ? fmtTime(file.duration) : "長さ不明"}{file.format ? ` · ${file.format}` : ""}
            </div>
          </>
        ) : (
          <div className="meta">下のフォルダから曲を選ぶか、ウィンドウにドロップしてください</div>
        )}
      </div>

      <h2>モデル</h2>
      <select value={opts.model} onChange={(e) => setOpts({ ...opts, model: e.target.value })}>
        {models.map((m) => (
          <option key={m.id} value={m.id} disabled={!m.available}>
            {m.label}{m.recommended ? "（おすすめ）" : ""}{!m.available ? "（未ダウンロード）" : ""}
          </option>
        ))}
      </select>
      {model && (
        <div className="modelmeta">
          {model.params} · 品質 {model.quality.toFixed(2)} dB · 約{model.speed}×実時間
          {est ? ` · この曲で約${fmtDuration(est)}` : ""}
        </div>
      )}

      <h2>
        出力するステム <span className="h2note">（減らすと速い）</span>
        <button className="link" onClick={() => setOpts({ ...opts, stems: all ? [] : stems.map((s) => s.id) })}>
          {all ? "全て外す" : "全て選ぶ"}
        </button>
      </h2>
      <div className="stems">
        {stems.map((s) => (
          <button key={s.id} className={opts.stems.includes(s.id) ? "on" : ""} onClick={() => toggleStem(s.id)}>
            {s.label}
          </button>
        ))}
      </div>

      <details className="adv">
        <summary>詳細設定（オーバーラップ {opts.overlap.toFixed(2)}）</summary>
        <label>
          窓のオーバーラップ
          <input type="range" min={0} max={0.75} step={0.05} value={opts.overlap}
                 onChange={(e) => setOpts({ ...opts, overlap: Number(e.target.value) })} />
        </label>
        <div className="sub small-note">大きいほど継ぎ目が滑らかですが遅くなります（論文の既定値は0.5）</div>
      </details>

      <button className="primary" disabled={!file || !opts.stems.length || busy} onClick={onStart}>
        分離を開始（キューに追加）
      </button>
    </div>
  );
}
