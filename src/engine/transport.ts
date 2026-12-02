/** Playback clock + shuttle (J/K/L) control. The render loop calls `tick()` every frame. */
import { sequenceDuration, useStore } from '../store';
import { player } from './player';
import { isTouchDevice } from '../utils/device';

let rate = 0;
let anchorT = 0;
let anchorWall = 0;

export function getRate() {
  return rate;
}

export function play(r = 1) {
  const s = useStore.getState();
  player.unlockAudio();
  const dur = sequenceDuration(s);
  let t = s.playhead;
  if (r > 0 && t >= dur - 0.02) t = s.loopRange?.[0] ?? 0;
  if (isTouchDevice()) player.prime(s, t);
  anchorT = t;
  anchorWall = performance.now();
  rate = r;
  s.setUI({ playing: true, playhead: t });
}

export function pause() {
  rate = 0;
  useStore.getState().setUI({ playing: false });
  player.pauseAll();
}

export function toggle() {
  if (rate !== 0) pause();
  else play(1);
}

export function shuttle(dir: 1 | -1) {
  if (rate === 0 || Math.sign(rate) !== dir) play(dir);
  else play(Math.max(-8, Math.min(8, rate * 2)));
}

export function seek(t: number) {
  const s = useStore.getState();
  const clamped = Math.max(0, t);
  s.setPlayhead(clamped);
  if (rate !== 0) {
    anchorT = clamped;
    anchorWall = performance.now();
  }
}

/** Advance the clock; returns the current time. */
export function tick(): number {
  const s = useStore.getState();
  if (rate === 0) return s.playhead;
  let t = anchorT + ((performance.now() - anchorWall) / 1000) * rate;
  const dur = sequenceDuration(s);
  const loop = s.loopRange;
  if (loop && rate > 0 && t >= loop[1]) {
    anchorT = loop[0];
    anchorWall = performance.now();
    t = loop[0];
  } else if (t >= dur && rate > 0) {
    t = dur;
    s.setPlayhead(t);
    pause();
    return t;
  } else if (t <= 0 && rate < 0) {
    s.setPlayhead(0);
    pause();
    return 0;
  }
  s.setPlayhead(t);
  return t;
}
