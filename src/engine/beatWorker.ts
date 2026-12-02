import { analyseBeats, type BeatOptions } from './beatDetect';

self.onmessage = (e: MessageEvent<{ id: number; samples: Float32Array; sampleRate: number; opts: BeatOptions }>) => {
  const { id, samples, sampleRate, opts } = e.data;
  try {
    const result = analyseBeats(samples, sampleRate, opts);
    (self as unknown as Worker).postMessage({ id, result });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) });
  }
};
