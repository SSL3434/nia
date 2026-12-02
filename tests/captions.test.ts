import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCaptions, parseSubtitles, toSRT, toVTT } from '../src/engine/captions.ts';

let n = 0;
const makeId = () => `c${n++}`;

test('word-level chunks group into short captions', () => {
  const words = 'hello there this is a test of the caption builder. and a second sentence here'.split(' ');
  const chunks = words.map((w, i) => ({ text: ' ' + w, timestamp: [i * 0.3, i * 0.3 + 0.25] as [number, number] }));
  const caps = buildCaptions(chunks, { maxChars: 20, maxDuration: 3, wordLevel: true, offset: 10, makeId });
  assert.ok(caps.length >= 4);
  for (const c of caps) assert.ok(c.text.length <= 20 + 12, c.text);
  assert.ok(caps[0].start >= 10);
  assert.ok(caps.some((c) => c.text.endsWith('builder.')), 'sentence end flushes');
});

test('segment chunks split proportionally and skip [Music]', () => {
  const caps = buildCaptions(
    [
      { text: ' [Music]', timestamp: [0, 2] },
      { text: ' This is a long sentence that should be split into multiple captions for readability', timestamp: [2, 8] },
    ],
    { maxChars: 25, maxDuration: 3, wordLevel: false, makeId },
  );
  assert.ok(caps.length >= 3);
  assert.equal(caps[0].start, 2);
  assert.ok(Math.abs(caps[caps.length - 1].end - 8) < 1e-6);
});

test('SRT/VTT round trip', () => {
  const caps = [
    { id: 'a', start: 1.5, end: 3.25, text: 'First' },
    { id: 'b', start: 3661.001, end: 3662, text: 'Second' },
  ];
  const back = parseSubtitles(toSRT(caps), makeId);
  assert.deepEqual(back.map((c) => [c.start, c.end, c.text]), caps.map((c) => [c.start, c.end, c.text]));
  const back2 = parseSubtitles(toVTT(caps), makeId);
  assert.equal(back2.length, 2);
  assert.equal(back2[1].start, 3661.001);
});
