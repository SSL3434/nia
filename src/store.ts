import { create } from 'zustand';
import type {
  BeatFx,
  Caption,
  CaptionStyle,
  Clip,
  ClipEffects,
  MediaItem,
  Marker,
  MarkerKind,
  ProjectState,
  Sequence,
  Tool,
  Track,
  TrackKind,
  Transition,
} from './types';
import { DEFAULT_EFFECTS } from './types';
import { uid } from './utils/id';
import type { AutoClipsResult } from './engine/autoClipsRunner';

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  preset: 'boldPop',
  fontFamily: 'Inter, "Segoe UI", Arial, sans-serif',
  fontSize: 64,
  color: '#ffffff',
  highlight: '#ffd400',
  strokeColor: '#000000',
  strokeWidth: 8,
  background: 'transparent',
  position: 0.82,
  uppercase: true,
  maxChars: 32,
  visible: true,
};

const initialTracks = (): Track[] => [
  { id: 'V1', kind: 'video', name: 'Video 1', muted: false, hidden: false, locked: false },
  { id: 'V2', kind: 'video', name: 'Video 2', muted: false, hidden: false, locked: false },
  { id: 'V3', kind: 'video', name: 'Video 3', muted: false, hidden: false, locked: false },
  { id: 'A1', kind: 'audio', name: 'Audio 1', muted: false, hidden: false, locked: false },
  { id: 'A2', kind: 'audio', name: 'Audio 2', muted: false, hidden: false, locked: false },
  { id: 'A3', kind: 'audio', name: 'Audio 3', muted: false, hidden: false, locked: false },
];

type Snapshot = Pick<ProjectState, 'tracks' | 'clips' | 'markers' | 'captions' | 'captionStyle' | 'beatFx' | 'sequence'>;

export type PanelTab = 'effectControls' | 'autoEdit' | 'autoClips' | 'captions' | 'beats';

interface UIState {
  playhead: number;
  playing: boolean;
  selection: string[];
  selectedMediaId: string | null;
  tool: Tool;
  pxPerSec: number;
  scrollX: number;
  snapping: boolean;
  activePanel: PanelTab;
  status: string;
  busy: { label: string; progress: number } | null;
  loopRange: [number, number] | null;
  /** Clip whose head transition is selected in the timeline. */
  transitionSel: string | null;
  /** Latest Auto Clips analysis (not saved with the project). */
  autoClips: AutoClipsResult | null;
}

interface Actions {
  // history
  checkpoint(): void;
  undo(): void;
  redo(): void;
  // media
  addMedia(m: MediaItem): void;
  updateMedia(id: string, patch: Partial<MediaItem>): void;
  removeMedia(id: string): void;
  // clips
  addClip(mediaId: string, opts?: { trackId?: string; start?: number; record?: boolean }): string | null;
  addClips(clips: Clip[], opts?: { overwrite?: boolean; replaceTrack?: string }): void;
  updateClip(id: string, patch: Partial<Clip>, record?: boolean): void;
  updateEffects(id: string, patch: Partial<ClipEffects>, record?: boolean): void;
  setTransition(clipIds: string[], t: Transition | undefined): void;
  deleteClips(ids: string[], ripple?: boolean): void;
  splitAt(time: number, clipIds?: string[]): void;
  replaceClip(id: string, pieces: Clip[], rippleTrack?: boolean): void;
  resolveOverlaps(clipId: string): void;
  rippleCloseGap(trackId: string, time: number): void;
  // tracks
  updateTrack(id: string, patch: Partial<Track>): void;
  addTrack(kind: TrackKind): void;
  // markers
  addMarker(time: number, kind?: MarkerKind, label?: string): void;
  setMarkers(kinds: MarkerKind[], markers: Marker[]): void;
  removeMarker(id: string): void;
  clearMarkers(kinds?: MarkerKind[]): void;
  // captions
  setCaptions(c: Caption[]): void;
  updateCaption(id: string, patch: Partial<Caption>): void;
  removeCaption(id: string): void;
  addCaption(c: Omit<Caption, 'id'>): void;
  setCaptionStyle(p: Partial<CaptionStyle>): void;
  setBeatFx(p: Partial<BeatFx>): void;
  setSequence(p: Partial<Sequence>): void;
  // ui
  setUI(p: Partial<UIState>): void;
  setPlayhead(t: number): void;
  select(ids: string[], additive?: boolean): void;
  loadProject(p: Partial<ProjectState>): void;
  newProject(): void;
}

export type Store = ProjectState & UIState & { past: Snapshot[]; future: Snapshot[] } & Actions;

const snapshot = (s: Store): Snapshot =>
  structuredClone({
    tracks: s.tracks,
    clips: s.clips,
    markers: s.markers,
    captions: s.captions,
    captionStyle: s.captionStyle,
    beatFx: s.beatFx,
    sequence: s.sequence,
  });

export const clipEnd = (c: Clip) => c.start + c.duration;

export function sequenceDuration(s: Pick<ProjectState, 'clips' | 'captions'>): number {
  let d = 0;
  for (const c of s.clips) d = Math.max(d, clipEnd(c));
  for (const c of s.captions) d = Math.max(d, c.end);
  return d;
}

/** Remove/trim/split clips on `trackId` that overlap [start,end), except `exceptIds`. */
function carve(clips: Clip[], trackId: string, start: number, end: number, exceptIds: Set<string>): Clip[] {
  const out: Clip[] = [];
  for (const c of clips) {
    if (c.trackId !== trackId || exceptIds.has(c.id)) {
      out.push(c);
      continue;
    }
    const ce = clipEnd(c);
    if (ce <= start + 1e-4 || c.start >= end - 1e-4) {
      out.push(c);
      continue;
    }
    // left remainder
    if (c.start < start - 1e-4) out.push({ ...c, duration: start - c.start });
    // right remainder
    if (ce > end + 1e-4) {
      const cut = end - c.start;
      out.push({
        ...c,
        id: c.start < start - 1e-4 ? uid('clip') : c.id,
        start: end,
        in: c.in + cut * c.speed,
        duration: ce - end,
        transitionIn: undefined,
      });
    }
  }
  return out;
}

export const useStore = create<Store>((set, get) => {
  const commit = () => {
    const s = get();
    set({ past: [...s.past.slice(-99), snapshot(s)], future: [] });
  };

  return {
    sequence: { width: 1920, height: 1080, fps: 30, background: '#000000' },
    media: [],
    tracks: initialTracks(),
    clips: [],
    markers: [],
    captions: [],
    captionStyle: { ...DEFAULT_CAPTION_STYLE },
    beatFx: { zoomPulse: 0, flash: 0, shake: 0 },
    past: [],
    future: [],

    playhead: 0,
    playing: false,
    selection: [],
    selectedMediaId: null,
    tool: 'select',
    pxPerSec: 60,
    scrollX: 0,
    snapping: true,
    activePanel: 'effectControls',
    status: 'Ready',
    busy: null,
    loopRange: null,
    transitionSel: null,
    autoClips: null,

    checkpoint: commit,
    undo() {
      const s = get();
      const prev = s.past[s.past.length - 1];
      if (!prev) return;
      set({ ...prev, past: s.past.slice(0, -1), future: [snapshot(s), ...s.future], status: 'Undo' });
    },
    redo() {
      const s = get();
      const next = s.future[0];
      if (!next) return;
      set({ ...next, future: s.future.slice(1), past: [...s.past, snapshot(s)], status: 'Redo' });
    },

    addMedia: (m) => set((s) => ({ media: [...s.media, m] })),
    updateMedia: (id, patch) => set((s) => ({ media: s.media.map((m) => (m.id === id ? { ...m, ...patch } : m)) })),
    removeMedia(id) {
      commit();
      set((s) => ({ media: s.media.filter((m) => m.id !== id), clips: s.clips.filter((c) => c.mediaId !== id) }));
    },

    addClip(mediaId, opts = {}) {
      const s = get();
      const m = s.media.find((x) => x.id === mediaId);
      if (!m) return null;
      const kind: TrackKind = m.kind === 'audio' ? 'audio' : 'video';
      let track = s.tracks.find((t) => t.id === opts.trackId);
      if (!track || track.kind !== kind) track = s.tracks.find((t) => t.kind === kind && !t.locked);
      if (!track) return null;
      const trackId = track.id;
      const start =
        opts.start ??
        s.clips.filter((c) => c.trackId === trackId).reduce((mx, c) => Math.max(mx, clipEnd(c)), 0);
      const clip: Clip = {
        id: uid('clip'),
        mediaId,
        trackId,
        start: Math.max(0, start),
        in: 0,
        duration: m.duration,
        speed: 1,
        volume: 1,
        effects: { ...DEFAULT_EFFECTS },
      };
      if (opts.record !== false) commit();
      set((st) => ({
        clips: [...carve(st.clips, trackId, clip.start, clipEnd(clip), new Set()), clip],
        selection: [clip.id],
      }));
      return clip.id;
    },

    addClips(clips, opts = {}) {
      commit();
      set((s) => {
        let base = s.clips;
        if (opts.replaceTrack) base = base.filter((c) => c.trackId !== opts.replaceTrack);
        if (opts.overwrite) {
          for (const c of clips) base = carve(base, c.trackId, c.start, clipEnd(c), new Set());
        }
        return { clips: [...base, ...clips], selection: clips.map((c) => c.id) };
      });
    },

    updateClip(id, patch, record = true) {
      if (record) commit();
      set((s) => ({ clips: s.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
    },
    updateEffects(id, patch, record = true) {
      if (record) commit();
      set((s) => ({ clips: s.clips.map((c) => (c.id === id ? { ...c, effects: { ...c.effects, ...patch } } : c)) }));
    },
    setTransition(ids, t) {
      commit();
      const set_ = new Set(ids);
      set((s) => ({ clips: s.clips.map((c) => (set_.has(c.id) ? { ...c, transitionIn: t } : c)) }));
    },

    deleteClips(ids, ripple = false) {
      if (!ids.length) return;
      commit();
      set((s) => {
        const del = s.clips.filter((c) => ids.includes(c.id));
        let clips = s.clips.filter((c) => !ids.includes(c.id));
        if (ripple) {
          // Shift later clips on the same tracks left by the deleted durations.
          for (const d of del.sort((a, b) => b.start - a.start)) {
            clips = clips.map((c) =>
              c.trackId === d.trackId && c.start >= d.start - 1e-4 ? { ...c, start: Math.max(0, c.start - d.duration) } : c,
            );
          }
        }
        return { clips, selection: [] };
      });
    },

    splitAt(time, clipIds) {
      const s = get();
      const locked = new Set(s.tracks.filter((t) => t.locked).map((t) => t.id));
      const targets = s.clips.filter(
        (c) =>
          !locked.has(c.trackId) &&
          (!clipIds || clipIds.includes(c.id)) &&
          time > c.start + 1e-3 &&
          time < clipEnd(c) - 1e-3,
      );
      if (!targets.length) return;
      commit();
      const newIds: string[] = [];
      set((st) => ({
        clips: st.clips.flatMap((c) => {
          if (!targets.includes(c)) return [c];
          const left = time - c.start;
          const right: Clip = {
            ...c,
            id: uid('clip'),
            start: time,
            in: c.in + left * c.speed,
            duration: c.duration - left,
            transitionIn: undefined,
          };
          newIds.push(right.id);
          return [{ ...c, duration: left }, right];
        }),
        status: `Split ${targets.length} clip(s)`,
      }));
    },

    replaceClip(id, pieces, rippleTrack = true) {
      commit();
      set((s) => {
        const orig = s.clips.find((c) => c.id === id);
        if (!orig) return {};
        const newDur = pieces.reduce((a, p) => a + p.duration, 0);
        const delta = orig.duration - newDur;
        const clips = s.clips
          .filter((c) => c.id !== id)
          .map((c) =>
            rippleTrack && c.trackId === orig.trackId && c.start >= clipEnd(orig) - 1e-4
              ? { ...c, start: c.start - delta }
              : c,
          );
        return { clips: [...clips, ...pieces], selection: pieces.map((p) => p.id) };
      });
    },

    resolveOverlaps(clipId) {
      set((s) => {
        const c = s.clips.find((x) => x.id === clipId);
        if (!c) return {};
        return { clips: carve(s.clips, c.trackId, c.start, clipEnd(c), new Set([c.id])) };
      });
    },

    rippleCloseGap(trackId, time) {
      const s = get();
      const onTrack = s.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
      const prevEnd = onTrack.filter((c) => clipEnd(c) <= time + 1e-4).reduce((m, c) => Math.max(m, clipEnd(c)), 0);
      const next = onTrack.find((c) => c.start >= time - 1e-4);
      if (!next) return;
      const gap = next.start - prevEnd;
      if (gap <= 1e-4) return;
      commit();
      set((st) => ({
        clips: st.clips.map((c) => (c.trackId === trackId && c.start >= next.start - 1e-4 ? { ...c, start: c.start - gap } : c)),
      }));
    },

    updateTrack: (id, patch) => set((s) => ({ tracks: s.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
    addTrack(kind) {
      commit();
      set((s) => {
        const n = s.tracks.filter((t) => t.kind === kind).length + 1;
        const id = `${kind === 'video' ? 'V' : 'A'}${n}`;
        return { tracks: [...s.tracks, { id, kind, name: `${kind === 'video' ? 'Video' : 'Audio'} ${n}`, muted: false, hidden: false, locked: false }] };
      });
    },

    addMarker(time, kind = 'user', label) {
      commit();
      set((s) => ({ markers: [...s.markers, { id: uid('mk'), time, kind, label }].sort((a, b) => a.time - b.time) }));
    },
    setMarkers(kinds, markers) {
      commit();
      set((s) => ({ markers: [...s.markers.filter((m) => !kinds.includes(m.kind)), ...markers].sort((a, b) => a.time - b.time) }));
    },
    removeMarker(id) {
      commit();
      set((s) => ({ markers: s.markers.filter((m) => m.id !== id) }));
    },
    clearMarkers(kinds) {
      commit();
      set((s) => ({ markers: kinds ? s.markers.filter((m) => !kinds.includes(m.kind)) : [] }));
    },

    setCaptions(c) {
      commit();
      set({ captions: c.sort((a, b) => a.start - b.start) });
    },
    updateCaption(id, patch) {
      commit();
      set((s) => ({ captions: s.captions.map((c) => (c.id === id ? { ...c, ...patch } : c)).sort((a, b) => a.start - b.start) }));
    },
    removeCaption(id) {
      commit();
      set((s) => ({ captions: s.captions.filter((c) => c.id !== id) }));
    },
    addCaption(c) {
      commit();
      set((s) => ({ captions: [...s.captions, { ...c, id: uid('cap') }].sort((a, b) => a.start - b.start) }));
    },
    setCaptionStyle: (p) => set((s) => ({ captionStyle: { ...s.captionStyle, ...p } })),
    setBeatFx: (p) => set((s) => ({ beatFx: { ...s.beatFx, ...p } })),
    setSequence: (p) => set((s) => ({ sequence: { ...s.sequence, ...p } })),

    setUI: (p) => set(p as Partial<Store>),
    setPlayhead: (t) => set({ playhead: Math.max(0, t) }),
    select(ids, additive = false) {
      set((s) => ({
        selection: additive ? Array.from(new Set([...s.selection.filter((x) => !ids.includes(x)), ...ids.filter((x) => !s.selection.includes(x))])) : ids,
      }));
    },
    loadProject(p) {
      set({ ...p, past: [], future: [], selection: [], playhead: 0 } as Partial<Store>);
    },
    newProject() {
      set({
        media: [],
        tracks: initialTracks(),
        clips: [],
        markers: [],
        captions: [],
        captionStyle: { ...DEFAULT_CAPTION_STYLE },
        beatFx: { zoomPulse: 0, flash: 0, shake: 0 },
        past: [],
        future: [],
        selection: [],
        playhead: 0,
        autoClips: null,
      });
    },
  };
});
