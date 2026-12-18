import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api } from "./api/client";
import { isActive, type Job } from "./api/types";
import { MultitrackEngine } from "./audio/engine";

/** Live job state: initial fetch, then the SSE stream until the job reaches a terminal status. */
export function useJob(jobId: string | null, initial?: Job | null): Job | null {
  const [job, setJob] = useState<Job | null>(initial ?? null);
  useEffect(() => {
    setJob(initial && initial.id === jobId ? initial : null);
    if (!jobId) return;
    let closed = false;
    const es = new EventSource(api.eventsUrl(jobId));
    es.addEventListener("job", (ev) => {
      const j = JSON.parse((ev as MessageEvent).data) as Job;
      if (!closed) setJob(j);
      if (j.status !== "queued" && j.status !== "running") es.close();
    });
    es.onerror = () => {
      // The stream ends after a terminal status; otherwise fall back to one fetch.
      if (es.readyState === EventSource.CLOSED && !closed) api.job(jobId).then(setJob).catch(() => {});
    };
    return () => {
      closed = true;
      es.close();
    };
    // `initial` changes when the job is (re)opened, e.g. after a resume: reconnect then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, initial]);
  return job;
}

/** One MultitrackEngine per job, fed with the job's progress. */
export function useEngine(job: Job | null, silentDb: number) {
  const [engine, setEngine] = useState<MultitrackEngine | null>(null);
  const ready = job && job.sample_rate > 0;
  const id = ready ? job.id : null;

  useEffect(() => {
    if (!id || !job) return;
    const e = new MultitrackEngine({
      jobId: id, sampleRate: job.sample_rate, channels: job.channels, stems: job.stems, silentDb,
      hasOriginal: job.has_original,
    });
    setEngine(e);
    return () => {
      e.dispose();
      setEngine(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (engine && job)
      engine.update(job.total_samples, job.done_samples, !isActive(job), job.stem_rms_db);
  }, [engine, job?.total_samples, job?.done_samples, job?.status, job?.stem_rms_db]);

  return engine;
}

const noop = () => () => {};
const none = () => null;

export function useEngineSnapshot(engine: MultitrackEngine | null) {
  return useSyncExternalStore(engine ? engine.subscribe : noop, engine ? engine.getSnapshot : none);
}

/** Calls `fn` on every animation frame while `active`. */
export function useAnimationFrame(fn: () => void, active: boolean) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const loop = () => {
      ref.current();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [active]);
}

/** Re-runs `fn` every `ms` while mounted. */
export function useInterval(fn: () => void, ms: number | null) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (ms === null) return;
    const t = window.setInterval(() => ref.current(), ms);
    return () => window.clearInterval(t);
  }, [ms]);
}
