/**
 * In-process mock of the backend API (API.md) for `npm run dev:mock`.
 * Stems are synthesised (a little melody, drums, bass, chords, near-silent rest)
 * and "separated" progressively so the progressive-playback UI can be tested
 * without Python or a GPU.
 *
 * MOCK_SPEED (env): processing time / song length. Default 1.3 (slower than
 * real time, so playback catches up and the "waiting" state shows).
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

const SR = 44100;
const CH = 2;
const WINDOW = 4 * SR;
const HOP = 3 * SR;
const SPEED = Number(process.env.MOCK_SPEED ?? 1.3);

const STEMS = [
  ["drums", "ドラム"], ["bass", "ベース"], ["vocals", "ボーカル"], ["piano", "ピアノ"],
  ["ac_guitar", "アコースティックギター"], ["e_guitar", "エレキギター"], ["wind", "管楽器"],
  ["pitched_perc", "音程打楽器"], ["keys", "キーボード/シンセ"], ["sitar", "シタール"],
  ["sfx", "効果音"], ["strings", "弦楽器"],
].map(([id, label]) => ({ id, label }));

const MODELS = [
  { id: "deformer_s", label: "DeFormer-S", params: "46.0M", speed: 2.2, quality: 7.36, recommended: true, available: true },
  { id: "deformer_m", label: "DeFormer-M", params: "152.5M", speed: 6.5, quality: 7.88, recommended: false, available: true },
  { id: "deformer_paper_adv", label: "DeFormer 論文版 + 敵対的FT", params: "155.8M", speed: 2.3, quality: 6.96, recommended: false, available: true },
  { id: "deformer_paper", label: "DeFormer 論文版", params: "155.8M", speed: 2.3, quality: 6.56, recommended: false, available: true },
];

const settings = { input_dir: "C:\\Music\\samples", output_dir: "C:\\Music\\DeFormerPlayer" };

const SONGS: Record<string, { duration: number; format: string }> = {
  "0049057965.flac": { duration: 233, format: "FLAC 48k/24" },
  "another_song.mp3": { duration: 75, format: "MP3 320k" },
  "excerpt_30s.flac": { duration: 30, format: "FLAC 48k/24" },
  "live_take_03.wav": { duration: 48, format: "WAV 96k/24" },
};
const SUBDIR_SONGS: Record<string, { duration: number; format: string }> = {
  "demo_a.m4a": { duration: 40, format: "AAC 256k" },
};

type Job = {
  id: string; filename: string; source_path: string | null; output_dir: string; model: string; stems: string[];
  overlap: number; status: "queued" | "running" | "done" | "error" | "cancelled";
  phase: "waiting" | "loading_model" | "decoding" | "separating" | "writing" | "finished";
  queue_position: number | null; sample_rate: number; channels: number; total_samples: number; done_samples: number;
  elapsed_sec: number; error: string | null; created_at: number; stem_rms_db: Record<string, number>;
  stem_labels: Record<string, string>; has_original: boolean;
};

const jobs = new Map<string, Job>();
const durations = new Map<string, number>(); // job id -> seconds
const listeners = new Map<string, Set<ServerResponse>>();
let nextId = 1;

const RMS: Record<string, number> = { vocals: -17, drums: -15, bass: -19, keys: -23, e_guitar: -31, sfx: -40 };
const STRINGS_IN = 20;
/** Loudest window RMS (dBFS) of `stem` within the first `doneSec` seconds. */
const rmsUpTo = (stem: string, doneSec: number) =>
  stem === "strings" ? (doneSec > STRINGS_IN + 1 ? -26 : -62) : (RMS[stem] ?? -62);

// ---------------------------------------------------------------- synthesis
const SCALE = [0, 2, 4, 7, 9, 12, 9, 7];
const hz = (semi: number, base = 220) => base * Math.pow(2, semi / 12);
function noise(i: number) {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}
function stemSample(stem: string, i: number, ch: number): number {
  const t = i / SR;
  const beat = t % 0.5;
  switch (stem) {
    case "vocals": {
      const n = SCALE[Math.floor(t / 0.5) % SCALE.length];
      const f = hz(n, 330) * (1 + 0.006 * Math.sin(2 * Math.PI * 5.5 * t));
      const env = Math.min(1, beat * 20) * Math.exp(-beat * 1.5);
      return 0.22 * env * (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t)) * (ch ? 0.9 : 1);
    }
    case "drums": {
      const kick = 0.6 * Math.exp(-beat * 18) * Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-beat * 30)) * beat);
      const hb = t % 0.25;
      const hat = 0.08 * Math.exp(-hb * 60) * noise(i + ch * 7);
      return kick + hat * (ch ? 1.2 : 0.8);
    }
    case "bass": {
      const n = [0, 0, 5, 7][Math.floor(t / 2) % 4];
      const f = hz(n, 55);
      const s = Math.sin(2 * Math.PI * f * t);
      return 0.3 * Math.tanh(3 * s);
    }
    case "keys": {
      const root = [0, 5, 7, 3][Math.floor(t / 2) % 4];
      let v = 0;
      for (const k of [0, 4, 7]) v += Math.sin(2 * Math.PI * hz(root + k, 262) * t);
      return 0.06 * v * (ch ? 1.1 : 0.9);
    }
    case "e_guitar":
      return 0.05 * Math.tanh(4 * Math.sin(2 * Math.PI * hz(7, 196) * t)) * (Math.floor(t / 4) % 2);
    case "sfx":
      return 0.02 * noise(i * 3 + ch) * Math.max(0, Math.sin(2 * Math.PI * 0.1 * t));
    case "strings": {
      // Enters at 20 s, so the UI's auto-mute should release it then.
      if (t < STRINGS_IN) return 0.0015 * noise(i + 99 + ch);
      const root = [0, 5, 7, 3][Math.floor(t / 2) % 4];
      const swell = Math.min(1, (t - STRINGS_IN) / 2);
      return 0.07 * swell * (Math.sin(2 * Math.PI * hz(root, 131) * t) + 0.5 * Math.sin(2 * Math.PI * hz(root + 7, 131) * t + ch));
    }
    default:
      return 0.0015 * noise(i + stem.length * 1000 + ch);
  }
}

function pcm(job: Job, stem: string, start: number, end: number) {
  const n = Math.max(0, end - start);
  const out = new Int16Array(n * CH);
  const parts = stem === "mix" ? job.stems : [stem];
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < CH; c++) {
      let v = 0;
      for (const s of parts) v += stemSample(s, start + i, c);
      out[i * CH + c] = Math.max(-32768, Math.min(32767, Math.round(v * 32767 * 0.9)));
    }
  }
  return out;
}

function wav(data: Int16Array) {
  const buf = Buffer.alloc(44 + data.byteLength);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + data.byteLength, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(CH, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * CH * 2, 28); buf.writeUInt16LE(CH * 2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(data.byteLength, 40);
  Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(buf, 44);
  return buf;
}

// ---------------------------------------------------------------- jobs
function notify(job: Job) {
  for (const res of listeners.get(job.id) ?? []) {
    res.write(`event: job\ndata: ${JSON.stringify(job)}\n\n`);
    if (job.status !== "queued" && job.status !== "running") res.end();
  }
  if (job.status !== "queued" && job.status !== "running") listeners.delete(job.id);
}

function makeJob(filename: string, source: string | null, duration: number, p: { model: string; stems: string[]; overlap: number }): Job {
  const id = `job${nextId++}`;
  const job: Job = {
    id, filename, source_path: source, output_dir: `${settings.output_dir}\\${filename.replace(/\.[^.]+$/, "")}`,
    model: p.model, stems: p.stems, overlap: p.overlap, status: "queued", phase: "waiting", queue_position: 0,
    stem_labels: Object.fromEntries(STEMS.filter((s) => p.stems.includes(s.id)).map((s) => [s.id, s.label])),
    has_original: true,
    sample_rate: SR, channels: CH, total_samples: 0, done_samples: 0, elapsed_sec: 0, error: null,
    created_at: Date.now() / 1000, stem_rms_db: {},
  };
  jobs.set(id, job);
  durations.set(id, duration);
  return job;
}

let phaseStarted = 0;
// Started from `configureServer` only: vite.config imports this file for every command,
// and a module-level timer would keep `vite build` from ever exiting.
const startSimulation = () => setInterval(() => {
  const queue = [...jobs.values()].filter((j) => j.status === "queued").sort((a, b) => a.created_at - b.created_at);
  let running = [...jobs.values()].find((j) => j.status === "running");
  queue.forEach((j, i) => {
    const pos = running ? i : i - 1;
    if (j.queue_position !== Math.max(0, pos)) { j.queue_position = Math.max(0, pos); notify(j); }
  });
  if (!running && queue.length) {
    running = queue[0];
    running.status = "running"; running.phase = "loading_model"; running.queue_position = null;
    phaseStarted = Date.now();
    notify(running);
    return;
  }
  if (!running) return;
  const j = running;
  const now = Date.now();
  if (j.phase === "loading_model" && now - phaseStarted > 1200) {
    j.phase = "decoding"; phaseStarted = now; notify(j);
  } else if (j.phase === "decoding" && now - phaseStarted > 500) {
    j.total_samples = Math.round(durations.get(j.id)! * SR);
    j.phase = "separating"; phaseStarted = now; notify(j);
  } else if (j.phase === "separating") {
    const windowSec = (HOP / SR) * SPEED * (0.45 + 0.55 * j.stems.length / 12);
    const elapsed = (now - phaseStarted) / 1000;
    const windows = Math.floor(elapsed / windowSec);
    const done = Math.min(j.total_samples, windows * HOP + (windows ? WINDOW - HOP : 0));
    if (done > j.done_samples) {
      j.done_samples = done;
      j.elapsed_sec = elapsed;
      j.stem_rms_db = Object.fromEntries(j.stems.map((s) => [s, rmsUpTo(s, done / SR)]));
      if (done >= j.total_samples) { j.phase = "writing"; phaseStarted = now; }
      notify(j);
    }
  } else if (j.phase === "writing" && now - phaseStarted > 600) {
    j.status = "done"; j.phase = "finished"; notify(j);
    results.unshift({
      path: j.output_dir, name: j.output_dir.split("\\").pop()!, source: j.filename, model: j.model,
      stems: j.stems, duration: j.total_samples / SR, created_at: Date.now() / 1000,
    });
  }
}, 100);

type Result = { path: string; name: string; source: string; model: string; stems: string[]; duration: number; created_at: number };
const results: Result[] = [{
  path: `${settings.output_dir}\\excerpt_30s`, name: "excerpt_30s", source: "excerpt_30s.flac", model: "deformer_s",
  stems: STEMS.map((s) => s.id), duration: 30, created_at: Date.now() / 1000 - 3600,
}];

// ---------------------------------------------------------------- http
function send(res: ServerResponse, status: number, body?: unknown) {
  res.statusCode = status;
  if (body === undefined) return res.end();
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}
async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

function listDir(path: string) {
  const isSub = path.endsWith("\\old_demos");
  const songs = isSub ? SUBDIR_SONGS : SONGS;
  const entries = [
    ...(isSub ? [] : [{ name: "old_demos", path: `${path}\\old_demos`, type: "dir", size: null, duration: null, format: null, job: null, result_dir: null, openable: false }]),
    ...Object.entries(songs).map(([name, s]) => {
      const full = `${path}\\${name}`;
      const job = [...jobs.values()].reverse().find((j) => j.source_path === full && (j.status === "queued" || j.status === "running"));
      const res = results.find((r) => r.source === name);
      return {
        name, path: full, type: "audio", size: s.duration * 200000, duration: s.duration, format: s.format,
        job: job ? { id: job.id, status: job.status, progress: job.total_samples ? job.done_samples / job.total_samples : 0, queue_position: job.queue_position } : null,
        result_dir: res?.path ?? null,
        openable: false,
      };
    }),
  ];
  return { path, parent: isSub ? settings.input_dir : null, entries };
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url!, "http://x");
  const p = url.pathname.replace(/^\/api/, "");
  const m = req.method!;
  let mm: RegExpMatchArray | null;

  if (m === "GET" && p === "/system") return send(res, 200, { device: process.env.MOCK_DEVICE ?? "モック（GPUなし）", vram_gb: process.env.MOCK_DEVICE ? 8 : null });
  if (m === "GET" && p === "/stems") return send(res, 200, STEMS);
  if (m === "GET" && p === "/models") return send(res, 200, MODELS);
  if (m === "GET" && p === "/settings") return send(res, 200, settings);
  if (m === "PUT" && p === "/settings") {
    Object.assign(settings, JSON.parse((await readBody(req)).toString() || "{}"));
    return send(res, 200, settings);
  }
  if (m === "POST" && p === "/fs/pick-dir") return send(res, 200, { path: "C:\\Music\\picked_folder" });
  if (m === "POST" && p === "/fs/reveal") {
    console.log("[mock] reveal in Explorer:", JSON.parse((await readBody(req)).toString()).path);
    return send(res, 204);
  }
  if (m === "GET" && p === "/fs/list") return send(res, 200, listDir(url.searchParams.get("path") || settings.input_dir));
  if (m === "GET" && p === "/results") return send(res, 200, results);
  if (m === "POST" && p === "/results/open") {
    const { path } = JSON.parse((await readBody(req)).toString());
    const r = results.find((x) => x.path === path);
    if (!r) return send(res, 404, { detail: "not found" });
    const existing = [...jobs.values()].find((j) => j.output_dir === path && j.status === "done");
    if (existing) return send(res, 200, existing);
    const j = makeJob(r.source, null, r.duration, { model: r.model, stems: r.stems, overlap: 0.25 });
    Object.assign(j, { status: "done", phase: "finished", queue_position: null, output_dir: path,
      total_samples: r.duration * SR, done_samples: r.duration * SR, elapsed_sec: r.duration * 2.2,
      stem_rms_db: Object.fromEntries(r.stems.map((s) => [s, rmsUpTo(s, r.duration)])) });
    return send(res, 200, j);
  }

  if (m === "GET" && p === "/jobs") return send(res, 200, [...jobs.values()].reverse());
  if (m === "POST" && p === "/jobs") {
    const body = await readBody(req);
    if ((req.headers["content-type"] ?? "").startsWith("application/json")) {
      const b = JSON.parse(body.toString());
      const name = b.path.split("\\").pop();
      const info = SONGS[name] ?? SUBDIR_SONGS[name] ?? { duration: 60 };
      return send(res, 200, makeJob(name, b.path, info.duration, b));
    }
    const text = body.toString("latin1");
    const field = (k: string) => text.match(new RegExp(`name="${k}"\\r\\n\\r\\n([^\\r]*)`))?.[1] ?? "";
    const filename = Buffer.from(text.match(/filename="([^"]*)"/)?.[1] ?? "upload.wav", "latin1").toString("utf8");
    return send(res, 200, makeJob(filename, null, 45, { model: field("model"), stems: JSON.parse(field("stems") || "[]"), overlap: Number(field("overlap")) }));
  }
  if ((mm = p.match(/^\/jobs\/([^/]+)$/))) {
    const j = jobs.get(mm[1]);
    if (!j) return send(res, 404, { detail: "no such job" });
    if (m === "GET") return send(res, 200, j);
    if (m === "DELETE") {
      if (j.status === "queued" || j.status === "running") { j.status = "cancelled"; j.phase = "finished"; notify(j); }
      return send(res, 204);
    }
  }
  if ((mm = p.match(/^\/jobs\/([^/]+)\/events$/))) {
    const j = jobs.get(mm[1]);
    if (!j) return send(res, 404, { detail: "no such job" });
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(`event: job\ndata: ${JSON.stringify(j)}\n\n`);
    if (j.status !== "queued" && j.status !== "running") return res.end();
    if (!listeners.has(j.id)) listeners.set(j.id, new Set());
    listeners.get(j.id)!.add(res);
    req.on("close", () => listeners.get(j.id)?.delete(res));
    return;
  }
  if ((mm = p.match(/^\/jobs\/([^/]+)\/audio\/([^/]+)$/))) {
    const j = jobs.get(mm[1]);
    if (!j) return send(res, 404, { detail: "no such job" });
    const stem = mm[2];
    const avail = stem === "mix" ? j.total_samples : j.done_samples;
    const start = Number(url.searchParams.get("start") ?? 0);
    const end = Math.min(avail, Number(url.searchParams.get("end") ?? avail));
    if (start >= end) return send(res, 204);
    await new Promise((r) => setTimeout(r, 60)); // a bit of latency
    const data = pcm(j, stem, start, end);
    res.writeHead(200, { "Content-Type": "application/octet-stream", "X-Sample-Rate": SR, "X-Channels": CH, "X-Start": start, "X-End": end });
    return res.end(Buffer.from(data.buffer));
  }
  if ((mm = p.match(/^\/jobs\/([^/]+)\/stems\/([^/]+)\.wav$/))) {
    const j = jobs.get(mm[1]);
    if (!j || j.status !== "done") return send(res, 409, { detail: "not finished" });
    res.writeHead(200, { "Content-Type": "audio/wav", "Content-Disposition": `attachment; filename="${mm[2]}.wav"` });
    return res.end(wav(pcm(j, mm[2], 0, j.total_samples)));
  }
  if ((mm = p.match(/^\/jobs\/([^/]+)\/zip$/))) return send(res, 501, { detail: "モックでは zip は作りません" });
  if ((mm = p.match(/^\/jobs\/([^/]+)\/export$/)) && m === "POST") {
    const j = jobs.get(mm[1]);
    const b = JSON.parse((await readBody(req)).toString());
    console.log("[mock] export", b);
    return send(res, 200, { path: `${j?.output_dir}\\${b.name}.wav` });
  }
  return send(res, 404, { detail: `mock: no route ${m} ${p}` });
}

export function mockApi(): Plugin {
  return {
    name: "deformer-mock-api",
    configureServer(server) {
      const timer = startSimulation();
      server.httpServer?.on("close", () => clearInterval(timer));
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith("/api/")) return next();
        handle(req, res).catch((e) => {
          console.error(e);
          send(res, 500, { detail: String(e) });
        });
      });
    },
  };
}
