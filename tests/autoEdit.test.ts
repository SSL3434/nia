import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBeatEdit, chooseCuts, findSpeechRanges, jumpCutClip } from '../src/engine/autoEdit.ts';
import { DEFAULT_EFFECTS, type Clip } from '../src/types.ts';

const beats = Array.from({ length: 33 }, (_, i) => 1 + i * 0.5); // 120 BPM from t=1
const downbeats = beats.filter((_, i) => i % 4 === 0);
let n = 0;
const makeId = () => `c${n++}`;

test('cuts every N beats land on the beat grid', () => {
  const cuts = chooseCuts({ beats, downbeats, rangeStart: 1, rangeEnd: 17, pacing: 2 });
  assert.equal(cuts[0], 1);
  assert.equal(cuts[cuts.length - 1], 17);
  for (const c of cuts) assert.ok(beats.some((b) => Math.abs(b - c) < 1e-9) || c === 17);
  for (let i = 1; i < cuts.length; i++) assert.ok(Math.abs(cuts[i] - cuts[i - 1] - 1) < 1e-9);
});

test('auto pacing cuts faster when energy is high', () => {
  const energy = Array.from({ length: 200 }, (_, i) => (i < 90 ? 0.1 : 0.95));
  const cuts = chooseCuts({ beats, downbeats, energy, energyOffset: 0, rangeStart: 1, rangeEnd: 17, pacing: 'auto' });
  const gaps = cuts.slice(1).map((c, i) => c - cuts[i]);
  const early = gaps.slice(0, 2);
  const late = gaps.slice(-4, -1);
  assert.ok(Math.min(...early) > Math.max(...late), `early ${early} late ${late}`);
});

test('beat edit makes contiguous clips with transitions on downbeats', () => {
  const clips = buildBeatEdit({
    sources: [
      { mediaId: 'a', duration: 10, kind: 'video' },
      { mediaId: 'b', duration: 3, kind: 'video' },
      { mediaId: 'img', duration: 5, kind: 'image' },
    ],
    beats, downbeats, rangeStart: 1, rangeEnd: 17, pacing: 2, order: 'sequential',
    transition: 'zoomPunch', transitionMode: 'downbeats', trackId: 'v1', makeId,
  });
  assert.ok(clips.length >= 8);
  for (let i = 1; i < clips.length; i++) {
    assert.ok(Math.abs(clips[i].start - (clips[i - 1].start + clips[i - 1].duration)) < 1e-6, 'contiguous');
  }
  for (const c of clips) {
    if (c.transitionIn) assert.ok(downbeats.some((d) => Math.abs(d - c.start) < 0.03));
    assert.ok(c.in >= 0);
  }
  assert.ok(clips.some((c) => c.transitionIn?.type === 'zoomPunch'));
});

test('speech range detection removes silence', () => {
  const sr = 8000;
  const s = new Float32Array(sr * 6);
  const tone = (a: number, b: number) => { for (let i = a * sr; i < b * sr; i++) s[i] = Math.sin(i * 0.3) * 0.5; };
  tone(0.5, 1.5); tone(1.6, 2.0); tone(4, 5);
  const keep = findSpeechRanges(s, sr, { thresholdDb: -40, minSilence: 0.3, padding: 0.05 });
  assert.equal(keep.length, 2);
  assert.ok(Math.abs(keep[0][0] - 0.45) < 0.03 && Math.abs(keep[0][1] - 2.05) < 0.03);
  assert.ok(Math.abs(keep[1][0] - 3.95) < 0.03 && Math.abs(keep[1][1] - 5.05) < 0.03);

  const clip: Clip = { id: 'x', mediaId: 'm', trackId: 't', start: 10, in: 0, duration: 6, speed: 1, volume: 1, effects: { ...DEFAULT_EFFECTS } };
  const pieces = jumpCutClip(clip, keep, makeId);
  assert.equal(pieces.length, 2);
  assert.equal(pieces[0].start, 10);
  assert.ok(Math.abs(pieces[1].start - (10 + pieces[0].duration)) < 1e-9);
});
