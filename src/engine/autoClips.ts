/**
 * Auto Clips: find the best short moments in a long video and plan them as social clips.
 * Pure functions (no DOM) so the scoring is unit-testable.
 *
 * Signals (all optional except duration/energy):
 *  - audio loudness envelope (energy) and its peaks ("excitement")
 *  - speech ranges (from silence detection) → clean cut points in pauses
 *  - transcript words → sentence boundaries + hook detection
 *  - scene cuts and motion (from scene detection) → pacing / action
 *  - horizontal motion focus → where to crop for vertical reframing
 */

export interface Word {
  text: string;
  start: number;
  end: number;
}

export interface ClipAnalysis {
  duration: number;
  /** Loudness at 10 Hz, 0..1. */
  energy: number[];
  /** Ranges (seconds) that contain speech / sound. */
  speech: [number, number][];
  scenes: number[];
  motion?: number[];
  motionRate?: number;
  /** Horizontal centre of motion (0..1) per motion sample. */
  focus?: number[];
  words?: Word[];
}

export interface ClipSuggestion {
  id: string;
  start: number;
  end: number;
  /** 0..99, relative to the other moments in the same video. */
  score: number;
  reasons: string[];
  title: string;
  text: string;
}

export interface FindOptions {
  targetLen: number;
  count: number;
}

const HOOK_WORDS = /\b(you|your|how|why|what|secret|never|best|worst|crazy|insane|wow|stop|wait|look|watch|this is|here's|imagine|biggest|first|mistake|truth|actually)\b/i;

function percentile(values: number[], p: number) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

function prefix(values: number[]) {
  const out = new Float64Array(values.length + 1);
  for (let i = 0; i < values.length; i++) out[i + 1] = out[i] + values[i];
  return out;
}

/** Mean of a uniformly sampled series over [a,b) seconds using a prefix-sum array. */
function meanOver(pre: Float64Array, rate: number, a: number, b: number) {
  const n = pre.length - 1;
  if (n <= 0) return 0;
  const i = Math.max(0, Math.min(n, Math.floor(a * rate)));
  const j = Math.max(i + 1, Math.min(n, Math.ceil(b * rate)));
  return (pre[j] - pre[i]) / (j - i);
}

interface Boundary {
  t: number;
  quality: number; // 1 = perfect cut point (sentence end / pause), 0 = arbitrary
}

function boundaries(a: ClipAnalysis, targetLen: number): Boundary[] {
  const list: Boundary[] = [
    { t: 0, quality: 1 },
    { t: a.duration, quality: 1 },
  ];
  // Pauses between speech.
  for (let i = 0; i + 1 < a.speech.length; i++) {
    const gapA = a.speech[i][1];
    const gapB = a.speech[i + 1][0];
    if (gapB - gapA >= 0.2) list.push({ t: (gapA + gapB) / 2, quality: 0.9 });
  }
  if (a.speech.length) {
    list.push({ t: Math.max(0, a.speech[0][0] - 0.1), quality: 0.9 });
    list.push({ t: Math.min(a.duration, a.speech[a.speech.length - 1][1] + 0.1), quality: 0.9 });
  }
  // Sentence ends.
  const words = a.words ?? [];
  for (let i = 0; i < words.length; i++) {
    if (/[.!?…]["')\]]?$/.test(words[i].text.trim())) {
      const next = words[i + 1]?.start ?? words[i].end + 0.3;
      list.push({ t: Math.min(next, words[i].end + 0.15), quality: 1 });
    }
  }
  for (const s of a.scenes) list.push({ t: s, quality: 0.75 });
  // Sparse material: add a soft grid so we can still produce clips.
  const wanted = (a.duration / Math.max(1, targetLen)) * 6;
  if (list.length < wanted) for (let t = 1; t < a.duration; t += 1) list.push({ t, quality: 0.2 });

  list.sort((x, y) => x.t - y.t);
  const merged: Boundary[] = [];
  for (const b of list) {
    const last = merged[merged.length - 1];
    if (last && b.t - last.t < 0.25) {
      if (b.quality > last.quality) merged[merged.length - 1] = b;
    } else merged.push(b);
  }
  return merged;
}

/** Find the best non-overlapping moments. */
export function findClipCandidates(a: ClipAnalysis, opts: FindOptions, makeId: () => string): ClipSuggestion[] {
  const minLen = Math.max(5, opts.targetLen * 0.5);
  const maxLen = opts.targetLen * 1.5;
  if (a.duration <= 0) return [];
  if (a.duration <= minLen) {
    return [{ id: makeId(), start: 0, end: a.duration, score: 50, reasons: ['Whole video'], title: titleFor(a, 0, a.duration), text: textFor(a, 0, a.duration) }];
  }

  const ER = 10;
  const energy = a.energy.length ? a.energy : [0];
  const p75 = percentile(energy, 0.75);
  const p95 = Math.max(1e-6, percentile(energy, 0.95));
  const ePre = prefix(energy.map((e) => Math.min(1, e / p95)));
  const peakPre = prefix(energy.map((e) => (e > p75 ? 1 : 0)));
  const speechInd = new Array(Math.ceil(a.duration * ER)).fill(0);
  for (const [s, e] of a.speech) for (let i = Math.floor(s * ER); i < Math.min(speechInd.length, Math.ceil(e * ER)); i++) speechInd[i] = 1;
  const sPre = prefix(speechInd);
  const mRate = a.motionRate ?? 1;
  const motion = a.motion ?? [];
  const mP95 = Math.max(1e-6, percentile(motion, 0.95));
  const mPre = prefix(motion.map((m) => Math.min(1, m / mP95)));
  const words = a.words ?? [];

  const bs = boundaries(a, opts.targetLen);
  interface Win {
    start: number;
    end: number;
    raw: number;
    parts: Record<string, number>;
  }
  const wins: Win[] = [];
  for (let i = 0; i < bs.length; i++) {
    for (let j = i + 1; j < bs.length; j++) {
      const len = bs[j].t - bs[i].t;
      if (len < minLen) continue;
      if (len > maxLen) break;
      const s = bs[i].t;
      const e = bs[j].t;
      const loud = meanOver(ePre, ER, s, e);
      const excite = meanOver(peakPre, ER, s, e);
      const speech = meanOver(sPre, ER, s, e);
      const action = motion.length ? meanOver(mPre, mRate, s, e) : 0;
      const cuts = a.scenes.filter((c) => c > s && c < e).length;
      const pace = Math.min(1, (cuts / len) * 4); // ~1 cut every 4 s = max
      let hook = 0;
      if (words.length) {
        const opening = words.filter((w) => w.start >= s && w.start < s + 3.5).map((w) => w.text).join(' ');
        if (/\?/.test(opening)) hook += 0.6;
        if (HOOK_WORDS.test(opening)) hook += 0.5;
        if (/!/.test(opening)) hook += 0.3;
        hook = Math.min(1, hook);
      }
      // Ending cleanly matters: strong boundary at both ends.
      const clean = (bs[i].quality + bs[j].quality) / 2;
      const lengthFit = 1 - Math.min(1, Math.abs(len - opts.targetLen) / opts.targetLen);
      const parts = { loud, excite, speech, action, pace, hook, clean, lengthFit };
      const raw =
        0.22 * loud + 0.22 * excite + 0.12 * speech + 0.18 * action + 0.08 * pace + 0.14 * hook + 0.1 * clean + 0.08 * lengthFit;
      wins.push({ start: s, end: e, raw, parts });
    }
  }
  if (!wins.length) return [];

  wins.sort((x, y) => y.raw - x.raw);
  const picked: Win[] = [];
  for (const w of wins) {
    if (picked.length >= opts.count) break;
    if (picked.some((p) => w.start < p.end - 0.05 && w.end > p.start + 0.05)) continue;
    picked.push(w);
  }

  // Display score: relative to the typical window in this video.
  const median = wins[Math.floor(wins.length / 2)].raw;
  const best = wins[0].raw;
  const avg = (k: string) => wins.reduce((s, w) => s + w.parts[k], 0) / wins.length;
  const avgs = Object.fromEntries(['loud', 'excite', 'speech', 'action', 'pace', 'hook'].map((k) => [k, avg(k)]));
  const LABELS: Record<string, string> = {
    loud: 'Loud & energetic',
    excite: 'Big reactions',
    speech: 'Clear talking',
    action: 'Lots of action',
    pace: 'Fast pacing',
    hook: 'Strong hook',
  };

  return picked
    .sort((x, y) => y.raw - x.raw)
    .map((w) => {
      const rel = best > median ? (w.raw - median) / (best - median) : 1;
      const reasons = Object.keys(LABELS)
        .filter((k) => w.parts[k] > 0.15 && w.parts[k] > avgs[k] * 1.15)
        .sort((x, y) => w.parts[y] - avgs[y] - (w.parts[x] - avgs[x]))
        .slice(0, 3)
        .map((k) => LABELS[k]);
      return {
        id: makeId(),
        start: Math.round(w.start * 100) / 100,
        end: Math.round(w.end * 100) / 100,
        score: Math.max(1, Math.min(99, Math.round(60 + 39 * rel))),
        reasons: reasons.length ? reasons : ['Good moment'],
        title: titleFor(a, w.start, w.end),
        text: textFor(a, w.start, w.end),
      };
    });
}

function textFor(a: ClipAnalysis, s: number, e: number) {
  return (a.words ?? [])
    .filter((w) => w.start >= s - 0.05 && w.end <= e + 0.2)
    .map((w) => w.text.trim())
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleFor(a: ClipAnalysis, s: number, e: number) {
  const text = textFor(a, s, e);
  if (text) {
    const first = text.split(/(?<=[.!?])\s/)[0];
    return first.length > 64 ? first.slice(0, 61).trimEnd() + '…' : first;
  }
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `Moment at ${m}:${sec.toString().padStart(2, '0')} (${Math.round(e - s)}s)`;
}

export interface PlannedPiece {
  in: number;
  duration: number;
  focusX: number;
}

export interface PlannedClip {
  pieces: PlannedPiece[];
  /** Transcript words remapped onto the clip's own timeline (starting at 0). */
  words: Word[];
  /** Speech ranges remapped onto the clip's timeline (for ducking music under voices). */
  speech: [number, number][];
  duration: number;
}

/**
 * Turn a suggestion into timeline pieces: optionally drop pauses (jump cuts), split at shot changes
 * so each shot can be reframed separately, and remap the transcript onto the new timeline.
 */
export function planClip(a: ClipAnalysis, sugg: ClipSuggestion, opts: { removeSilence: boolean }): PlannedClip {
  // Don't open (or close) on a sliver of the neighbouring shot: snap to a shot change within 0.6 s.
  const SNAP = 0.6;
  const headCut = a.scenes.find((c) => c > sugg.start && c <= sugg.start + SNAP);
  const tailCut = [...a.scenes].reverse().find((c) => c < sugg.end && c >= sugg.end - SNAP);
  const s = { ...sugg, start: headCut ?? sugg.start, end: tailCut ?? sugg.end };
  let keep: [number, number][] = [[s.start, s.end]];
  if (opts.removeSilence && a.speech.length) {
    const k = a.speech
      .map(([x, y]) => [Math.max(x, s.start), Math.min(y, s.end)] as [number, number])
      .filter(([x, y]) => y - x >= 0.3);
    if (k.length && k.reduce((t, [x, y]) => t + (y - x), 0) > (s.end - s.start) * 0.35) keep = k;
  }

  const focusAt = (x: number, y: number) => {
    const f = a.focus;
    const r = a.motionRate ?? 1;
    if (!f?.length) return 0.5;
    let sum = 0;
    let n = 0;
    for (let i = Math.floor(x * r); i <= Math.min(f.length - 1, Math.ceil(y * r)); i++) {
      sum += f[i];
      n++;
    }
    return n ? sum / n : 0.5;
  };

  const pieces: PlannedPiece[] = [];
  const words: Word[] = [];
  const speech: [number, number][] = [];
  let tl = 0;
  for (const [x, y] of keep) {
    for (const [p, q] of a.speech) {
      const lo = Math.max(p, x);
      const hi = Math.min(q, y);
      if (hi - lo > 0.05) speech.push([tl + lo - x, tl + hi - x]);
    }
    const cuts = [x, ...a.scenes.filter((c) => c > x + 0.3 && c < y - 0.3), y];
    for (let i = 0; i + 1 < cuts.length; i++) {
      pieces.push({ in: cuts[i], duration: cuts[i + 1] - cuts[i], focusX: focusAt(cuts[i], cuts[i + 1]) });
    }
    for (const w of a.words ?? []) {
      if (w.start >= x - 0.02 && w.start < y) {
        words.push({ text: w.text, start: tl + (w.start - x), end: tl + Math.min(y, w.end) - x });
      }
    }
    tl += y - x;
  }
  return { pieces, words, speech, duration: tl };
}

/**
 * Crop a source into a differently shaped frame (e.g. 16:9 → 9:16), keeping `focusX` centred.
 * Returns clip effects values in the compositor's units (posX is in 1920-wide reference pixels).
 */
export function reframe(srcW: number, srcH: number, seqW: number, seqH: number, focusX: number): { scale: number; posX: number } {
  if (!srcW || !srcH) return { scale: 1, posX: 0 };
  const fit = Math.min(seqW / srcW, seqH / srcH);
  const imgW = srcW * fit;
  const imgH = srcH * fit;
  const scale = Math.max(seqW / imgW, seqH / imgH); // cover the frame
  const scaledW = imgW * scale;
  const maxShift = Math.max(0, (scaledW - seqW) / 2);
  const dx = Math.max(-maxShift, Math.min(maxShift, -(focusX - 0.5) * scaledW));
  return { scale: Math.round(scale * 10000) / 10000, posX: Math.round(dx * (1920 / seqW) * 10) / 10 || 0 };
}

/** Loudness envelope at `hz`, normalised 0..1. */
export function computeEnergy(samples: Float32Array, sampleRate: number, hz = 10): number[] {
  const win = Math.max(1, Math.floor(sampleRate / hz));
  const out: number[] = [];
  let max = 0;
  for (let i = 0; i < samples.length; i += win) {
    let s = 0;
    const end = Math.min(samples.length, i + win);
    for (let k = i; k < end; k++) s += samples[k] * samples[k];
    const rms = Math.sqrt(s / Math.max(1, end - i));
    out.push(rms);
    if (rms > max) max = rms;
  }
  return out.map((v) => (max > 0 ? Math.round((v / max) * 1000) / 1000 : 0));
}
