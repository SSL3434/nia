/** Per-clip audio envelope: fades and ducking (music dips while people talk). Pure. */
import type { Clip } from '../types';

const DUCK_ATTACK = 0.2; // seconds to dip before speech starts
const DUCK_RELEASE = 0.5; // seconds to come back up after speech ends

/** Gain multiplier (0..1) for the ducking ranges at timeline time t. */
export function duckGain(ranges: [number, number][], amount: number, t: number): number {
  let g = 1;
  for (const [a, b] of ranges) {
    if (t < a - DUCK_ATTACK) break; // ranges are sorted
    let k: number;
    if (t >= a && t <= b) k = 1;
    else if (t < a) k = 1 - (a - t) / DUCK_ATTACK;
    else if (t - b < DUCK_RELEASE) k = 1 - (t - b) / DUCK_RELEASE;
    else continue;
    g = Math.min(g, Math.round((1 - k * (1 - amount)) * 1e6) / 1e6);
  }
  return g;
}

/** Fade in/out × ducking multiplier for a clip at timeline time t (excludes clip.volume). */
export function clipEnvelope(clip: Pick<Clip, 'start' | 'duration' | 'fadeIn' | 'fadeOut' | 'duck'>, t: number): number {
  const local = t - clip.start;
  let g = 1;
  if (clip.fadeIn && clip.fadeIn > 0 && local < clip.fadeIn) g *= Math.max(0, local / clip.fadeIn);
  if (clip.fadeOut && clip.fadeOut > 0 && local > clip.duration - clip.fadeOut) g *= Math.max(0, (clip.duration - local) / clip.fadeOut);
  if (clip.duck?.ranges.length) g *= duckGain(clip.duck.ranges, clip.duck.amount, t);
  return g;
}
