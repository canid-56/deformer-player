import type { FsListing, Job, Model, Result, Settings, Stem, SystemInfo } from "./types";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, init);
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      msg = body.detail ?? body.message ?? msg;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, msg);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  system: () => req<SystemInfo>("/system"),
  stems: () => req<Stem[]>("/stems"),
  models: () => req<Model[]>("/models"),
  settings: () => req<Settings>("/settings"),
  saveSettings: (s: Partial<Settings>) => req<Settings>("/settings", json("PUT", s)),
  pickDir: (initial?: string, title?: string) =>
    req<{ path: string | null }>("/fs/pick-dir", json("POST", { initial, title })),
  reveal: (path: string) => req<void>("/fs/reveal", json("POST", { path })),
  list: (path?: string) => req<FsListing>(`/fs/list${path ? `?path=${encodeURIComponent(path)}` : ""}`),
  results: () => req<Result[]>("/results"),
  openResult: (path: string) => req<Job>("/results/open", json("POST", { path })),

  jobs: () => req<Job[]>("/jobs"),
  job: (id: string) => req<Job>(`/jobs/${id}`),
  createJob: (p: { path: string; model: string; stems: string[]; overlap: number }) =>
    req<Job>("/jobs", json("POST", p)),
  uploadJob: (file: File, p: { model: string; stems: string[]; overlap: number }) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("model", p.model);
    fd.append("stems", JSON.stringify(p.stems));
    fd.append("overlap", String(p.overlap));
    return req<Job>("/jobs", { method: "POST", body: fd });
  },
  cancelJob: (id: string, keep: boolean) => req<void>(`/jobs/${id}?keep=${keep}`, { method: "DELETE" }),
  resumeJob: (id: string) => req<Job>(`/jobs/${id}/resume`, { method: "POST" }),
  exportMix: (id: string, name: string, gains: Record<string, number>) =>
    req<{ path: string }>(`/jobs/${id}/export`, json("POST", { name, gains })),

  zipUrl: (id: string) => `/api/jobs/${id}/zip`,
  stemWavUrl: (id: string, stem: string) => `/api/jobs/${id}/stems/${encodeURIComponent(stem)}.wav`,
  eventsUrl: (id: string) => `/api/jobs/${id}/events`,

  /** Raw int16 interleaved PCM for samples [start, end). Returns null when nothing is available yet. */
  async audio(id: string, stem: string, start: number, end?: number, signal?: AbortSignal) {
    const q = `start=${start}${end !== undefined ? `&end=${end}` : ""}`;
    const res = await fetch(`/api/jobs/${id}/audio/${encodeURIComponent(stem)}?${q}`, { signal });
    if (res.status === 204) return null;
    if (!res.ok) throw new ApiError(res.status, `audio ${stem}: ${res.status}`);
    return {
      sampleRate: Number(res.headers.get("X-Sample-Rate")),
      channels: Number(res.headers.get("X-Channels")),
      start: Number(res.headers.get("X-Start")),
      end: Number(res.headers.get("X-End")),
      pcm: new Int16Array(await res.arrayBuffer()),
    };
  },
};
