/**
 * Real-time export: plays the timeline through the compositor into a canvas, and records
 * the canvas + mixed audio with MediaRecorder.
 */
import { sequenceDuration, useStore } from '../store';
import { getAudio } from './audio';
import { beatTimesFromMarkers, renderFrame } from './compositor';
import { player } from './player';
import { isNativeApp, saveNative } from './nativeSave';

export interface ExportOptions {
  width: number;
  height: number;
  fps: number;
  bitrate: number; // bits per second
  format: 'mp4' | 'webm';
  range?: [number, number];
  onProgress: (p: number) => void;
  signal: AbortSignal;
}

export function supportedFormats(): { mp4?: string; webm?: string } {
  const pick = (list: string[]) => list.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m));
  return {
    mp4: pick(['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4']),
    webm: pick(['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']),
  };
}

export let exporting = false;

export async function exportVideo(opts: ExportOptions): Promise<Blob> {
  const store = useStore.getState();
  const state = useStore.getState();
  const duration = sequenceDuration(state);
  const [from, to] = opts.range ?? [0, duration];
  if (to - from <= 0) throw new Error('The timeline is empty.');
  const formats = supportedFormats();
  const mime = (opts.format === 'mp4' ? formats.mp4 : formats.webm) ?? formats.webm ?? formats.mp4;
  if (!mime) throw new Error('This browser cannot record video (MediaRecorder unsupported).');

  store.setUI({ playing: false });
  player.unlockAudio();
  player.prime(state, from); // must happen synchronously inside the Export tap on phones
  const { ctx: audioCtx, recordDest } = getAudio();
  await audioCtx.resume();

  const canvas = document.createElement('canvas');
  canvas.width = opts.width;
  canvas.height = opts.height;
  const ctx = canvas.getContext('2d')!;
  const beats = beatTimesFromMarkers(state.markers);

  exporting = true;
  // Keep a phone's screen on while rendering (the render loop stops when the screen sleeps).
  let wakeLock: { release(): Promise<void> } | null = null;
  try {
    wakeLock = await (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen') ?? null;
  } catch {
    /* not supported */
  }
  try {
    player.sync(state, from, false);
    await player.waitReady(state, from);
    renderFrame(ctx, state, from, player.getVisual, beats);

    const stream = canvas.captureStream(opts.fps);
    for (const t of recordDest.stream.getAudioTracks()) stream.addTrack(t);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: opts.bitrate, audioBitsPerSecond: 192000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const stopped = new Promise<void>((r) => (rec.onstop = () => r()));

    rec.start(250);
    const wallStart = performance.now();
    await new Promise<void>((resolve) => {
      const tick = () => {
        const t = from + (performance.now() - wallStart) / 1000;
        if (opts.signal.aborted || t >= to) {
          resolve();
          return;
        }
        player.sync(state, t, true);
        renderFrame(ctx, state, t, player.getVisual, beats);
        opts.onProgress((t - from) / (to - from));
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    player.pauseAll();
    rec.stop();
    await stopped;
    if (opts.signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
    opts.onProgress(1);
    return new Blob(chunks, { type: mime.split(';')[0] });
  } finally {
    void wakeLock?.release().catch(() => {});
    exporting = false;
    player.pauseAll();
  }
}

export async function download(blob: Blob, name: string, opts: { share?: boolean } = {}) {
  if (isNativeApp()) {
    const where = await saveNative(blob, name, opts.share ?? true);
    useStore.getState().setUI({ status: `Saved to ${where}` });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
