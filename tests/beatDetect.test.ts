import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyseBeats } from '../src/engine/beatDetect.ts';

/** Synthesises a drum-ish loop: kick on every beat, hi-hat on off-beats, plus noise. */
function synth(bpm: number, seconds: number, sr: number, offset = 0.5): Float32Array {
  const out = new Float32Array(Math.floor(seconds * sr));
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < out.length; i++) out[i] = rnd() * 0.01;
  const period = 60 / bpm;
  for (let t = offset; t < seconds; t += period) {
    const s0 = Math.floor(t * sr);
    for (let i = 0; i < sr * 0.15 && s0 + i < out.length; i++) {
      const tt = i / sr;
      out[s0 + i] += Math.sin(2 * Math.PI * (60 + 90 * Math.exp(-tt * 30)) * tt) * Math.exp(-tt * 18) * 0.8;
    }
    const h0 = Math.floor((t + period / 2) * sr);
    for (let i = 0; i < sr * 0.03 && h0 + i < out.length; i++) out[h0 + i] += rnd() * Math.exp((-i / sr) * 120) * 0.25;
  }
  return out;
}

for (const bpm of [92, 120, 128, 140]) {
  test(`detects ${bpm} BPM and aligned beats`, () => {
    const sr = 22050;
    const offset = 0.5;
    const res = analyseBeats(synth(bpm, 20, sr, offset), sr);
    assert.ok(Math.abs(res.bpm - bpm) < 2, `bpm ${res.bpm} vs ${bpm}`);
    const period = 60 / bpm;
    let maxErr = 0;
    for (const b of res.beats) {
      const k = Math.round((b - offset) / period);
      maxErr = Math.max(maxErr, Math.abs(b - (offset + k * period)));
    }
    assert.ok(maxErr < 0.035, `max beat error ${maxErr}`);
    assert.ok(res.beats.length > (20 - offset) / period - 4, `beat count ${res.beats.length}`);
    assert.ok(res.downbeats.length >= Math.floor(res.beats.length / 4));
    assert.ok(res.onsets.length > 0);
  });
}

test('silence produces no crash', () => {
  const res = analyseBeats(new Float32Array(22050 * 3), 22050);
  assert.ok(Number.isFinite(res.bpm));
});
