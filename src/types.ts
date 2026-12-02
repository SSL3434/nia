export type MediaKind = 'video' | 'audio' | 'image';

export interface MediaItem {
  id: string;
  name: string;
  kind: MediaKind;
  url: string;
  duration: number; // seconds (images: default still duration)
  width: number;
  height: number;
  hasAudio: boolean;
  thumbnail?: string;
  /** Normalised peak envelope, PEAKS_PER_SECOND values per second of media. */
  peaks?: number[];
  /** Beat analysis of this media's audio, if it has been run. */
  analysis?: BeatAnalysis;
  /** Scene-detection results (source seconds), if it has been run. */
  scenes?: number[];
  motion?: number[];
  motionRate?: number;
  focus?: number[];
}

export const PEAKS_PER_SECOND = 50;

export type TrackKind = 'video' | 'audio';

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
}

export type TransitionType =
  | 'crossDissolve'
  | 'dipToBlack'
  | 'dipToWhite'
  | 'zoomPunch'
  | 'slideLeft'
  | 'slideUp'
  | 'whipPan'
  | 'spin'
  | 'glitch';

export interface Transition {
  type: TransitionType;
  duration: number; // seconds, centered on the cut
}

export interface ClipEffects {
  opacity: number; // 0..1
  scale: number; // 1 = fit
  posX: number; // px offset in sequence space
  posY: number;
  rotation: number; // degrees
  brightness: number; // 1 = neutral
  contrast: number;
  saturation: number;
  blur: number; // px
}

export const DEFAULT_EFFECTS: ClipEffects = {
  opacity: 1,
  scale: 1,
  posX: 0,
  posY: 0,
  rotation: 0,
  brightness: 1,
  contrast: 1,
  saturation: 1,
  blur: 0,
};

export interface Clip {
  id: string;
  mediaId: string;
  trackId: string;
  start: number; // timeline seconds
  in: number; // source seconds
  duration: number; // timeline seconds
  speed: number;
  volume: number; // 0..2
  effects: ClipEffects;
  /** Transition applied at the head (start) of this clip. */
  transitionIn?: Transition;
  /** Audio fade in/out lengths in seconds. */
  fadeIn?: number;
  fadeOut?: number;
  /** Ducking: lower this clip to `amount` (0..1) during `ranges` (timeline seconds, sorted). */
  duck?: { ranges: [number, number][]; amount: number };
  color?: string;
}

export type MarkerKind = 'user' | 'beat' | 'downbeat' | 'onset';

export interface Marker {
  id: string;
  time: number;
  kind: MarkerKind;
  label?: string;
}

export interface Caption {
  id: string;
  start: number;
  end: number;
  text: string;
}

export type CaptionPreset = 'classic' | 'boldPop' | 'karaoke' | 'minimal' | 'boxed';

export interface CaptionStyle {
  preset: CaptionPreset;
  fontFamily: string;
  fontSize: number; // relative to 1080p height
  color: string;
  highlight: string;
  strokeColor: string;
  strokeWidth: number;
  background: string; // rgba or 'transparent'
  position: number; // 0 = top, 1 = bottom (fraction of height for baseline)
  uppercase: boolean;
  maxChars: number;
  visible: boolean;
}

export interface BeatFx {
  zoomPulse: number; // 0..1 intensity on each beat
  flash: number; // 0..1 white flash on downbeats
  shake: number; // 0..1 camera shake on beats
}

export interface BeatAnalysis {
  bpm: number;
  beats: number[]; // source seconds
  downbeats: number[];
  onsets: { time: number; strength: number }[];
  /** Energy envelope sampled at 10 Hz, 0..1 */
  energy: number[];
}

export interface Sequence {
  width: number;
  height: number;
  fps: number;
  background: string;
}

export interface ProjectState {
  sequence: Sequence;
  media: MediaItem[];
  tracks: Track[];
  clips: Clip[];
  markers: Marker[];
  captions: Caption[];
  captionStyle: CaptionStyle;
  beatFx: BeatFx;
}

export type Tool = 'select' | 'razor' | 'ripple' | 'hand';
