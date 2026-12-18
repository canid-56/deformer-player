# DeFormer Player API

Contract between `frontend/` (React) and `backend/` (FastAPI). All paths are under `/api`.
The frontend dev server mocks this API (`npm run dev:mock`), so both sides must follow this file.
The backend runs on the user's own PC, so file-system paths are local paths of that PC.

## Types

```ts
type Stem = { id: string; label: string };            // id: "drums" | "bass" | ... (model order)

type Model = {
  id: string;            // "deformer_s" (checkpoint file stem)
  label: string;         // "DeFormer-S"
  params: string;        // "46.0M"
  speed: number;         // processing time / song length on this machine (e.g. 2.2)
  quality: number;       // paper cSDR "All" (dB), higher is better
  recommended: boolean;
  available: boolean;    // checkpoint present locally (or downloadable)
};

type Settings = { input_dir: string; output_dir: string };

type FsEntry = {
  name: string;
  path: string;                    // absolute
  type: "dir" | "audio";           // only directories and audio files are listed
  size: number | null;             // bytes (audio)
  duration: number | null;         // seconds (audio; null if unknown)
  format: string | null;           // e.g. "FLAC 48k/24", "MP3 320k"
  job: { id: string; status: JobStatus; progress: number; queue_position: number | null } | null;
  result_dir: string | null;       // existing result folder in output_dir for this file, if any
  result_partial: boolean;         // that result was stopped part-way (resumable)
  openable: boolean;               // dir only: looks like a folder of separated stems (>= 2 audio files with
                                   // stem-like names, from DeFormer or other tools) -> can be opened in the player
};

type FsListing = { path: string; parent: string | null; entries: FsEntry[] };   // dirs first, then by name

type Result = {                    // a finished separation folder inside output_dir
  path: string;                    // absolute folder path
  name: string;                    // folder name
  source: string;                  // original file name
  model: string;
  stems: string[];
  duration: number;                // seconds
  created_at: number;              // unix seconds
  partial: boolean;                // stopped part-way (opening it gives a "stopped" job)
  progress: number;                // 0..1 finished fraction
};

// "stopped": cancelled with keep=true. The finished part [0, done_samples) is on disk, playable and
// exportable, and the job can be resumed (continues from done_samples, identical to an uninterrupted run).
type JobStatus = "queued" | "running" | "done" | "stopped" | "error" | "cancelled";
type JobPhase = "waiting" | "loading_model" | "decoding" | "separating" | "writing" | "finished";

type Job = {
  id: string;
  filename: string;
  source_path: string | null;      // absolute path of the input (null for uploads)
  output_dir: string;              // result folder for this job
  model: string;                   // Model.id
  stems: string[];                 // requested stems, model order (opened folders: any names, URL-encode them)
  stem_labels: Record<string, string>;  // display names (Japanese for known stems, file name otherwise)
  has_original: boolean;           // the "mix" track exists (always for DeFormer jobs)
  overlap: number;
  status: JobStatus;
  phase: JobPhase;
  queue_position: number | null;   // 0-based position while queued
  sample_rate: number;             // 44100 (output rate of every stem)
  channels: number;                // 2
  total_samples: number;           // 0 until the input is decoded
  done_samples: number;            // samples [0, done_samples) of every requested stem are final
  elapsed_sec: number;             // separation time so far
  error: string | null;
  created_at: number;              // unix seconds
  stem_rms_db: Record<string, number>;  // per stem: loudest per-window RMS so far (dBFS). The UI auto-mutes
                                        // stems below -45 dB until they get louder (a part entering later)
};
```

## Endpoints

### System / settings / files

| Method | Path | Description |
|---|---|---|
| GET | `/api/system` | `{ device: string, vram_gb: number \| null }` |
| GET | `/api/stems` | `Stem[]` |
| GET | `/api/models` | `Model[]` |
| GET | `/api/settings` | `Settings` |
| PUT | `/api/settings` | body `Partial<Settings>` → `Settings` (`400` if a path is not a directory) |
| POST | `/api/fs/pick-dir` | body `{ initial?: string, title?: string }`. Opens the OS folder dialog on the PC running the backend. → `{ path: string \| null }` (null = cancelled) |
| POST | `/api/fs/reveal` | body `{ path }`. Opens Windows Explorer on the PC running the backend: a folder is opened, a file is shown selected. `204` |
| GET | `/api/fs/list?path=P` | `FsListing` (`path` defaults to `input_dir`) |
| GET | `/api/results` | `Result[]` in `output_dir`, newest first |
| POST | `/api/results/open` | body `{ path }` → `Job` (status `done`) so a past result, or any folder of separated stems, can be played with the job endpoints. Audio files named `mix` / `original` / `mixture` / `input` become the original track; every other audio file is a stem. Files are converted to 44.1 kHz stereo as needed. |

### Jobs

| Method | Path | Description |
|---|---|---|
| POST | `/api/jobs` | JSON `{ path, model, stems, overlap }` for a local file, or multipart `file`, `model`, `stems` (JSON array string), `overlap` for drag & drop. Returns `Job`. Jobs run one at a time (FIFO). |
| GET | `/api/jobs` | `Job[]` (queued/running/recent), newest first |
| GET | `/api/jobs/{id}` | `Job` |
| DELETE | `/api/jobs/{id}?keep=true\|false` | Stop a queued/running job. `keep=true`: write the finished part and become `stopped` (a queued resume just goes back to `stopped`). `keep=false` (default): `cancelled`, and the stem / mix / meta files of this job are deleted (exports are kept). Also deletes a `stopped` result when `keep=false`. `204` |
| POST | `/api/jobs/{id}/resume` | `stopped` → `queued`; continues from `done_samples` with the same model / stems / overlap. `400` if the source file is gone. Returns `Job` (the client must reopen the SSE stream). |
| GET | `/api/jobs/{id}/events` | Server-Sent Events. Event name `job`, data = `Job` JSON. Sent immediately, then on every change (at least once per finished window). Stream ends after a terminal status. |
| GET | `/api/jobs/{id}/audio/{stem}?start=S&end=E` | Raw PCM, **int16 little-endian, interleaved**, `channels` channels, samples `[S, min(E, available))`. `stem` may be `"mix"` (the decoded input). Headers: `X-Sample-Rate`, `X-Channels`, `X-Start`, `X-End`. `204` when nothing is available from `S`. |
| GET | `/api/jobs/{id}/stems/{stem}.wav` | Finished stem as 16-bit WAV (`done` / `stopped`; a stopped stem holds the finished part only) |
| GET | `/api/jobs/{id}/zip` | All finished stems as a zip (`done` / `stopped`) |
| POST | `/api/jobs/{id}/export` | body `{ name, gains: Record<stem \| "mix", number> }` (linear gains, already including mute/solo/crossfade). Mixes the finished stems on the server and writes `<output_dir>/<name>.wav`. → `{ path }` (`done` only) |

Notes
- "available" for a stem is `done_samples`; for `mix` it is `total_samples`.
- Stems progress together: one window finishes every requested stem at once.
- Result folder layout: `<output_dir>/<song name>[ (n)]/{meta.json, <stem>.wav, mix.wav, exports/<name>.wav}`.
  Exports go to a subfolder so reopening the folder does not mistake them for stems.
