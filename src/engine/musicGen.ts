/**
 * Built-in music generator: renders an original backing track (drums, bass, chords) with the
 * Web Audio API. Tracks are generated on the device, so there's no download and no licence issue.
 * Because we write the notes ourselves, the exact beat grid is known (no detection needed).
 */
import type { BeatAnalysis } from '../types';

export type MusicStyle = 'chill' | 'upbeat' | 'hiphop' | 'cinematic';

export const MUSIC_STYLES: { id: MusicStyle; name: string; bpm: number; mood: string }[] = [
  { id: 'chill', name: 'Chill lo-fi', bpm: 84, mood: 'relaxed, warm' },
  { id: 'upbeat', name: 'Upbeat pop', bpm: 120, mood: 'bright, energetic' },
  { id: 'hiphop', name: 'Hip-hop', bpm: 92, mood: 'punchy, confident' },
  { id: 'cinematic', name: 'Cinematic', bpm: 72, mood: 'epic, emotional' },
];

// Chord progressions as MIDI note numbers (root position triads/7ths around middle C).
const PROGRESSIONS: Record<MusicStyle, number[][][]> = {
  chill: [
    [[57, 60, 64, 67], [53, 57, 60, 64], [48, 52, 55, 59], [55, 59, 62, 65]], // Am7 Fmaj7 Cmaj7 G7
    [[50, 53, 57, 60], [55, 59, 62, 65], [48, 52, 55, 59], [57, 60, 64, 67]], // Dm7 G7 Cmaj7 Am7
  ],
  upbeat: [
    [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60]], // C G Am F
    [[53, 57, 60], [60, 64, 67], [55, 59, 62], [57, 60, 64]], // F C G Am
  ],
  hiphop: [
    [[50, 53, 57], [46, 50, 53], [53, 57, 60], [48, 52, 55]], // Dm Bb F C
    [[57, 60, 64], [53, 57, 60], [50, 53, 57], [52, 55, 59]], // Am F Dm Em
  ],
  cinematic: [
    [[50, 53, 57], [46, 50, 53], [53, 57, 60], [48, 52, 55]], // Dm Bb F C
    [[45, 48, 52], [53, 57, 60], [48, 52, 55], [55, 59, 62]], // Am F C G
  ],
};

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

function rng(seed: number) {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export interface GeneratedMusic {
  samples: Float32Array[]; // [left, right]
  sampleRate: number;
  bpm: number;
  analysis: Omit<BeatAnalysis, 'energy'>;
}

/** Render a track of about `seconds` (rounded to whole bars, ending on a bar line). */
export async function generateMusic(style: MusicStyle, seconds: number, seed = 1): Promise<GeneratedMusic> {
  const def = MUSIC_STYLES.find((s) => s.id === style)!;
  const rand = rng(seed * 7919 + style.length);
  const bpm = def.bpm;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const bars = Math.max(4, Math.round(seconds / bar));
  const sr = 44100;
  const tail = 1.5;
  const length = Math.ceil((bars * bar + tail) * sr);
  const ctx = new OfflineAudioContext(2, length, sr);

  const master = ctx.createGain();
  master.gain.value = 0.8;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 3;
  master.connect(comp).connect(ctx.destination);

  // Simple stereo "room": a short delay on one side for width.
  const widen = ctx.createDelay();
  widen.delayTime.value = 0.012;
  const widenGain = ctx.createGain();
  widenGain.gain.value = 0.35;
  const merger = ctx.createChannelMerger(2);
  widen.connect(widenGain).connect(merger, 0, 1);
  merger.connect(master);
  const wet = (node: AudioNode) => node.connect(widen);

  const noise = ctx.createBuffer(1, sr, sr);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  const env = (g: GainNode, t: number, peak: number, attack: number, decay: number) => {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  };

  const kick = (t: number, level = 1) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.13);
    env(g, t, level, 0.003, 0.38);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + 0.45);
  };
  const noiseHit = (t: number, type: BiquadFilterType, freq: number, level: number, decay: number, q = 0.8) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    env(g, t, level, 0.002, decay);
    src.connect(f).connect(g).connect(master);
    wet(g);
    src.start(t, rand() * 0.5);
    src.stop(t + decay + 0.05);
  };
  const snare = (t: number, level = 0.5) => {
    noiseHit(t, 'bandpass', 1900, level, 0.2);
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = 185;
    const g = ctx.createGain();
    env(g, t, level * 0.6, 0.002, 0.09);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + 0.15);
  };
  const clap = (t: number, level = 0.45) => {
    for (const d of [0, 0.012, 0.024]) noiseHit(t + d, 'bandpass', 1200, level, d === 0.024 ? 0.18 : 0.02, 1.2);
  };
  const hat = (t: number, level = 0.12, open = false) => noiseHit(t, 'highpass', 7500, level, open ? 0.28 : 0.045, 0.7);

  const bass = (t: number, midi: number, dur: number, kind: 'saw' | 'sub', level = 0.32) => {
    const o = ctx.createOscillator();
    o.type = kind === 'saw' ? 'sawtooth' : 'sine';
    o.frequency.value = hz(midi);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = kind === 'saw' ? 420 : 900;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + 0.01);
    g.gain.setValueAtTime(level, t + dur * 0.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g).connect(master);
    o.start(t);
    o.stop(t + dur + 0.02);
  };
  const pad = (t: number, notes: number[], dur: number, level: number, bright: number) => {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(bright * 0.6, t);
    f.frequency.linearRampToValueAtTime(bright, t + dur * 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + Math.min(0.6, dur * 0.3));
    g.gain.setValueAtTime(level, t + dur * 0.85);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.25);
    f.connect(g).connect(master);
    wet(g);
    for (const n of notes) {
      for (const detune of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = hz(n);
        o.detune.value = detune;
        o.connect(f);
        o.start(t);
        o.stop(t + dur + 0.3);
      }
    }
  };
  const pluck = (t: number, notes: number[], level = 0.07, type: OscillatorType = 'triangle') => {
    for (const n of notes) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz(n + 12);
      const g = ctx.createGain();
      env(g, t, level, 0.004, 0.32);
      o.connect(g).connect(master);
      wet(g);
      o.start(t);
      o.stop(t + 0.4);
    }
  };

  const progs = PROGRESSIONS[style];
  const prog = progs[Math.floor(rand() * progs.length)];
  const beats: number[] = [];
  const downbeats: number[] = [];
  const intro = style === 'cinematic' ? 2 : 1; // bars without drums
  const breakEvery = 8;

  for (let b = 0; b < bars; b++) {
    const t0 = b * bar;
    const chord = prog[b % prog.length];
    const root = chord[0] - 24;
    const drums = b >= intro && !(b % breakEvery === breakEvery - 1 && b < bars - 1 && style !== 'upbeat');
    const last = b === bars - 1;
    for (let k = 0; k < 4; k++) beats.push(Math.round((t0 + k * beat) * 1000) / 1000);
    downbeats.push(Math.round(t0 * 1000) / 1000);

    switch (style) {
      case 'chill': {
        pad(t0, chord, bar, 0.035, 1400);
        const swing = beat * 0.08;
        if (drums) {
          kick(t0, 0.8);
          kick(t0 + beat * 2.5, 0.65);
          snare(t0 + beat, 0.28);
          snare(t0 + beat * 3, 0.28);
          for (let e = 0; e < 8; e++) hat(t0 + e * (beat / 2) + (e % 2 ? swing : 0), e % 2 ? 0.05 : 0.08);
        }
        bass(t0, root, beat * 1.8, 'sub', 0.35);
        bass(t0 + beat * 2.5, root, beat * 1.3, 'sub', 0.3);
        if (rand() > 0.4) pluck(t0 + beat * (1.5 + Math.floor(rand() * 2)), [chord[1 + Math.floor(rand() * (chord.length - 1))]], 0.06, 'sine');
        break;
      }
      case 'upbeat': {
        if (drums) {
          for (let k = 0; k < 4; k++) kick(t0 + k * beat, 0.9);
          clap(t0 + beat, 0.4);
          clap(t0 + beat * 3, 0.4);
          for (let k = 0; k < 4; k++) hat(t0 + k * beat + beat / 2, 0.1, k === 3);
        }
        for (let e = 0; e < 8; e++) pluck(t0 + e * (beat / 2), chord, e % 2 ? 0.035 : 0.05);
        for (let k = 0; k < 4; k++) bass(t0 + k * beat + beat / 2, root, beat * 0.45, 'saw', 0.28);
        pad(t0, chord, bar, 0.018, 2600);
        break;
      }
      case 'hiphop': {
        if (drums) {
          kick(t0, 1);
          kick(t0 + beat * 1.75, 0.8);
          kick(t0 + beat * 2.5, 0.85);
          snare(t0 + beat, 0.45);
          snare(t0 + beat * 3, 0.45);
          for (let s = 0; s < 16; s++) if (s % 2 === 0 || rand() > 0.6) hat(t0 + s * (beat / 4), s % 4 === 0 ? 0.1 : 0.06);
        }
        bass(t0, root, beat * 1.6, 'sub', 0.45);
        bass(t0 + beat * 2.5, root + (rand() > 0.5 ? 0 : 7), beat * 1.4, 'sub', 0.4);
        pad(t0, chord, bar, 0.022, 900);
        if (b % 2 === 0) pluck(t0 + beat * 3.5, [chord[chord.length - 1] + 12], 0.05, 'square');
        break;
      }
      case 'cinematic': {
        pad(t0, [...chord, chord[0] + 12], bar, 0.045, 1800);
        bass(t0, root, bar * 0.95, 'saw', 0.22);
        if (drums) {
          kick(t0, 1);
          noiseHit(t0, 'lowpass', 200, 0.5, 0.9);
          if (b % 2 === 1) {
            kick(t0 + beat * 2, 0.7);
            kick(t0 + beat * 3.5, 0.6);
          }
          if (b % 4 === 3) for (let s = 0; s < 4; s++) snare(t0 + beat * 3 + s * (beat / 4), 0.15 + s * 0.08);
        }
        for (let k = 0; k < 4; k++) pluck(t0 + k * beat, [chord[k % chord.length] + 12], 0.03, 'sine');
        break;
      }
    }
    if (last) {
      // Final hit + ring out.
      kick(t0 + bar, 0.8);
      pad(t0 + bar, chord, 1.2, 0.03, 1200);
    }
  }

  const rendered = await ctx.startRendering();
  const left = rendered.getChannelData(0);
  const right = rendered.getChannelData(1);
  let peak = 0;
  for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const norm = peak > 0 ? 0.89 / peak : 1;
  for (let i = 0; i < left.length; i++) {
    left[i] *= norm;
    right[i] *= norm;
  }
  return {
    samples: [left, right],
    sampleRate: sr,
    bpm,
    analysis: {
      bpm,
      beats,
      downbeats,
      onsets: beats.map((t) => ({ time: t, strength: downbeats.includes(t) ? 1 : 0.6 })),
    },
  };
}

/** Encode PCM channels as a 16-bit WAV file. */
export function encodeWav(channels: Float32Array[], sampleRate: number): ArrayBuffer {
  const nCh = channels.length;
  const n = channels[0]?.length ?? 0;
  const bytes = 44 + n * nCh * 2;
  const buf = new ArrayBuffer(bytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, bytes - 8, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, nCh, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * nCh * 2, true);
  v.setUint16(32, nCh * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * nCh * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nCh; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return buf;
}
