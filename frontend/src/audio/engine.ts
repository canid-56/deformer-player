/**
 * Multitrack player for stems that are still being separated.
 *
 * Each track holds the audio received so far as a list of AudioBuffer segments.
 * Playback schedules those segments back to back (sample-accurate) and keeps
 * scheduling new segments as they arrive. When the playhead reaches the end of
 * what is loaded, the engine "buffers" (pauses itself) and resumes once enough
 * new audio has arrived. Mute / solo / volume / crossfade are live gain changes.
 *
 * Memory: only audible tracks are downloaded. A muted stem (and the original
 * while the crossfader is fully on the remix side) is fetched when it becomes
 * audible. Stems the server reports as almost silent start muted.
 *
 * Routing:  stem tracks -> remixBus ─┐
 *           "mix" track -> origBus  ─┴-> master -> destination
 */
import { api } from "../api/client";

export const ORIGINAL = "mix";
const PEAK_HOP = 441;          // waveform resolution: one peak per 10 ms (enough for deep zoom)
const METER_FLOOR_DB = -50;    // level meter range: -50 dBFS .. 0 dBFS
const FETCH_MAX_SEC = 30;     // largest PCM request
const RESUME_MARGIN_SEC = 1.5; // audio to accumulate before resuming after a stall
const LEAD_SEC = 0.06;         // scheduling lead time

type Segment = { start: number; length: number; buffer: AudioBuffer };

export type TrackState = {
  id: string;
  mute: boolean;
  solo: boolean;
  volume: number;      // 0..1.5 (linear)
  loadedUntil: number; // samples
  loading: boolean;
  peaks: Float32Array; // max |x| per bin over the whole song
};

type Track = TrackState & {
  segments: Segment[];
  gain: GainNode | null;
  analyser: AnalyserNode | null; // post-fader level (mute/solo/volume/crossfade included)
  level: number;                 // smoothed 0..1 meter value
  sources: Set<AudioBufferSourceNode>;
  scheduledUntil: number;
  touched: boolean; // the user changed mute/solo, so automatic muting leaves it alone
};

export type EngineSnapshot = {
  playing: boolean;   // user intent: play
  buffering: boolean; // waiting for audio while playing
  available: number;  // seconds that can be played right now
  total: number;      // seconds (song length; 0 if unknown)
  crossfade: number;  // 0 = original, 1 = remix
  master: number;
  tracks: TrackState[];
  version: number;
};

export class MultitrackEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private remixBus: GainNode | null = null;
  private origBus: GainNode | null = null;
  private tracks = new Map<string, Track>();
  private listeners = new Set<() => void>();
  private snapshot: EngineSnapshot;
  private version = 0;

  private jobId: string;
  private sampleRate: number;
  private channels: number;
  private silentDb: number;
  private totalSamples = 0;
  private jobAvailable = 0; // samples final on the server (done_samples)
  private finished = false; // server finished every window

  private playing = false;
  private buffering = false;
  private pos0 = 0; // seconds: playhead when (re)started or paused
  private t0 = 0;   // ctx time matching pos0
  private timer: number | null = null;
  /** Mute states from before the first solo, restored when the last solo is released. */
  private preSoloMutes: Map<string, boolean> | null = null;

  crossfade = 1;
  masterVolume = 0.9;

  constructor(opts: { jobId: string; sampleRate: number; channels: number; stems: string[]; silentDb: number;
                      hasOriginal: boolean }) {
    this.jobId = opts.jobId;
    this.sampleRate = opts.sampleRate;
    this.channels = opts.channels;
    this.silentDb = opts.silentDb;
    for (const id of opts.hasOriginal ? [...opts.stems, ORIGINAL] : opts.stems) {
      this.tracks.set(id, {
        id, mute: false, solo: false, volume: 1, loadedUntil: 0, loading: false,
        peaks: new Float32Array(0), segments: [], gain: null, analyser: null, level: 0, sources: new Set(),
        scheduledUntil: 0, touched: false,
      });
    }
    this.snapshot = this.makeSnapshot();
  }

  // ------------------------------------------------------------------ subscription
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snapshot;
  private emit() {
    this.snapshot = this.makeSnapshot();
    this.listeners.forEach((fn) => fn());
  }
  private makeSnapshot(): EngineSnapshot {
    return {
      playing: this.playing, buffering: this.buffering,
      available: this.playableUntil() / this.sampleRate,
      total: this.totalSamples / this.sampleRate,
      crossfade: this.crossfade, master: this.masterVolume,
      tracks: [...this.tracks.values()].map(({ id, mute, solo, volume, loadedUntil, loading, peaks }) =>
        ({ id, mute, solo, volume, loadedUntil, loading, peaks })),
      version: ++this.version,
    };
  }
  private stems() {
    return [...this.tracks.values()].filter((t) => t.id !== ORIGINAL);
  }

  // ------------------------------------------------------------------ job progress
  /** Feed the server's progress (from the job's SSE stream). */
  update(totalSamples: number, doneSamples: number, finished: boolean, rmsDb: Record<string, number>) {
    this.totalSamples = totalSamples;
    this.jobAvailable = doneSamples;
    this.finished = finished;
    if (totalSamples > 0) {
      const bins = Math.ceil(totalSamples / PEAK_HOP);
      for (const t of this.tracks.values()) if (t.peaks.length !== bins && t.loadedUntil === 0) t.peaks = new Float32Array(bins);
    }
    // Stems the user has not touched follow the server's loudness: (almost) silent ones are
    // muted, and unmuted again if the part comes in later in the song.
    let changed = false;
    for (const t of this.stems()) {
      if (t.touched || rmsDb[t.id] === undefined) continue;
      const silent = rmsDb[t.id] < this.silentDb;
      if (t.mute !== silent) {
        t.mute = silent;
        changed = true;
      }
    }
    if (changed) this.afterMixChange(false);
    this.loadWanted();
    this.emit();
  }

  private trackAvailable(t: Track) {
    return t.id === ORIGINAL ? this.totalSamples : this.jobAvailable;
  }

  /** A track is downloaded only while it can be heard. */
  private wanted(t: Track) {
    return t.id === ORIGINAL ? this.crossfade < 1 : !t.mute;
  }

  private loadWanted() {
    for (const t of this.tracks.values()) if (this.wanted(t)) void this.load(t);
  }

  /** Samples playable now: what every audible track has loaded (and the server has finished). */
  private playableUntil() {
    let until = this.jobAvailable;
    for (const t of this.tracks.values()) {
      if (this.trackGain(t) < 1e-4) continue; // inaudible tracks never hold playback
      until = Math.min(until, t.loadedUntil);
    }
    return until;
  }

  // ------------------------------------------------------------------ loading
  private async load(t: Track) {
    if (t.loading) return;
    t.loading = true;
    this.emit();
    try {
      while (this.wanted(t) && t.loadedUntil < this.trackAvailable(t)) {
        const end = Math.min(this.trackAvailable(t), t.loadedUntil + FETCH_MAX_SEC * this.sampleRate);
        const r = await api.audio(this.jobId, t.id, t.loadedUntil, end);
        if (!r || r.end <= r.start) break;
        this.addSegment(t, r.start, r.pcm, r.channels);
        this.emit();
      }
    } catch (e) {
      console.error("load", t.id, e);
    } finally {
      t.loading = false;
      this.emit();
    }
  }

  private addSegment(t: Track, start: number, pcm: Int16Array, channels: number) {
    const length = Math.floor(pcm.length / channels);
    const buffer = new AudioBuffer({ numberOfChannels: this.channels, length, sampleRate: this.sampleRate });
    const bins = t.peaks.length;
    for (let c = 0; c < this.channels; c++) {
      const src = Math.min(c, channels - 1);
      const data = new Float32Array(length);
      for (let i = 0; i < length; i++) {
        const v = pcm[i * channels + src] / 32768;
        data[i] = v;
        const b = Math.min(bins - 1, Math.floor((start + i) / PEAK_HOP));
        const a = v < 0 ? -v : v;
        if (a > t.peaks[b]) t.peaks[b] = a;
      }
      buffer.copyToChannel(data, c);
    }
    t.peaks = t.peaks.slice(); // new identity so React redraws
    t.segments.push({ start, length, buffer });
    t.loadedUntil = start + length;
    if (this.playing && !this.buffering) this.schedule(t);
    if (this.buffering) this.maybeResume();
  }

  // ------------------------------------------------------------------ audio graph
  private ensureContext() {
    if (this.ctx) return this.ctx;
    const ctx = new AudioContext({ sampleRate: this.sampleRate, latencyHint: "playback" });
    this.master = new GainNode(ctx, { gain: this.masterVolume });
    this.remixBus = new GainNode(ctx);
    this.origBus = new GainNode(ctx);
    this.remixBus.connect(this.master);
    this.origBus.connect(this.master);
    this.master.connect(ctx.destination);
    for (const t of this.tracks.values()) {
      t.gain = new GainNode(ctx, { gain: this.trackGain(t) });
      t.gain.connect(t.id === ORIGINAL ? this.origBus : this.remixBus);
      t.analyser = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0 });
      t.gain.connect(t.analyser); // analysers are pulled without reaching the destination
    }
    this.ctx = ctx;
    this.applyGains(true);
    return ctx;
  }

  private trackGain(t: Track) {
    // Snap the equal-power curve's ends so cos(pi/2) is exactly 0.
    if (t.id === ORIGINAL) return this.crossfade >= 1 ? 0 : Math.cos((this.crossfade * Math.PI) / 2);
    // Solo is expressed through visible mutes (see `setSolo`), so only `mute` matters here.
    if (t.mute) return 0;
    return t.volume * Math.sin((this.crossfade * Math.PI) / 2);
  }

  private applyGains(immediate = false) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const set = (p: AudioParam, v: number) => (immediate ? p.setValueAtTime(v, now) : p.setTargetAtTime(v, now, 0.015));
    for (const t of this.tracks.values()) if (t.gain) set(t.gain.gain, this.trackGain(t));
    if (this.master) set(this.master.gain, this.masterVolume);
  }

  private meterBuf = new Float32Array(1024);

  /**
   * Current post-fader level per track, 0..1 (-50..0 dBFS), with a fast attack
   * and a slow release so the display does not flicker. Call once per frame.
   */
  levels(): Record<string, number> {
    const out: Record<string, number> = {};
    const live = this.playing && !this.buffering;
    for (const t of this.tracks.values()) {
      let target = 0;
      if (live && t.analyser) {
        t.analyser.getFloatTimeDomainData(this.meterBuf);
        let sum = 0;
        for (let i = 0; i < this.meterBuf.length; i++) sum += this.meterBuf[i] * this.meterBuf[i];
        const db = 10 * Math.log10(sum / this.meterBuf.length + 1e-12);
        target = Math.max(0, Math.min(1, (db - METER_FLOOR_DB) / -METER_FLOOR_DB));
      }
      t.level = target > t.level ? target : t.level * 0.88 + target * 0.12;
      out[t.id] = t.level;
    }
    return out;
  }

  /** Linear gains for a server-side export (crossfade, mute, solo and volume folded in). */
  exportGains() {
    const g: Record<string, number> = {};
    for (const t of this.tracks.values()) g[t.id] = this.trackGain(t) * this.masterVolume;
    return g;
  }

  // ------------------------------------------------------------------ transport
  position() {
    if (!this.playing || this.buffering || !this.ctx) return this.pos0;
    return Math.max(0, this.pos0 + (this.ctx.currentTime - this.t0));
  }

  async play() {
    const ctx = this.ensureContext();
    if (ctx.state === "suspended") await ctx.resume();
    const avail = this.playableUntil() / this.sampleRate;
    if (this.finished && this.pos0 >= avail - 0.05) this.pos0 = 0;
    this.playing = true;
    this.startFrom(this.pos0);
    this.timer ??= window.setInterval(() => this.tick(), 50);
    this.emit();
  }

  pause() {
    this.pos0 = this.position();
    this.playing = false;
    this.buffering = false;
    this.stopSources();
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.emit();
  }

  toggle() {
    return this.playing ? this.pause() : this.play();
  }

  /** Move the playhead by `deltaSec` (keeps playing if playing). */
  skip(deltaSec: number) {
    this.seek(this.position() + deltaSec);
  }

  /** Jump to `sec` and play from there (cue points). */
  async playFrom(sec: number) {
    this.seek(sec);
    if (!this.playing) await this.play();
  }

  seek(sec: number) {
    const max = this.playableUntil() / this.sampleRate;
    sec = Math.max(0, Math.min(sec, max));
    if (this.playing) this.startFrom(sec);
    else this.pos0 = sec;
    this.emit();
  }

  private startFrom(sec: number) {
    this.stopSources();
    const ctx = this.ensureContext();
    const avail = this.playableUntil() / this.sampleRate;
    this.pos0 = sec;
    if (sec >= avail - 0.02) {
      this.buffering = !this.finished || this.anyAudibleLoading();
      if (!this.buffering) this.playing = false;
      return;
    }
    this.buffering = false;
    this.t0 = ctx.currentTime + LEAD_SEC;
    const startSample = Math.floor(sec * this.sampleRate);
    for (const t of this.tracks.values()) {
      t.scheduledUntil = startSample;
      this.schedule(t);
    }
  }

  private anyAudibleLoading() {
    return [...this.tracks.values()].some((t) => this.trackGain(t) >= 1e-4 && t.loadedUntil < this.trackAvailable(t));
  }

  private schedule(t: Track) {
    if (!this.ctx || !t.gain) return;
    for (const seg of t.segments) {
      const segEnd = seg.start + seg.length;
      if (segEnd <= t.scheduledUntil) continue;
      const offset = Math.max(0, t.scheduledUntil - seg.start);
      const timelineSec = (seg.start + offset) / this.sampleRate;
      let when = this.t0 + (timelineSec - this.pos0);
      let offSec = offset / this.sampleRate;
      const late = this.ctx.currentTime - when;
      if (late > 0) { when += late; offSec += late; }
      if (offSec >= seg.length / this.sampleRate) { t.scheduledUntil = segEnd; continue; }
      const src = new AudioBufferSourceNode(this.ctx, { buffer: seg.buffer });
      src.connect(t.gain);
      src.start(when, offSec);
      src.onended = () => t.sources.delete(src);
      t.sources.add(src);
      t.scheduledUntil = segEnd;
    }
  }

  private stopSources() {
    for (const t of this.tracks.values()) {
      for (const s of t.sources) {
        try { s.stop(); } catch { /* not started */ }
        s.disconnect();
      }
      t.sources.clear();
    }
  }

  private tick() {
    if (!this.playing || this.buffering) return;
    const pos = this.position();
    const avail = this.playableUntil() / this.sampleRate;
    if (pos >= avail - 0.01) {
      this.stopSources();
      this.pos0 = Math.min(pos, avail);
      if (this.finished && !this.anyAudibleLoading()) {
        this.playing = false; // reached the end of what exists (the song, or a stopped job's finished part)
        if (this.timer !== null) window.clearInterval(this.timer);
        this.timer = null;
      } else {
        this.buffering = true;
      }
      this.emit();
    }
  }

  private maybeResume() {
    const avail = this.playableUntil() / this.sampleRate;
    const complete = this.finished && !this.anyAudibleLoading();
    if (avail - this.pos0 >= RESUME_MARGIN_SEC || (complete && avail > this.pos0)) {
      this.startFrom(this.pos0);
    }
  }

  // ------------------------------------------------------------------ mixer
  setTrack(id: string, patch: Partial<Pick<TrackState, "mute" | "volume">>) {
    const t = this.tracks.get(id);
    if (!t) return;
    if (patch.mute !== undefined) {
      t.touched = true;
      if (patch.mute && t.solo) t.solo = false;
    }
    Object.assign(t, patch);
    this.afterMixChange();
  }

  /**
   * Solo as visible mutes: soloing a track mutes every non-solo track; several
   * tracks can be soloed together; releasing the last solo restores the mutes
   * that were set before soloing started.
   */
  setSolo(id: string, on: boolean) {
    const stems = this.stems();
    const t = this.tracks.get(id);
    if (!t) return;
    if (on && !this.preSoloMutes) this.preSoloMutes = new Map(stems.map((x) => [x.id, x.mute]));
    t.solo = on;
    const soloed = stems.filter((x) => x.solo);
    if (soloed.length) {
      for (const x of stems) x.mute = !x.solo;
    } else if (this.preSoloMutes) {
      for (const x of stems) x.mute = this.preSoloMutes.get(x.id) ?? false;
      this.preSoloMutes = null;
    }
    for (const x of stems) x.touched = true;
    this.afterMixChange();
  }

  /** Mute or unmute every stem (ends any solo). */
  setAllMuted(mute: boolean) {
    this.preSoloMutes = null;
    for (const t of this.stems()) {
      t.solo = false;
      t.mute = mute;
      t.touched = true;
    }
    this.afterMixChange();
  }

  setCrossfade(x: number) {
    this.crossfade = Math.max(0, Math.min(1, x));
    this.afterMixChange();
  }

  setMaster(v: number) {
    this.masterVolume = v;
    this.applyGains();
    this.emit();
  }

  private afterMixChange(notify = true) {
    this.applyGains();
    this.loadWanted();
    // A newly audible track that is not loaded yet limits what can be played.
    if (this.playing && !this.buffering && this.position() >= this.playableUntil() / this.sampleRate - 0.01) {
      this.tick();
    } else if (this.buffering) {
      this.maybeResume();
    } else if (this.playing) {
      for (const t of this.tracks.values()) this.schedule(t);
    }
    if (notify) this.emit();
  }

  dispose() {
    this.pause();
    void this.ctx?.close();
    this.ctx = null;
    this.listeners.clear();
  }
}
