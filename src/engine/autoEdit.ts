/**
 * Automatic editing algorithms. Pure functions (no DOM) so they are unit-testable.
 */
import type { Clip, TransitionType, Transition } from '../types';
import { DEFAULT_EFFECTS } from '../types';

export interface AutoSource {
  mediaId: string;
  duration: number;
  kind: 'video' | 'image';
  /** Shot boundaries (source seconds) from scene detection. */
  scenes?: number[];
  /** Motion/interest values sampled at `motionRate` Hz. */
  motion?: number[];
  motionRate?: number;
}

export type CutPacing = 1 | 2 | 4 | 8 | 'auto';
export type SourceOrder = 'sequential' | 'shuffle' | 'best';
export type TransitionMode = 'none' | 'downbeats' | 'all';

export interface BeatEditOptions {
  sources: AutoSource[];
  beats: number[]; // timeline seconds
  downbeats: number[]; // timeline seconds
  /** Music energy (0..1) at 10 Hz on the timeline, used for 'auto' pacing. */
  energy?: number[];
  energyOffset?: number; // timeline time of energy[0]
  rangeStart: number;
  rangeEnd: number;
  pacing: CutPacing;
  order: SourceOrder;
  transition: TransitionType | 'mixed' | 'none';
  transitionMode: TransitionMode;
  trackId: string;
  seed?: number;
  makeId: () => string;
}

const MIXED: TransitionType[] = ['zoomPunch', 'whipPan', 'crossDissolve', 'dipToWhite', 'glitch', 'slideLeft'];

function rng(seed: number) {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const near = (list: number[], t: number, tol: number) => list.some((d) => Math.abs(d - t) <= tol);

/** Choose cut times on the beat grid according to pacing. */
export function chooseCuts(opts: Pick<BeatEditOptions, 'beats' | 'downbeats' | 'energy' | 'energyOffset' | 'rangeStart' | 'rangeEnd' | 'pacing'>): number[] {
  const { rangeStart, rangeEnd, pacing } = opts;
  const beats = opts.beats.filter((b) => b >= rangeStart - 1e-3 && b <= rangeEnd + 1e-3);
  if (beats.length < 2) {
    // No usable grid: fall back to fixed 2 second cuts.
    const out: number[] = [];
    for (let t = rangeStart; t < rangeEnd - 0.25; t += 2) out.push(t);
    out.push(rangeEnd);
    return out;
  }
  const cuts: number[] = [rangeStart];
  if (pacing !== 'auto') {
    // Start the grid on the first downbeat if possible so cuts land on bar lines.
    let first = beats.findIndex((b) => near(opts.downbeats, b, 0.02));
    if (first < 0 || first >= pacing) first = 0;
    for (let i = first; i < beats.length; i += pacing) cuts.push(beats[i]);
  } else {
    const period = (beats[beats.length - 1] - beats[0]) / (beats.length - 1);
    const energyAt = (t: number) => {
      if (!opts.energy?.length) return 0.5;
      const idx = Math.round((t - (opts.energyOffset ?? 0)) * 10);
      // average over one beat
      let s = 0;
      let c = 0;
      for (let k = 0; k < Math.max(1, Math.round(period * 10)); k++) {
        const v = opts.energy[idx + k];
        if (v !== undefined) {
          s += v;
          c++;
        }
      }
      return c ? s / c : 0.5;
    };
    let i = 0;
    while (i < beats.length) {
      cuts.push(beats[i]);
      const e = energyAt(beats[i]);
      // Faster cuts when the music is loud/dense, but never faster than ~0.35 s.
      let step = e > 0.75 ? 1 : e > 0.5 ? 2 : e > 0.25 ? 4 : 8;
      while (step > 1 && period * step > 4) step /= 2;
      if (period * step < 0.35) step *= 2;
      i += step;
    }
  }
  cuts.push(rangeEnd);
  // dedupe & drop slivers
  const out: number[] = [];
  for (const c of cuts.sort((a, b) => a - b)) {
    if (!out.length || c - out[out.length - 1] > 0.12) out.push(c);
    else if (c === rangeEnd) out[out.length - 1] = rangeEnd;
  }
  return out;
}

interface Used {
  ranges: [number, number][];
  cursor: number;
}

function overlaps(used: Used, a: number, b: number) {
  return used.ranges.some(([x, y]) => a < y - 0.05 && b > x + 0.05);
}

function pickSegment(src: AutoSource, dur: number, order: SourceOrder, used: Used, rand: () => number): number {
  const maxIn = Math.max(0, src.duration - dur);
  if (src.kind === 'image' || maxIn <= 0) return 0;

  if (order === 'best' && src.motion?.length && src.motionRate) {
    // Highest-motion window that hasn't been used yet.
    const rate = src.motionRate;
    let best = -1;
    let bestScore = -Infinity;
    const stepS = Math.max(0.25, dur / 4);
    for (let t = 0; t <= maxIn; t += stepS) {
      if (overlaps(used, t, t + dur)) continue;
      let s = 0;
      let c = 0;
      for (let k = Math.floor(t * rate); k < Math.ceil((t + dur) * rate); k++) {
        if (src.motion[k] !== undefined) {
          s += src.motion[k];
          c++;
        }
      }
      const score = c ? s / c : 0;
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    if (best >= 0) return best;
  }

  // Prefer to start at a fresh shot boundary.
  if (src.scenes?.length) {
    const candidates = [0, ...src.scenes].filter((s) => s >= used.cursor - 1e-3 && s <= maxIn && !overlaps(used, s, s + dur));
    if (candidates.length) return order === 'shuffle' ? candidates[Math.floor(rand() * candidates.length)] : candidates[0];
  }

  if (order === 'shuffle') {
    for (let attempt = 0; attempt < 12; attempt++) {
      const t = rand() * maxIn;
      if (!overlaps(used, t, t + dur)) return t;
    }
    return rand() * maxIn;
  }
  let t = used.cursor;
  if (t > maxIn) t = 0; // wrap around
  return t;
}

/** Build a beat-synced montage from the given sources. */
export function buildBeatEdit(opts: BeatEditOptions): Clip[] {
  const sources = opts.sources.filter((s) => s.duration > 0);
  if (!sources.length) return [];
  const rand = rng(opts.seed ?? 7);
  const cuts = chooseCuts(opts);
  const usedMap = new Map<string, Used>(sources.map((s) => [s.mediaId, { ranges: [], cursor: 0 }]));
  let order = sources.slice();
  if (opts.order === 'shuffle') order = order.sort(() => rand() - 0.5);

  const period =
    opts.beats.length > 1 ? (opts.beats[opts.beats.length - 1] - opts.beats[0]) / (opts.beats.length - 1) : 0.5;

  const clips: Clip[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const start = cuts[i];
    const dur = cuts[i + 1] - start;
    const src = order[i % order.length];
    const used = usedMap.get(src.mediaId)!;
    const inPoint = pickSegment(src, Math.min(dur, src.duration), opts.order, used, rand);
    const takeDur = src.kind === 'image' ? dur : Math.min(dur, src.duration - inPoint);
    used.ranges.push([inPoint, inPoint + takeDur]);
    used.cursor = inPoint + takeDur;

    let transitionIn: Transition | undefined;
    if (i > 0 && opts.transition !== 'none' && opts.transitionMode !== 'none') {
      const onDownbeat = near(opts.downbeats, start, 0.03);
      if (opts.transitionMode === 'all' || onDownbeat) {
        const type = opts.transition === 'mixed' ? MIXED[i % MIXED.length] : opts.transition;
        const prevDur = clips[clips.length - 1]?.duration ?? dur;
        const d = Math.min(period * (type === 'crossDissolve' ? 1 : 0.5), takeDur * 0.8, prevDur * 0.8, 1.5);
        if (d >= 0.08) transitionIn = { type, duration: Math.round(d * 1000) / 1000 };
      }
    }

    clips.push({
      id: opts.makeId(),
      mediaId: src.mediaId,
      trackId: opts.trackId,
      start,
      in: inPoint,
      duration: takeDur,
      speed: 1,
      volume: 0,
      effects: { ...DEFAULT_EFFECTS },
      transitionIn,
    });
  }
  return clips;
}

/**
 * Find the non-silent ranges of a signal.
 * @returns ranges in seconds (relative to the samples) that should be kept.
 */
export function findSpeechRanges(
  samples: Float32Array,
  sampleRate: number,
  opts: { thresholdDb: number; minSilence: number; padding: number },
): [number, number][] {
  const win = Math.max(1, Math.floor(sampleRate * 0.02));
  const n = Math.ceil(samples.length / win);
  const db = new Float32Array(n);
  for (let w = 0; w < n; w++) {
    let s = 0;
    const a = w * win;
    const b = Math.min(samples.length, a + win);
    for (let i = a; i < b; i++) s += samples[i] * samples[i];
    const rms = Math.sqrt(s / Math.max(1, b - a));
    db[w] = 20 * Math.log10(rms + 1e-9);
  }
  const winS = win / sampleRate;
  const total = samples.length / sampleRate;
  // Raw loud regions
  const loud: [number, number][] = [];
  let startW = -1;
  for (let w = 0; w <= n; w++) {
    const isLoud = w < n && db[w] > opts.thresholdDb;
    if (isLoud && startW < 0) startW = w;
    if (!isLoud && startW >= 0) {
      loud.push([startW * winS, w * winS]);
      startW = -1;
    }
  }
  // Merge gaps shorter than minSilence, pad, clamp.
  const merged: [number, number][] = [];
  for (const [a, b] of loud) {
    const last = merged[merged.length - 1];
    if (last && a - last[1] < opts.minSilence) last[1] = b;
    else merged.push([a, b]);
  }
  return merged
    .filter(([a, b]) => b - a >= 0.05)
    .map(([a, b]) => [Math.max(0, a - opts.padding), Math.min(total, b + opts.padding)] as [number, number])
    .reduce<[number, number][]>((acc, r) => {
      const last = acc[acc.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else acc.push(r);
      return acc;
    }, []);
}

/**
 * Split a clip into pieces covering only `keep` (source-time ranges), packed back-to-back from the clip start.
 */
export function jumpCutClip(clip: Clip, keep: [number, number][], makeId: () => string): Clip[] {
  const srcEnd = clip.in + clip.duration * clip.speed;
  const pieces: Clip[] = [];
  let t = clip.start;
  for (const [a0, b0] of keep) {
    const a = Math.max(a0, clip.in);
    const b = Math.min(b0, srcEnd);
    if (b - a < 0.05) continue;
    const dur = (b - a) / clip.speed;
    pieces.push({ ...clip, id: pieces.length ? makeId() : clip.id, start: t, in: a, duration: dur, transitionIn: pieces.length ? undefined : clip.transitionIn });
    t += dur;
  }
  return pieces;
}

/** Speech threshold relative to the recording's own noise floor. */
export function adaptiveThresholdDb(samples: Float32Array, sr: number) {
  const win = Math.floor(sr * 0.02);
  const dbs: number[] = [];
  for (let i = 0; i + win <= samples.length; i += win * 5) {
    let s = 0;
    for (let k = i; k < i + win; k++) s += samples[k] * samples[k];
    dbs.push(20 * Math.log10(Math.sqrt(s / win) + 1e-9));
  }
  dbs.sort((a, b) => a - b);
  const floor = dbs[Math.floor(dbs.length * 0.15)] ?? -60;
  const loud = dbs[Math.floor(dbs.length * 0.9)] ?? -20;
  return Math.max(-55, Math.min(-20, floor + Math.max(6, (loud - floor) * 0.3)));
}
