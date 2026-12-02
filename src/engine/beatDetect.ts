/**
 * Beat / tempo / onset analysis. Pure functions, no DOM — runs in a worker and in Node tests.
 *
 * Pipeline:
 *  1. STFT (Hann, 1024 / hop 256) -> log-compressed magnitude spectrum
 *  2. Spectral flux onset envelope (full band + low band for kick drums)
 *  3. Tempo estimate via weighted autocorrelation of the onset envelope
 *  4. Beat tracking via dynamic programming (Ellis 2007)
 *  5. Downbeat phase estimate (bar = 4 beats) from low-band energy
 *  6. Onset peak picking + a coarse energy envelope for auto-edit pacing
 */

import type { BeatAnalysis } from '../types';

export interface BeatOptions {
  minBpm?: number;
  maxBpm?: number;
  /** Prior centre for tempo weighting. */
  targetBpm?: number;
  /** Higher = beats stick more rigidly to a constant tempo. */
  tightness?: number;
}

const FRAME = 1024;
const HOP = 256;

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

export interface OnsetEnvelope {
  full: Float64Array;
  low: Float64Array;
  rms: Float64Array;
  frameRate: number;
}

export function onsetEnvelope(samples: Float32Array, sampleRate: number): OnsetEnvelope {
  const nFrames = Math.max(1, Math.floor(samples.length / HOP) + 1);
  const bins = FRAME / 2;
  const lowBin = Math.max(2, Math.round((150 * FRAME) / sampleRate));
  const window = new Float64Array(FRAME);
  for (let i = 0; i < FRAME; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME);

  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  let prev = new Float64Array(bins);
  let cur = new Float64Array(bins);
  const full = new Float64Array(nFrames);
  const low = new Float64Array(nFrames);
  const rms = new Float64Array(nFrames);

  for (let f = 0; f < nFrames; f++) {
    const centre = f * HOP;
    let energy = 0;
    for (let i = 0; i < FRAME; i++) {
      const idx = centre - FRAME / 2 + i;
      const s = idx >= 0 && idx < samples.length ? samples[idx] : 0;
      energy += s * s;
      re[i] = s * window[i];
      im[i] = 0;
    }
    rms[f] = Math.sqrt(energy / FRAME);
    fft(re, im);
    let fluxFull = 0;
    let fluxLow = 0;
    for (let k = 0; k < bins; k++) {
      const mag = Math.log1p(100 * Math.hypot(re[k], im[k]));
      cur[k] = mag;
      const d = mag - prev[k];
      if (d > 0) {
        fluxFull += d;
        if (k <= lowBin) fluxLow += d;
      }
    }
    full[f] = f === 0 ? 0 : fluxFull;
    low[f] = f === 0 ? 0 : fluxLow;
    const t = prev; prev = cur; cur = t;
  }

  const frameRate = sampleRate / HOP;
  return { full: normaliseEnvelope(full, frameRate), low: normaliseEnvelope(low, frameRate), rms, frameRate };
}

/** Subtract a local mean, half-wave rectify, scale to unit std. */
function normaliseEnvelope(env: Float64Array, frameRate: number): Float64Array {
  const n = env.length;
  const w = Math.max(1, Math.round(frameRate * 0.25));
  const out = new Float64Array(n);
  let sum = 0;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + env[i];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w);
    const b = Math.min(n, i + w + 1);
    const mean = (prefix[b] - prefix[a]) / (b - a);
    const v = Math.max(0, env[i] - mean);
    out[i] = v;
    sum += v * v;
  }
  const std = Math.sqrt(sum / Math.max(1, n)) || 1;
  for (let i = 0; i < n; i++) out[i] /= std;
  return out;
}

export function estimateTempo(env: Float64Array, frameRate: number, opts: BeatOptions = {}): number {
  const minBpm = opts.minBpm ?? 60;
  const maxBpm = opts.maxBpm ?? 200;
  const target = opts.targetBpm ?? 120;
  const minLag = Math.floor((60 * frameRate) / maxBpm);
  const maxLag = Math.ceil((60 * frameRate) / minBpm);
  const n = env.length;
  if (n < maxLag * 2) return target;

  const acMax = Math.min(n - 1, 2 * maxLag + 2);
  const ac = new Float64Array(acMax + 1);
  for (let lag = Math.max(1, minLag - 1); lag <= acMax; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += env[i] * env[i - lag];
    ac[lag] = s / (n - lag);
  }
  let best = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * frameRate) / lag;
    const octaves = Math.log2(bpm / target);
    const weight = Math.exp(-0.5 * octaves * octaves); // 1-octave log-gaussian prior
    // Reward lags whose double is also periodic (metrical support).
    const support = 2 * lag <= acMax ? 0.5 * ac[2 * lag] : 0;
    const score = weight * (ac[lag] + support);
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  // Parabolic refinement.
  const a = ac[best - 1];
  const b = ac[best];
  const c = ac[best + 1];
  const denom = a - 2 * b + c;
  const offset = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
  const lag = best + Math.max(-0.5, Math.min(0.5, offset));
  return (60 * frameRate) / lag;
}

export function trackBeats(env: Float64Array, frameRate: number, bpm: number, tightness = 100): number[] {
  const n = env.length;
  const period = (60 * frameRate) / bpm;
  if (n === 0 || !isFinite(period) || period <= 1) return [];

  // Smooth onset strength with a gaussian ~ period/32 wide.
  const sigma = Math.max(1, period / 32);
  const radius = Math.ceil(sigma * 3);
  const local = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j >= 0 && j < n) s += env[j] * Math.exp(-0.5 * (k / sigma) ** 2);
    }
    local[i] = s;
  }

  const cum = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2);
  const hi = Math.round(period * 2);
  for (let i = 0; i < n; i++) {
    let bestVal = -Infinity;
    let bestJ = -1;
    for (let d = lo; d <= hi; d++) {
      const j = i - d;
      if (j < 0) break;
      const pen = Math.log(d / period);
      const v = cum[j] - tightness * pen * pen;
      if (v > bestVal) {
        bestVal = v;
        bestJ = j;
      }
    }
    cum[i] = local[i] + (bestJ >= 0 ? Math.max(0, bestVal) : 0);
    back[i] = bestVal > 0 ? bestJ : -1;
  }

  // Last beat: best cumulative score within the last period.
  let last = n - 1;
  let bestTail = -Infinity;
  for (let i = Math.max(0, n - Math.round(period)); i < n; i++) {
    if (cum[i] > bestTail) {
      bestTail = cum[i];
      last = i;
    }
  }
  const frames: number[] = [];
  for (let i = last; i >= 0; i = back[i]) {
    frames.push(i);
    if (back[i] < 0) break;
  }
  frames.reverse();

  // Trim weak beats at the edges (silence before/after the music).
  const strengths = frames.map((f) => local[f]);
  const rmsStrength = Math.sqrt(strengths.reduce((s, v) => s + v * v, 0) / Math.max(1, strengths.length));
  const thresh = 0.3 * rmsStrength;
  let s = 0;
  let e = frames.length;
  while (s < e && strengths[s] < thresh) s++;
  while (e > s && strengths[e - 1] < thresh) e--;
  const trimmed = frames.slice(s, e);

  return trimmed.map((f) => f / frameRate);
}

export function pickOnsets(env: Float64Array, frameRate: number, minGap = 0.08): { time: number; strength: number }[] {
  const n = env.length;
  const pre = 3;
  const avgW = Math.round(frameRate * 0.1);
  const out: { time: number; strength: number }[] = [];
  let max = 0;
  for (let i = 0; i < n; i++) max = Math.max(max, env[i]);
  if (max === 0) return out;
  let lastT = -Infinity;
  for (let i = 1; i < n - 1; i++) {
    const v = env[i];
    let isPeak = true;
    for (let k = -pre; k <= pre && isPeak; k++) {
      if (k !== 0 && i + k >= 0 && i + k < n && env[i + k] > v) isPeak = false;
    }
    if (!isPeak) continue;
    let s = 0;
    let c = 0;
    for (let k = -avgW; k <= avgW; k++) {
      if (i + k >= 0 && i + k < n) {
        s += env[i + k];
        c++;
      }
    }
    if (v < s / c + 0.5) continue;
    const t = i / frameRate;
    if (t - lastT < minGap) continue;
    out.push({ time: t, strength: Math.min(1, v / max) });
    lastT = t;
  }
  return out;
}

export function analyseBeats(samples: Float32Array, sampleRate: number, opts: BeatOptions = {}): BeatAnalysis {
  const env = onsetEnvelope(samples, sampleRate);
  // Combine full-band and kick-band flux: the kick band anchors the beat phase
  // so bright off-beat hats/snares don't drag the grid onto the off-beats.
  const combined = new Float64Array(env.full.length);
  for (let i = 0; i < combined.length; i++) combined[i] = 0.6 * env.full[i] + env.low[i];

  const bpm = estimateTempo(combined, env.frameRate, opts);
  const beats = trackBeats(combined, env.frameRate, bpm, opts.tightness ?? 100);

  // Downbeat phase: which of the 4 beat positions carries the most low-end.
  let bestPhase = 0;
  let bestScore = -Infinity;
  for (let phase = 0; phase < 4; phase++) {
    let s = 0;
    for (let i = phase; i < beats.length; i += 4) {
      const f = Math.round(beats[i] * env.frameRate);
      for (let k = -2; k <= 2; k++) s += env.low[f + k] ?? 0;
    }
    if (s > bestScore) {
      bestScore = s;
      bestPhase = phase;
    }
  }
  const downbeats = beats.filter((_, i) => i % 4 === bestPhase);

  // Energy at 10 Hz, normalised 0..1.
  const step = Math.max(1, Math.round(env.frameRate / 10));
  const energy: number[] = [];
  for (let i = 0; i < env.rms.length; i += step) {
    let s = 0;
    let c = 0;
    for (let k = i; k < Math.min(env.rms.length, i + step); k++) {
      s += env.rms[k];
      c++;
    }
    energy.push(s / c);
  }
  const eMax = Math.max(1e-9, ...energy);
  const roundT = (t: number) => Math.round(t * 1000) / 1000;

  return {
    bpm: Math.round(bpm * 10) / 10,
    beats: beats.map(roundT),
    downbeats: downbeats.map(roundT),
    onsets: pickOnsets(combined, env.frameRate).map((o) => ({ time: roundT(o.time), strength: Math.round(o.strength * 100) / 100 })),
    energy: energy.map((e) => Math.round((e / eMax) * 1000) / 1000),
  };
}
