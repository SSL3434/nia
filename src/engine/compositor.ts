/**
 * Frame compositor: given the project and a time, draws the program frame to a canvas.
 * Shared by the Program monitor and the exporter.
 */
import type { Caption, CaptionStyle, Clip, MediaItem, Marker, ProjectState, Track, TransitionType } from '../types';

export interface Layer {
  clip: Clip;
  srcTime: number;
}

export interface TrackLayers {
  track: Track;
  /** Single clip, or the two sides of a transition. */
  main: Layer | null;
  from?: Layer | null;
  to?: Layer | null;
  transition?: { type: TransitionType; progress: number };
}

const ADJ = 0.05; // tolerance for "adjacent" clips

export function srcTimeFor(clip: Clip, t: number, media?: MediaItem): number {
  const raw = clip.in + (t - clip.start) * clip.speed;
  const max = media && media.kind !== 'image' ? Math.max(0, media.duration - 0.04) : Infinity;
  return Math.max(0, Math.min(max, raw));
}

/** Compute what is visible/audible on each track at time t (including transition overlaps). */
export function resolveTracks(state: Pick<ProjectState, 'tracks' | 'clips' | 'media'>, t: number, kind?: Track['kind']): TrackLayers[] {
  const mediaById = new Map(state.media.map((m) => [m.id, m]));
  const out: TrackLayers[] = [];
  for (const track of state.tracks) {
    if (kind && track.kind !== kind) continue;
    const clips = state.clips.filter((c) => c.trackId === track.id).sort((a, b) => a.start - b.start);
    const layer = (c: Clip | undefined | null): Layer | null =>
      c ? { clip: c, srcTime: srcTimeFor(c, t, mediaById.get(c.mediaId)) } : null;

    // Transition window takes precedence.
    const tr = clips.find((c) => {
      if (!c.transitionIn) return false;
      const h = c.transitionIn.duration / 2;
      return t >= c.start - h && t < c.start + h;
    });
    if (tr && tr.transitionIn && track.kind === 'video') {
      const prev = clips.find((c) => c !== tr && Math.abs(c.start + c.duration - tr.start) < ADJ) ?? null;
      const d = tr.transitionIn.duration;
      const progress = Math.min(1, Math.max(0, (t - (tr.start - d / 2)) / d));
      out.push({
        track,
        main: null,
        from: layer(prev),
        to: layer(tr),
        transition: { type: tr.transitionIn.type, progress },
      });
      continue;
    }
    if (tr && tr.transitionIn && track.kind === 'audio') {
      // Audio: constant-power crossfade handled by the player via both layers.
      const prev = clips.find((c) => c !== tr && Math.abs(c.start + c.duration - tr.start) < ADJ) ?? null;
      const d = tr.transitionIn.duration;
      out.push({ track, main: null, from: layer(prev), to: layer(tr), transition: { type: 'crossDissolve', progress: Math.min(1, Math.max(0, (t - (tr.start - d / 2)) / d)) } });
      continue;
    }
    const cur = clips.find((c) => t >= c.start && t < c.start + c.duration);
    out.push({ track, main: layer(cur) });
  }
  return out;
}

/** All clips that need a playing media element at time t (with their source time). */
export function activeLayers(state: Pick<ProjectState, 'tracks' | 'clips' | 'media'>, t: number): Layer[] {
  const res: Layer[] = [];
  for (const tl of resolveTracks(state, t)) {
    for (const l of [tl.main, tl.from, tl.to]) if (l) res.push(l);
  }
  return res;
}

export type VisualSource = (clip: Clip) => { image: CanvasImageSource; width: number; height: number } | null;

interface DrawExtra {
  scale?: number;
  dx?: number;
  dy?: number;
  rot?: number;
  alpha?: number;
  blur?: number;
}

function drawClip(ctx: CanvasRenderingContext2D, clip: Clip, src: ReturnType<VisualSource>, W: number, H: number, x: DrawExtra = {}) {
  if (!src || !src.width || !src.height) return;
  const e = clip.effects;
  const fit = Math.min(W / src.width, H / src.height);
  const w = src.width * fit;
  const h = src.height * fit;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, e.opacity * (x.alpha ?? 1)));
  ctx.translate(W / 2 + e.posX * (W / 1920) + (x.dx ?? 0), H / 2 + e.posY * (H / 1080) + (x.dy ?? 0));
  ctx.rotate(((e.rotation + (x.rot ?? 0)) * Math.PI) / 180);
  const s = e.scale * (x.scale ?? 1);
  ctx.scale(s, s);
  const filters: string[] = [];
  if (e.brightness !== 1) filters.push(`brightness(${e.brightness})`);
  if (e.contrast !== 1) filters.push(`contrast(${e.contrast})`);
  if (e.saturation !== 1) filters.push(`saturate(${e.saturation})`);
  const blur = e.blur + (x.blur ?? 0);
  if (blur > 0.1) filters.push(`blur(${blur * (W / 1920)}px)`);
  ctx.filter = filters.length ? filters.join(' ') : 'none';
  ctx.drawImage(src.image, -w / 2, -h / 2, w, h);
  ctx.restore();
}

const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const easeOut = (p: number) => 1 - Math.pow(1 - p, 3);
const easeIn = (p: number) => p * p * p;

let scratch: HTMLCanvasElement | null = null;
function getScratch(W: number, H: number) {
  if (!scratch) scratch = document.createElement('canvas');
  if (scratch.width !== W || scratch.height !== H) {
    scratch.width = W;
    scratch.height = H;
  }
  return scratch;
}

function drawTransition(
  ctx: CanvasRenderingContext2D,
  tl: TrackLayers,
  getSrc: VisualSource,
  W: number,
  H: number,
) {
  const p = tl.transition!.progress;
  const from = tl.from ? (x: DrawExtra = {}) => drawClip(ctx, tl.from!.clip, getSrc(tl.from!.clip), W, H, x) : () => {};
  const to = tl.to ? (x: DrawExtra = {}) => drawClip(ctx, tl.to!.clip, getSrc(tl.to!.clip), W, H, x) : () => {};
  const overlay = (color: string, a: number) => {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, a));
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  };

  switch (tl.transition!.type) {
    case 'crossDissolve':
      from({ alpha: 1 - (tl.from ? 0 : p) });
      to({ alpha: p });
      break;
    case 'dipToBlack':
    case 'dipToWhite': {
      const c = tl.transition!.type === 'dipToBlack' ? '#000' : '#fff';
      if (p < 0.5) {
        from();
        overlay(c, p * 2);
      } else {
        to();
        overlay(c, (1 - p) * 2);
      }
      break;
    }
    case 'zoomPunch': {
      if (p < 0.5) {
        const q = easeIn(p * 2);
        from({ scale: 1 + q * 0.8, blur: q * 12 });
      } else {
        const q = easeOut((p - 0.5) * 2);
        to({ scale: 1.6 - q * 0.6, blur: (1 - q) * 12 });
      }
      overlay('#fff', Math.max(0, 0.35 - Math.abs(p - 0.5) * 1.4));
      break;
    }
    case 'slideLeft': {
      const q = easeInOut(p);
      from({ dx: -q * W });
      to({ dx: (1 - q) * W });
      break;
    }
    case 'slideUp': {
      const q = easeInOut(p);
      from({ dy: -q * H });
      to({ dy: (1 - q) * H });
      break;
    }
    case 'whipPan': {
      const q = easeInOut(p);
      const blur = Math.sin(p * Math.PI) * 30;
      for (let k = 0; k < 4; k++) {
        const off = (k - 1.5) * blur * (W / 1920) * 2;
        const a = k === 0 ? 1 : 0.35;
        from({ dx: -q * W + off, alpha: a });
        to({ dx: (1 - q) * W + off, alpha: a });
      }
      break;
    }
    case 'spin': {
      if (p < 0.5) {
        const q = easeIn(p * 2);
        from({ rot: q * 120, scale: 1 + q * 0.6, blur: q * 8 });
      } else {
        const q = easeOut((p - 0.5) * 2);
        to({ rot: -(1 - q) * 120, scale: 1.6 - q * 0.6, blur: (1 - q) * 8 });
      }
      break;
    }
    case 'glitch': {
      if (p < 0.5) from();
      else to();
      const strength = Math.sin(p * Math.PI);
      const sc = getScratch(W, H);
      const sctx = sc.getContext('2d')!;
      sctx.clearRect(0, 0, W, H);
      sctx.drawImage(ctx.canvas, 0, 0);
      let seed = Math.floor(p * 37) + 11;
      const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
      const bands = 10;
      for (let i = 0; i < bands; i++) {
        const y = rnd() * H;
        const h = (0.02 + rnd() * 0.08) * H;
        const dx = (rnd() - 0.5) * W * 0.15 * strength;
        ctx.drawImage(sc, 0, y, W, h, dx, y, W, h);
      }
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.5 * strength;
      ctx.filter = 'hue-rotate(90deg)';
      ctx.drawImage(sc, 12 * strength * (W / 1920), 0);
      ctx.restore();
      break;
    }
  }
}

function lastBefore(times: number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

export interface RenderOptions {
  beatTimes: number[];
  downbeatTimes: number[];
}

export function beatTimesFromMarkers(markers: Marker[]): RenderOptions {
  const beatTimes = markers.filter((m) => m.kind === 'beat' || m.kind === 'downbeat').map((m) => m.time).sort((a, b) => a - b);
  const downbeatTimes = markers.filter((m) => m.kind === 'downbeat').map((m) => m.time).sort((a, b) => a - b);
  return { beatTimes, downbeatTimes };
}

let layerCanvas: HTMLCanvasElement | null = null;

export function renderFrame(
  out: CanvasRenderingContext2D,
  state: ProjectState,
  t: number,
  getSrc: VisualSource,
  beats: RenderOptions,
) {
  const W = out.canvas.width;
  const H = out.canvas.height;
  if (!layerCanvas) layerCanvas = document.createElement('canvas');
  if (layerCanvas.width !== W || layerCanvas.height !== H) {
    layerCanvas.width = W;
    layerCanvas.height = H;
  }
  const ctx = layerCanvas.getContext('2d')!;
  ctx.fillStyle = state.sequence.background;
  ctx.fillRect(0, 0, W, H);

  // Bottom track (V1) first; higher video tracks composite on top.
  const layers = resolveTracks(state, t, 'video').filter((tl) => !tl.track.hidden);
  for (const tl of layers) {
    if (tl.transition) drawTransition(ctx, tl, getSrc, W, H);
    else if (tl.main) drawClip(ctx, tl.main.clip, getSrc(tl.main.clip), W, H);
  }

  // Beat-reactive FX applied to the whole picture.
  const fx = state.beatFx;
  let scale = 1;
  let dx = 0;
  let dy = 0;
  if (beats.beatTimes.length && (fx.zoomPulse > 0 || fx.shake > 0)) {
    const i = lastBefore(beats.beatTimes, t);
    if (i >= 0) {
      const env = Math.exp(-(t - beats.beatTimes[i]) / 0.11);
      scale = 1 + 0.09 * fx.zoomPulse * env;
      if (fx.shake > 0) {
        const a = (i * 2.399) % (Math.PI * 2);
        dx = Math.cos(a + t * 40) * 24 * fx.shake * env * (W / 1920);
        dy = Math.sin(a * 1.7 + t * 47) * 24 * fx.shake * env * (H / 1080);
      }
    }
  }
  out.save();
  out.fillStyle = '#000';
  out.fillRect(0, 0, W, H);
  out.translate(W / 2 + dx, H / 2 + dy);
  out.scale(scale, scale);
  out.drawImage(layerCanvas, -W / 2, -H / 2);
  out.restore();

  if (fx.flash > 0 && beats.downbeatTimes.length) {
    const i = lastBefore(beats.downbeatTimes, t);
    if (i >= 0) {
      const a = fx.flash * 0.7 * Math.exp(-(t - beats.downbeatTimes[i]) / 0.12);
      if (a > 0.01) {
        out.save();
        out.globalAlpha = a;
        out.fillStyle = '#fff';
        out.fillRect(0, 0, W, H);
        out.restore();
      }
    }
  }

  if (state.captionStyle.visible) {
    const cap = findCaption(state.captions, t);
    if (cap) drawCaption(out, cap, t, state.captionStyle, W, H);
  }
}

function findCaption(caps: Caption[], t: number): Caption | undefined {
  return caps.find((c) => t >= c.start && t < c.end);
}

/** Estimate per-word timings inside a caption (proportional to word length). */
export function wordTimings(cap: Caption): { word: string; start: number; end: number }[] {
  const words = cap.text.split(/\s+/).filter(Boolean);
  const weights = words.map((w) => w.length + 2);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const dur = cap.end - cap.start;
  let acc = cap.start;
  return words.map((word, i) => {
    const d = (weights[i] / total) * dur;
    const r = { word, start: acc, end: acc + d };
    acc += d;
    return r;
  });
}

function wrapWords(ctx: CanvasRenderingContext2D, words: string[], maxW: number): string[][] {
  const lines: string[][] = [[]];
  for (const w of words) {
    const line = lines[lines.length - 1];
    const test = [...line, w].join(' ');
    if (line.length && ctx.measureText(test).width > maxW) lines.push([w]);
    else line.push(w);
  }
  return lines;
}

export function drawCaption(ctx: CanvasRenderingContext2D, cap: Caption, t: number, st: CaptionStyle, W: number, H: number) {
  const k = H / 1080;
  const preset = st.preset;
  const size = st.fontSize * k * (preset === 'minimal' ? 0.7 : 1);
  const weight = preset === 'minimal' || preset === 'classic' ? 600 : 900;
  ctx.save();
  ctx.font = `${weight} ${size}px ${st.fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';

  const timings = wordTimings(cap);
  const words = timings.map((w) => (st.uppercase ? w.word.toUpperCase() : w.word));
  const lines = wrapWords(ctx, words, W * 0.84);
  const lineH = size * 1.2;
  const blockH = lines.length * lineH;
  const cy = st.position * H - blockH / 2 + lineH / 2;

  // Pop-in animation
  const age = t - cap.start;
  const pop = preset === 'boldPop' || preset === 'boxed' ? Math.min(1, 0.82 + easeOut(Math.min(1, age / 0.14)) * 0.18) : 1;
  ctx.translate(W / 2, st.position * H);
  ctx.scale(pop, pop);
  ctx.translate(-W / 2, -st.position * H);

  const activeWord = timings.findIndex((w) => t >= w.start && t < w.end);
  let wi = 0;
  lines.forEach((line, li) => {
    const space = ctx.measureText(' ').width;
    const widths = line.map((w) => ctx.measureText(w).width);
    const lineW = widths.reduce((a, b) => a + b, 0) + space * (line.length - 1);
    let x = W / 2 - lineW / 2;
    const y = cy + li * lineH;

    if (preset === 'classic' || (st.background && st.background !== 'transparent')) {
      ctx.fillStyle = st.background !== 'transparent' ? st.background : 'rgba(0,0,0,0.6)';
      const pad = size * 0.25;
      ctx.fillRect(x - pad, y - lineH / 2, lineW + pad * 2, lineH);
    }
    line.forEach((w, i) => {
      const idx = wi++;
      const isActive = idx === activeWord;
      if (preset === 'boxed' && isActive) {
        const pad = size * 0.14;
        ctx.fillStyle = st.highlight;
        roundRect(ctx, x - pad, y - size * 0.62, widths[i] + pad * 2, size * 1.24, size * 0.18);
        ctx.fill();
      }
      if (st.strokeWidth > 0 && preset !== 'minimal' && preset !== 'classic') {
        ctx.strokeStyle = st.strokeColor;
        ctx.lineWidth = st.strokeWidth * k;
        ctx.strokeText(w, x, y);
      }
      if (preset === 'minimal') {
        ctx.shadowColor = 'rgba(0,0,0,0.8)';
        ctx.shadowBlur = 8 * k;
      }
      let color = st.color;
      if (preset === 'karaoke') color = idx <= activeWord ? st.highlight : st.color;
      if (preset === 'boldPop' && isActive) color = st.highlight;
      if (preset === 'boxed' && isActive) color = '#000';
      ctx.fillStyle = color;
      ctx.fillText(w, x, y);
      ctx.shadowBlur = 0;
      x += widths[i] + space;
    });
  });
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
