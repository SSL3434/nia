import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duckGain, clipEnvelope } from '../src/engine/mixing.ts';
import { encodeWav } from '../src/engine/musicGen.ts';

test('ducking dips during speech with smooth attack/release', () => {
  const r: [number, number][] = [[2, 4], [10, 11]];
  assert.equal(duckGain(r, 0.3, 0), 1);
  assert.equal(duckGain(r, 0.3, 3), 0.3);
  const attack = duckGain(r, 0.3, 1.9);
  assert.ok(attack < 1 && attack > 0.3, `attack ${attack}`);
  const release = duckGain(r, 0.3, 4.25);
  assert.ok(release > 0.3 && release < 1, `release ${release}`);
  assert.equal(duckGain(r, 0.3, 6), 1);
  assert.equal(duckGain(r, 0.3, 10.5), 0.3);
});

test('clip envelope combines fades and ducking', () => {
  const c = { start: 10, duration: 20, fadeIn: 2, fadeOut: 4, duck: { ranges: [[15, 16]] as [number, number][], amount: 0.5 } };
  assert.equal(clipEnvelope(c, 10), 0);
  assert.equal(clipEnvelope(c, 11), 0.5);
  assert.equal(clipEnvelope(c, 13), 1);
  assert.equal(clipEnvelope(c, 15.5), 0.5);
  assert.equal(clipEnvelope(c, 28), 0.5);
  assert.equal(clipEnvelope({ start: 0, duration: 5 }, 2), 1);
});

test('WAV encoder writes a valid 16-bit stereo header', () => {
  const l = new Float32Array([0, 0.5, -1, 1]);
  const buf = encodeWav([l, l], 44100);
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(...new Uint8Array(buf, o, 4));
  assert.equal(tag(0), 'RIFF');
  assert.equal(tag(8), 'WAVE');
  assert.equal(v.getUint16(22, true), 2);
  assert.equal(v.getUint32(24, true), 44100);
  assert.equal(v.getUint32(40, true), 4 * 2 * 2);
  assert.equal(v.getInt16(44 + 4 * 2, true), -32768); // sample 2 left = -1
  assert.equal(buf.byteLength, 44 + 16);
});
