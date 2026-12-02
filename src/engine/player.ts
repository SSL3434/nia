/**
 * Playback engine: owns one media element per clip, keeps them in sync with the
 * timeline clock, and routes their audio through the shared Web Audio graph.
 */
import type { Clip, MediaItem, ProjectState } from '../types';
import { activeLayers, resolveTracks, type VisualSource } from './compositor';
import { getAudio, hasAudioContext } from './audio';
import { clipEnvelope } from './mixing';

interface Entry {
  el: HTMLVideoElement | HTMLAudioElement;
  mediaId: string;
  gain: GainNode | null;
  routed: boolean;
  primed: boolean;
}

class Player {
  private entries = new Map<string, Entry>();
  private images = new Map<string, HTMLImageElement>();
  private media = new Map<string, MediaItem>();

  setMedia(media: MediaItem[]) {
    this.media = new Map(media.map((m) => [m.id, m]));
    for (const m of media) {
      if (m.kind === 'image' && !this.images.has(m.id)) {
        const img = new Image();
        img.src = m.url;
        this.images.set(m.id, img);
      }
    }
  }

  private ensure(clip: Clip): Entry | null {
    let e = this.entries.get(clip.id);
    if (e && e.mediaId !== clip.mediaId) {
      this.dispose(clip.id);
      e = undefined;
    }
    if (e) return e;
    const m = this.media.get(clip.mediaId);
    if (!m || m.kind === 'image') return null;
    const el = document.createElement(m.kind === 'video' ? 'video' : 'audio') as HTMLVideoElement;
    el.preload = 'auto';
    el.playsInline = true;
    el.src = m.url;
    el.currentTime = clip.in;
    e = { el, mediaId: m.id, gain: null, routed: false, primed: false };
    this.entries.set(clip.id, e);
    this.route(e);
    return e;
  }

  private route(e: Entry) {
    if (e.routed || !hasAudioContext()) return;
    const { ctx, master } = getAudio();
    try {
      const src = ctx.createMediaElementSource(e.el);
      e.gain = ctx.createGain();
      src.connect(e.gain).connect(master);
      e.routed = true;
    } catch {
      /* element already routed */
    }
  }

  /** Must be called from a user gesture before first playback. */
  unlockAudio() {
    const { ctx } = getAudio();
    if (ctx.state === 'suspended') void ctx.resume();
    for (const e of this.entries.values()) this.route(e);
  }

  /**
   * iOS/Android only let media start from inside a tap. Call this from the Play tap:
   * it creates the elements for upcoming clips and starts each one silently once,
   * which unlocks them so the render loop can play them later.
   */
  prime(state: ProjectState, from: number) {
    const clips = state.clips
      .filter((c) => c.start + c.duration >= from)
      .sort((a, b) => a.start - b.start)
      .slice(0, 60);
    for (const clip of clips) {
      const e = this.ensure(clip);
      if (!e || e.primed) continue;
      e.primed = true;
      if (e.gain) e.gain.gain.value = 0;
      else e.el.volume = 0;
      e.el.play()?.catch(() => {});
    }
  }

  private dispose(id: string) {
    const e = this.entries.get(id);
    if (!e) return;
    e.el.pause();
    e.el.removeAttribute('src');
    e.el.load();
    e.gain?.disconnect();
    this.entries.delete(id);
  }

  getVisual: VisualSource = (clip) => {
    const m = this.media.get(clip.mediaId);
    if (!m) return null;
    if (m.kind === 'image') {
      const img = this.images.get(m.id);
      if (!img || !img.complete || !img.naturalWidth) return null;
      return { image: img, width: img.naturalWidth, height: img.naturalHeight };
    }
    const e = this.ensure(clip);
    if (!e || e.el.readyState < 2) return null;
    const v = e.el as HTMLVideoElement;
    return { image: v, width: v.videoWidth, height: v.videoHeight };
  };

  /** Bring all media elements in line with timeline time t. Call every animation frame. */
  sync(state: ProjectState, t: number, playing: boolean, rate = 1) {
    const active = activeLayers(state, t);
    const activeIds = new Set(active.map((l) => l.clip.id));
    const liveIds = new Set(state.clips.map((c) => c.id));
    const trackById = new Map(state.tracks.map((tr) => [tr.id, tr]));

    // Crossfade gains for audio transitions.
    const fade = new Map<string, number>();
    for (const tl of resolveTracks(state, t)) {
      if (!tl.transition) continue;
      const p = tl.transition.progress;
      if (tl.from) fade.set(tl.from.clip.id, Math.cos((p * Math.PI) / 2));
      if (tl.to) fade.set(tl.to.clip.id, Math.sin((p * Math.PI) / 2));
    }

    for (const layer of active) {
      const { clip, srcTime } = layer;
      const e = this.ensure(clip);
      if (!e) continue;
      const el = e.el;
      const track = trackById.get(clip.trackId);
      const vol = track?.muted ? 0 : clip.volume * (fade.get(clip.id) ?? 1) * clipEnvelope(clip, t);
      if (e.gain) e.gain.gain.setTargetAtTime(vol, e.gain.context.currentTime, 0.02);
      else el.volume = Math.min(1, vol);
      el.muted = !e.gain && vol === 0;
      const pr = Math.max(0.0625, Math.min(16, clip.speed * (playing ? rate : 1)));
      if (el.playbackRate !== pr) el.playbackRate = pr;

      const media = this.media.get(clip.mediaId);
      const pastEnd = media ? srcTime >= media.duration - 0.05 : false;
      if (playing && !pastEnd) {
        if (el.paused) {
          if (Math.abs(el.currentTime - srcTime) > 0.05) el.currentTime = srcTime;
          void el.play().catch(() => {});
        } else if (Math.abs(el.currentTime - srcTime) > 0.3 * Math.max(1, rate)) {
          el.currentTime = srcTime;
        }
      } else {
        if (!el.paused) el.pause();
        if (!el.seeking && Math.abs(el.currentTime - srcTime) > 1 / 60) el.currentTime = srcTime;
      }
    }

    // Pre-roll upcoming clips so cuts are instant.
    const upcoming = playing ? activeLayers(state, t + 0.5) : [];
    for (const l of upcoming) {
      if (activeIds.has(l.clip.id)) continue;
      const e = this.ensure(l.clip);
      if (e && e.el.paused && !e.el.seeking && Math.abs(e.el.currentTime - l.clip.in) > 0.1) e.el.currentTime = l.clip.in;
      activeIds.add(l.clip.id);
    }

    for (const [id, e] of this.entries) {
      if (!liveIds.has(id)) {
        this.dispose(id);
        continue;
      }
      if (!activeIds.has(id) && !e.el.paused) e.el.pause();
    }
  }

  pauseAll() {
    for (const e of this.entries.values()) e.el.pause();
  }

  /** Wait until every element needed at time t has a decoded frame (used by export & seeks). */
  async waitReady(state: ProjectState, t: number, timeout = 3000) {
    const startWait = performance.now();
    for (const l of activeLayers(state, t)) {
      const e = this.ensure(l.clip);
      if (!e) continue;
      while ((e.el.readyState < 2 || e.el.seeking) && performance.now() - startWait < timeout) {
        await new Promise((r) => setTimeout(r, 20));
      }
    }
  }
}

export const player = new Player();
