import { useCallback, useEffect, useState } from "react";
import { api } from "./api/client";
import type { FsEntry, Job, Model, Settings, Stem, SystemInfo } from "./api/types";
import { isActive } from "./api/types";
import { FileBrowser } from "./components/FileBrowser";
import { JobView } from "./components/JobView";
import { SettingsPanel, type RunOptions } from "./components/SettingsPanel";
import { HelpDialog } from "./components/HelpDialog";
import { StopDialog } from "./components/StopDialog";
import { useInterval, useJob } from "./hooks";

export default function App() {
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [stems, setStems] = useState<Stem[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [opts, setOpts] = useState<RunOptions>({ model: "", stems: [], overlap: 0.25 });
  const [file, setFile] = useState<FsEntry | null>(null);
  const [current, setCurrent] = useState<Job | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [toasts, setToasts] = useState<{ id: number; msg: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const job = useJob(current?.id ?? null, current);

  const toast = useCallback((msg: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  }, []);

  useEffect(() => {
    Promise.all([api.system(), api.stems(), api.models(), api.settings(), api.jobs()])
      .then(([sys, st, ms, se, js]) => {
        setSystem(sys);
        setStems(st);
        setModels(ms);
        setSettings(se);
        setJobs(js);
        const rec = ms.find((m) => m.recommended && m.available) ?? ms.find((m) => m.available);
        setOpts((o) => ({ ...o, model: rec?.id ?? "", stems: st.map((s) => s.id) }));
        const running = js.find(isActive);
        if (running) setCurrent(running);
      })
      .catch((e) => setBootError((e as Error).message));
  }, []);

  const anyActive = jobs.some(isActive);
  useInterval(() => { api.jobs().then(setJobs).catch(() => {}); }, anyActive ? 1500 : 5000);

  const openJob = (j: Job) => setCurrent(j);

  const selectFile = (e: FsEntry) => {
    setFile(e);
    if (e.job) api.job(e.job.id).then(openJob).catch(() => {});
  };

  const openResult = (path: string) => {
    api.openResult(path).then(openJob).catch((e) => toast(`結果を開けませんでした: ${(e as Error).message}`));
  };

  const start = async () => {
    if (!file) return;
    try {
      const j = await api.createJob({ path: file.path, ...opts });
      openJob(j);
      setJobs((js) => [j, ...js]);
      setRefreshKey((k) => k + 1);
    } catch (e) {
      toast(`開始できませんでした: ${(e as Error).message}`);
    }
  };

  const [stopAsk, setStopAsk] = useState(false);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && (el as HTMLInputElement).type !== "range")) return;
      if (e.key === "?") {
        e.preventDefault();
        setHelp((h) => !h);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const stop = async (keep: boolean) => {
    setStopAsk(false);
    if (!job) return;
    try {
      await api.cancelJob(job.id, keep);
      setRefreshKey((k) => k + 1);
    } catch (e) {
      toast(`中止できませんでした: ${(e as Error).message}`);
    }
  };

  const resume = async () => {
    if (!job) return;
    try {
      openJob(await api.resumeJob(job.id)); // new object -> SSE reconnects
      setRefreshKey((k) => k + 1);
    } catch (e) {
      toast(`再開できませんでした: ${(e as Error).message}`);
    }
  };

  const discardStopped = async () => {
    if (!job || !window.confirm("途中までの分離結果を削除しますか？（書き出したミックスは残ります）")) return;
    await stop(false);
  };

  // Drag & drop anywhere: upload and queue with the current options.
  const onDrop = async (ev: React.DragEvent) => {
    ev.preventDefault();
    setDragging(false);
    const f = ev.dataTransfer.files[0];
    if (!f) return;
    try {
      const j = await api.uploadJob(f, opts);
      openJob(j);
      setJobs((js) => [j, ...js]);
      toast(`${f.name} をキューに追加しました`);
    } catch (e) {
      toast(`アップロードできませんでした: ${(e as Error).message}`);
    }
  };

  if (bootError)
    return (
      <div className="boot">
        <h1>バックエンドに接続できません</h1>
        <p>{bootError}</p>
        <p className="sub">Python 側（<code>uv run backend</code>）が起動しているか確認してください。</p>
      </div>
    );
  if (!settings) return <div className="boot sub">読み込み中…</div>;

  const running = jobs.filter((j) => j.status === "running").length;
  const queued = jobs.filter((j) => j.status === "queued").length;

  return (
    <div
      className="app"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return; // e.g. reordering tracks
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={onDrop}
    >
      <div className="topbar">
        <a className="logo" href="https://github.com/canid-56/deformer-player" target="_blank" rel="noreferrer"
           title="DeFormer Player by canid-56 — github.com/canid-56/deformer-player (CC BY 4.0)">
          De<span>Former</span> Player
        </a>
        {system && <span className="chip">GPU: {system.device}{system.vram_gb ? ` · ${system.vram_gb}GB` : ""}</span>}
        <span className="chip">キュー: 実行中 {running} / 待ち {queued}</span>
        <div className="spacer" />
        <button className="help-btn" onClick={() => setHelp(true)} title="使い方とキー操作（?キー）">？ ヘルプ</button>
        <a className="chip credit" href="https://game-icons.net" target="_blank" rel="noreferrer"
           title="楽器アイコン: game-icons.net（Lorc, Delapouite ほか / CC BY 3.0）、Material Design Icons（Apache 2.0）">
          アイコン: game-icons.net (CC BY 3.0)
        </a>
        <span className="chip" title="DeFormer のモデルとコードのライセンス">DeFormer: CC BY-NC 4.0 · 非商用のみ</span>
      </div>

      <div className="layout">
        <aside>
          <SettingsPanel file={file} models={models} stems={stems} opts={opts} setOpts={setOpts}
                         onStart={start} busy={false} />
          <FileBrowser settings={settings} setSettings={setSettings} selected={file?.path ?? null}
                       onSelectFile={selectFile} onOpenResult={openResult}
                       activeResult={job?.output_dir ?? null} refreshKey={refreshKey}
                       polling={anyActive} toast={toast} />
        </aside>
        <main>
          {job ? (
            <JobView key={job.id} job={job} models={models} stems={stems} toast={toast}
                     onCancel={() => setStopAsk(true)} onResume={resume} onDiscard={discardStopped} />
          ) : (
            <div className="welcome">
              {!models.some((m) => m.available) && (
                <div className="notice">
                  <b>モデルがまだダウンロードされていません。</b>
                  <p>
                    DeFormer Player のフォルダにある <code>setup.bat</code>（Mac / Linux は <code>bash setup.sh</code>）を
                    実行して、モデルをダウンロードしてください。終わったらこの画面を再読み込みします。
                  </p>
                  <p className="sub">分離済みのフォルダを開いて再生・耳コピするだけなら、モデルがなくても使えます。</p>
                </div>
              )}
              <h1>曲を選んで分離しましょう</h1>
              <ol>
                <li>左下の「読み込み元」から曲を選ぶ（またはこの画面にドロップ）</li>
                <li>モデルと出力するパートを選んで「分離を開始」</li>
                <li>分離が進んだ所から、パートごとに聴けます</li>
              </ol>
              <p className="sub">使い方とキー操作は、右上の「？ ヘルプ」（または <kbd>?</kbd> キー）で見られます。</p>
            </div>
          )}
        </main>
      </div>

      {dragging && <div className="dropzone">ドロップしてキューに追加</div>}
      {help && <HelpDialog onClose={() => setHelp(false)} />}
      {stopAsk && job && isActive(job) && (
        <StopDialog job={job} onKeep={() => stop(true)} onDiscard={() => stop(false)} onClose={() => setStopAsk(false)} />
      )}
      <div className="toasts">
        {toasts.map((t) => <div key={t.id} className="toast">{t.msg}</div>)}
      </div>
    </div>
  );
}
