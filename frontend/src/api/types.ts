// Mirrors API.md at the repository root. Keep the two in sync.

export type Stem = { id: string; label: string };

export type Model = {
  id: string;
  label: string;
  params: string;
  speed: number;
  quality: number;
  recommended: boolean;
  available: boolean;
};

export type Settings = { input_dir: string; output_dir: string };

export type JobStatus = "queued" | "running" | "done" | "stopped" | "error" | "cancelled";
export type JobPhase = "waiting" | "loading_model" | "decoding" | "separating" | "writing" | "finished";

export type FsEntry = {
  name: string;
  path: string;
  type: "dir" | "audio";
  size: number | null;
  duration: number | null;
  format: string | null;
  job: { id: string; status: JobStatus; progress: number; queue_position: number | null } | null;
  result_dir: string | null;
  result_partial: boolean;
  openable: boolean;
};

export type FsListing = { path: string; parent: string | null; entries: FsEntry[] };

export type Result = {
  path: string;
  name: string;
  source: string;
  model: string;
  stems: string[];
  duration: number;
  created_at: number;
  partial: boolean;
  progress: number;
};

export type Job = {
  id: string;
  filename: string;
  source_path: string | null;
  output_dir: string;
  model: string;
  stems: string[];
  stem_labels: Record<string, string>;
  has_original: boolean;
  overlap: number;
  status: JobStatus;
  phase: JobPhase;
  queue_position: number | null;
  sample_rate: number;
  channels: number;
  total_samples: number;
  done_samples: number;
  elapsed_sec: number;
  error: string | null;
  created_at: number;
  stem_rms_db: Record<string, number>;
};

export type SystemInfo = { device: string; vram_gb: number | null };

export const isActive = (j: Job) => j.status === "queued" || j.status === "running";
/** Stem files exist on disk (fully, or the finished part of a stopped job). */
export const hasFiles = (j: Job) => j.status === "done" || j.status === "stopped";
