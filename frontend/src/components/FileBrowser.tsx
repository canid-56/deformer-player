import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { FsEntry, FsListing, Result, Settings } from "../api/types";
import { useInterval } from "../hooks";
import { fmtTime } from "../util";

type Props = {
  settings: Settings;
  setSettings: (s: Settings) => void;
  selected: string | null;            // selected input path
  onSelectFile: (e: FsEntry) => void;
  onOpenResult: (path: string) => void;
  activeResult: string | null;        // output_dir of the job on screen
  refreshKey: number;                 // bump to reload now
  polling: boolean;                   // reload periodically (jobs are running)
  toast: (msg: string) => void;
};

export function FileBrowser(p: Props) {
  const [tab, setTab] = useState<"in" | "out">("in");
  const [cwd, setCwd] = useState<string | null>(null); // browsing inside input_dir
  const [listing, setListing] = useState<FsListing | null>(null);
  const [results, setResults] = useState<Result[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dir = tab === "in" ? cwd ?? p.settings.input_dir : p.settings.output_dir;

  const reload = () => {
    const req = tab === "in" ? api.list(dir).then(setListing) : api.results().then(setResults);
    req.then(() => setError(null)).catch((e) => setError((e as Error).message));
  };
  useInterval(reload, p.polling ? 2000 : 10000);
  // reload immediately when the folder, tab or refreshKey changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reload, [tab, dir, p.refreshKey]);

  const change = async () => {
    const which = tab === "in" ? "input_dir" : "output_dir";
    try {
      const r = await api.pickDir(dir, tab === "in" ? "読み込み元フォルダを選択" : "書き出し先フォルダを選択");
      if (!r.path) return;
      const s = await api.saveSettings({ [which]: r.path });
      p.setSettings(s);
      if (tab === "in") setCwd(null);
    } catch (e) {
      p.toast(`フォルダを変更できませんでした: ${(e as Error).message}`);
    }
  };

  const reveal = () => api.reveal(dir).catch((e) => p.toast(`エクスプローラーを開けませんでした: ${(e as Error).message}`));

  return (
    <div className="browser">
      <div className="tabs">
        <button className={tab === "in" ? "on" : ""} onClick={() => setTab("in")}>📂 読み込み元</button>
        <button className={tab === "out" ? "on" : ""} onClick={() => setTab("out")}>💾 書き出し先</button>
      </div>
      <div className="pathbar">
        <div className="path" title={dir}><bdi>{dir}</bdi></div>
        <button className="small" onClick={change} title="フォルダ選択ダイアログを開きます">変更…</button>
        <button className="small" onClick={reveal} title="エクスプローラーで開く">📂</button>
        <button className="small" title="再読み込み" onClick={reload}>⟳</button>
      </div>
      {error && <div className="error small-note">{error}</div>}

      <div className="files">
        {tab === "in" && listing && (
          <>
            {cwd && listing.parent && cwd !== p.settings.input_dir && (
              <div className="f" onClick={() => setCwd(listing.parent)}>
                <span>↩</span><div className="n">..</div><span />
              </div>
            )}
            {listing.entries.map((e) => (
              <div key={e.path}
                   className={`f ${e.path === p.selected ? "sel" : ""}`}
                   onClick={() => (e.type === "dir" ? setCwd(e.path) : p.onSelectFile(e))}
                   title={e.path}>
                <span>{e.type === "dir" ? "📁" : "🎵"}</span>
                <div>
                  <div className="n">{e.name}</div>
                  <div className="d">
                    {e.type === "dir" ? "フォルダ" : [e.duration ? fmtTime(e.duration) : null, e.format].filter(Boolean).join(" · ")}
                  </div>
                </div>
                {e.type === "dir" && e.openable ? (
                  <button className="pill done" title="分離済みのパートとしてプレーヤーで開く"
                          onClick={(ev) => { ev.stopPropagation(); p.onOpenResult(e.path); }}>▶ プレーヤーで開く</button>
                ) : (
                  <FileBadge e={e} onOpen={p.onOpenResult} />
                )}
              </div>
            ))}
            {!listing.entries.length && <div className="empty">音声ファイルがありません</div>}
          </>
        )}

        {tab === "out" && results && (
          <>
            {results.map((r) => (
              <div key={r.path} className={`f ${r.path === p.activeResult ? "sel" : ""}`}
                   onClick={() => p.onOpenResult(r.path)} title={r.path}>
                <span>📁</span>
                <div>
                  <div className="n">{r.name}</div>
                  <div className="d">
                    {r.model === "external"
                      ? `外部 · ${r.stems.length}パート`
                      : `${r.source} · ${fmtTime(r.duration)} · ${r.model.replace("deformer_", "")} · ${r.stems.length}ステム`}
                  </div>
                </div>
                {r.partial ? (
                  <span className="pill q" title="途中で停止中（開くと続きから再開できます）">途中 {Math.round(r.progress * 100)}%</span>
                ) : (
                  <span className="d">{new Date(r.created_at * 1000).toLocaleDateString()}</span>
                )}
              </div>
            ))}
            {!results.length && <div className="empty">まだ分離結果がありません</div>}
          </>
        )}
      </div>
    </div>
  );
}

function FileBadge({ e, onOpen }: { e: FsEntry; onOpen: (path: string) => void }) {
  if (e.job?.status === "running") return <span className="pill run">分離中 {Math.round(e.job.progress * 100)}%</span>;
  if (e.job?.status === "queued") return <span className="pill q">待ち {(e.job.queue_position ?? 0) + 1}</span>;
  if (e.result_dir)
    return (
      <button className={`pill ${e.result_partial ? "q" : "done"}`}
              title={e.result_partial ? "途中まで分離した結果を開く（続きから再開できます）" : "結果を開く"}
              onClick={(ev) => { ev.stopPropagation(); onOpen(e.result_dir!); }}>
        {e.result_partial ? "途中まで ▸" : "分離済み ▸"}
      </button>
    );
  return <span />;
}
