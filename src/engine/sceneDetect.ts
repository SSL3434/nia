/**
 * Scene edit detection: samples frames of a video, compares colour histograms to
 * find hard cuts, and records a motion score per sample for "best moments" picking.
 */
export interface SceneResult {
  cuts: number[];
  motion: number[];
  rate: number;
}

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      video.removeEventListener('seeked', done);
      resolve();
    };
    video.addEventListener('seeked', done);
    video.currentTime = t;
    setTimeout(done, 1500); // never hang on a bad seek
  });
}

export async function detectScenes(
  url: string,
  duration: number,
  onProgress?: (p: number) => void,
  opts: { rate?: number; sensitivity?: number } = {},
): Promise<SceneResult> {
  const rate = opts.rate ?? (duration > 120 ? 2 : 4);
  const sensitivity = opts.sensitivity ?? 0.5; // 0..1, higher = more cuts
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.src = url;
  video.crossOrigin = 'anonymous';
  await new Promise<void>((res, rej) => {
    video.onloadeddata = () => res();
    video.onerror = () => rej(new Error('Could not load video for scene detection'));
  });
  const W = 48;
  const H = 27;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

  const BINS = 8;
  const histAt = async (t: number) => {
    await seek(video, t);
    ctx.drawImage(video, 0, 0, W, H);
    const pix = ctx.getImageData(0, 0, W, H).data;
    const hist = new Float32Array(BINS * 3);
    for (let p = 0; p < pix.length; p += 4) {
      hist[(pix[p] * BINS) >> 8]++;
      hist[BINS + ((pix[p + 1] * BINS) >> 8)]++;
      hist[2 * BINS + ((pix[p + 2] * BINS) >> 8)]++;
    }
    for (let k = 0; k < hist.length; k++) hist[k] /= W * H;
    return hist;
  };
  const dist = (a: Float32Array, b: Float32Array) => {
    let d = 0;
    for (let k = 0; k < a.length; k++) d += Math.abs(a[k] - b[k]);
    return d;
  };
  let prevHist: Float32Array | null = null;
  let prevPix: Uint8ClampedArray | null = null;
  const histDiff: number[] = [];
  const motion: number[] = [];
  const steps = Math.max(1, Math.floor(duration * rate));
  for (let i = 0; i < steps; i++) {
    const t = Math.min(duration - 0.05, i / rate);
    await seek(video, t);
    ctx.drawImage(video, 0, 0, W, H);
    const pix = ctx.getImageData(0, 0, W, H).data;
    const hist = new Float32Array(BINS * 3);
    for (let p = 0; p < pix.length; p += 4) {
      hist[(pix[p] * BINS) >> 8]++;
      hist[BINS + ((pix[p + 1] * BINS) >> 8)]++;
      hist[2 * BINS + ((pix[p + 2] * BINS) >> 8)]++;
    }
    const total = W * H;
    for (let k = 0; k < hist.length; k++) hist[k] /= total;
    let hd = 0;
    let md = 0;
    if (prevHist && prevPix) {
      for (let k = 0; k < hist.length; k++) hd += Math.abs(hist[k] - prevHist[k]);
      hd /= 6; // max possible = 6 (3 channels × 2)
      for (let p = 0; p < pix.length; p += 4) md += Math.abs(pix[p] - prevPix[p]) + Math.abs(pix[p + 1] - prevPix[p + 1]);
      md /= total * 2 * 255;
    }
    histDiff.push(hd);
    motion.push(md);
    prevHist = hist;
    prevPix = new Uint8ClampedArray(pix);
    onProgress?.((i + 1) / steps);
  }

  // Adaptive threshold: a cut is a spike well above the local median.
  const cuts: number[] = [];
  const thresholdBase = 0.35 - sensitivity * 0.25;
  for (let i = 1; i < histDiff.length; i++) {
    const win = histDiff.slice(Math.max(1, i - 6), Math.min(histDiff.length, i + 7)).sort((a, b) => a - b);
    const median = win[Math.floor(win.length / 2)] ?? 0;
    if (histDiff[i] > thresholdBase && histDiff[i] > median * 2.5 && histDiff[i] >= (histDiff[i - 1] ?? 0) && histDiff[i] >= (histDiff[i + 1] ?? 0)) {
      // The cut happened between samples i-1 and i: bisect to frame accuracy.
      let lo = (i - 1) / rate;
      let hi = Math.min(duration - 0.05, i / rate);
      const a = await histAt(lo);
      const b = await histAt(hi);
      for (let iter = 0; iter < 5 && hi - lo > 1 / 60; iter++) {
        const mid = (lo + hi) / 2;
        const m = await histAt(mid);
        if (dist(m, a) < dist(m, b)) lo = mid;
        else hi = mid;
      }
      const t = Math.round(hi * 30) / 30;
      if (!cuts.length || t - cuts[cuts.length - 1] > 0.5) cuts.push(Math.round(t * 1000) / 1000);
    }
  }
  video.removeAttribute('src');
  video.load();
  const mMax = Math.max(1e-6, ...motion);
  return { cuts, motion: motion.map((m) => m / mMax), rate };
}
