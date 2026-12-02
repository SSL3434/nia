import { PEAKS_PER_SECOND } from '../types';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let analyserL: AnalyserNode | null = null;
let analyserR: AnalyserNode | null = null;
let recordDest: MediaStreamAudioDestinationNode | null = null;

/** Shared playback graph: sources -> master -> (speakers, meters, recorder). */
export function getAudio() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    master = ctx.createGain();
    const splitter = ctx.createChannelSplitter(2);
    analyserL = ctx.createAnalyser();
    analyserR = ctx.createAnalyser();
    analyserL.fftSize = analyserR.fftSize = 1024;
    master.connect(ctx.destination);
    master.connect(splitter);
    splitter.connect(analyserL, 0);
    splitter.connect(analyserR, 1);
    recordDest = ctx.createMediaStreamDestination();
    master.connect(recordDest);
  }
  return { ctx, master: master!, analyserL: analyserL!, analyserR: analyserR!, recordDest: recordDest! };
}

export function hasAudioContext() {
  return ctx !== null;
}

const decodeCache = new Map<string, Promise<Float32Array>>();

/** Decode any media URL to mono PCM at the given sample rate (cached). */
export function decodeToMono(url: string, sampleRate: number): Promise<Float32Array> {
  const key = `${url}@${sampleRate}`;
  let p = decodeCache.get(key);
  if (!p) {
    p = (async () => {
      const buf = await (await fetch(url)).arrayBuffer();
      const tmp = new OfflineAudioContext(1, 1, 44100);
      const decoded = await tmp.decodeAudioData(buf);
      const length = Math.max(1, Math.ceil(decoded.duration * sampleRate));
      const off = new OfflineAudioContext(1, length, sampleRate);
      const src = off.createBufferSource();
      src.buffer = decoded;
      src.connect(off.destination);
      src.start();
      const rendered = await off.startRendering();
      return rendered.getChannelData(0);
    })();
    decodeCache.set(key, p);
    p.catch(() => decodeCache.delete(key));
  }
  return p;
}

export function computePeaks(samples: Float32Array, sampleRate: number): number[] {
  const step = Math.max(1, Math.floor(sampleRate / PEAKS_PER_SECOND));
  const peaks: number[] = [];
  let max = 0;
  for (let i = 0; i < samples.length; i += step) {
    let m = 0;
    const end = Math.min(samples.length, i + step);
    for (let k = i; k < end; k++) {
      const v = Math.abs(samples[k]);
      if (v > m) m = v;
    }
    peaks.push(m);
    if (m > max) max = m;
  }
  const norm = max > 0 ? 1 / max : 1;
  return peaks.map((p) => Math.round(p * norm * 1000) / 1000);
}
