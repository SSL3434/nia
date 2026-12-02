import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeEnergy, findClipCandidates, planClip, reframe, type ClipAnalysis } from '../src/engine/autoClips.ts';

let n = 0;
const makeId = () => `s${n++}`;

/** 5 minutes of quiet talk with two loud, action-packed moments. */
function fixture(): ClipAnalysis {
  const duration = 300;
  const energy = Array.from({ length: duration * 10 }, (_, i) => {
    const t = i / 10;
    if (t > 60 && t < 85) return 0.9 + 0.1 * Math.sin(t * 7);
    if (t > 200 && t < 230) return 0.85;
    return 0.2 + 0.05 * Math.sin(t);
  });
  const speech: [number, number][] = [];
  for (let t = 1; t < duration - 4; t += 4) speech.push([t, t + 3.2]); // pauses every 4 s
  const motion = Array.from({ length: duration * 2 }, (_, i) => (i / 2 > 200 && i / 2 < 230 ? 0.9 : 0.1));
  const focus = Array.from({ length: duration * 2 }, (_, i) => (i / 2 > 200 && i / 2 < 230 ? 0.8 : 0.5));
  const words = speech.flatMap(([s, e], k) => [
    { text: k === 15 ? 'Why' : 'and', start: s, end: s + 0.5 },
    { text: 'then', start: s + 0.6, end: s + 1.2 },
    { text: k % 2 ? 'it.' : 'this?', start: s + 1.3, end: e },
  ]);
  return { duration, energy, speech, scenes: [100, 150, 210, 220], motion, motionRate: 2, focus, words };
}

test('finds the loud / action moments first, non-overlapping and near target length', () => {
  const a = fixture();
  const res = findClipCandidates(a, { targetLen: 30, count: 3 }, makeId);
  assert.equal(res.length, 3);
  const top2 = res.slice(0, 2).map((r) => (r.start + r.end) / 2);
  assert.ok(top2.some((m) => m > 55 && m < 95), `loud moment picked: ${JSON.stringify(res)}`);
  assert.ok(top2.some((m) => m > 195 && m < 235), `action moment picked: ${JSON.stringify(res)}`);
  for (const r of res) {
    assert.ok(r.end - r.start >= 15 && r.end - r.start <= 45, `length ${r.end - r.start}`);
    assert.ok(r.score >= 1 && r.score <= 99);
    assert.ok(r.reasons.length > 0);
  }
  for (let i = 0; i < res.length; i++)
    for (let j = i + 1; j < res.length; j++) assert.ok(res[i].end <= res[j].start + 0.05 || res[j].end <= res[i].start + 0.05, 'no overlap');
  assert.ok(res[0].score >= res[res.length - 1].score);
});

test('clips start and end in pauses, not mid-word', () => {
  const a = fixture();
  const res = findClipCandidates(a, { targetLen: 20, count: 5 }, makeId);
  const inSpeech = (t: number) => a.speech.some(([s, e]) => t > s + 0.05 && t < e - 0.05);
  for (const r of res) {
    assert.ok(!inSpeech(r.start), `start ${r.start} cuts a word`);
    assert.ok(!inSpeech(r.end), `end ${r.end} cuts a word`);
  }
});

test('planClip removes pauses, splits at shot changes and remaps words', () => {
  const a = fixture();
  const plan = planClip(a, { id: 'x', start: 199, end: 229, score: 90, reasons: [], title: '', text: '' }, { removeSilence: true });
  assert.ok(plan.duration < 30 && plan.duration > 15, `duration ${plan.duration}`);
  const total = plan.pieces.reduce((s, p) => s + p.duration, 0);
  assert.ok(Math.abs(total - plan.duration) < 1e-6);
  assert.ok(plan.pieces.some((p) => Math.abs(p.in - 210) < 1e-6 || Math.abs(p.in - 220) < 1e-6), 'split at scene cut');
  assert.ok(plan.pieces.filter((p) => p.in >= 200.5).every((p) => p.focusX > 0.7), 'focus follows the action');
  assert.ok(plan.pieces.filter((p) => p.in + p.duration <= 200).every((p) => p.focusX < 0.6), 'centred before the action');
  assert.ok(plan.words.length > 0 && plan.words[0].start >= 0 && plan.words.at(-1)!.end <= plan.duration + 1e-6);
  assert.ok(plan.speech.length > 0 && plan.speech[0][0] >= 0 && plan.speech.at(-1)![1] <= plan.duration + 1e-6, 'speech remapped');
  for (let i = 1; i < plan.speech.length; i++) assert.ok(plan.speech[i][0] >= plan.speech[i - 1][1] - 1e-9, 'speech sorted');
});

test('reframe 16:9 into 9:16 covers the frame and follows focus', () => {
  const c = reframe(1920, 1080, 1080, 1920, 0.5);
  assert.ok(Math.abs(c.scale - 1920 / 607.5) < 0.01);
  assert.equal(c.posX, 0);
  const right = reframe(1920, 1080, 1080, 1920, 0.9);
  assert.ok(right.posX < 0, 'subject on the right → image shifts left');
  const edge = reframe(1920, 1080, 1080, 1920, 1);
  // never reveal empty space: shift limited to (scaledW - W)/2 in 1920-reference units
  const scaledW = 1080 * (1920 / 1080) * (1920 / 1080);
  assert.ok(Math.abs(edge.posX) <= ((scaledW - 1080) / 2) * (1920 / 1080) + 0.1);
  assert.deepEqual(reframe(1920, 1080, 1920, 1080, 0.8), { scale: 1, posX: 0 });
});

test('energy envelope is normalised', () => {
  const s = new Float32Array(16000).map((_, i) => (i < 8000 ? 0.1 : 0.5) * Math.sin(i));
  const e = computeEnergy(s, 16000, 10);
  assert.equal(e.length, 10);
  assert.equal(Math.max(...e), 1);
  assert.ok(e[0] < 0.3);
});

test('planClip snaps to a nearby shot change instead of flashing the previous shot', () => {
  const a = fixture();
  const plan = planClip(a, { id: 'y', start: 209.7, end: 219.8, score: 90, reasons: [], title: '', text: '' }, { removeSilence: false });
  assert.equal(plan.pieces[0].in, 210);
  assert.ok(Math.abs(plan.duration - 9.8) < 1e-9, `duration ${plan.duration}`);
  const tail = planClip(a, { id: "z", start: 205, end: 210.4, score: 90, reasons: [], title: "", text: "" }, { removeSilence: false });
  assert.ok(Math.abs(tail.duration - 5) < 1e-9, `tail snapped: ${tail.duration}`);
});
