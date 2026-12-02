/** Premiere-style timecode HH:MM:SS:FF */
export function timecode(seconds: number, fps = 30): string {
  const s = Math.max(0, seconds);
  const totalFrames = Math.floor(s * fps + 1e-6);
  const f = totalFrames % fps;
  const sec = Math.floor(totalFrames / fps);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(Math.floor(sec / 3600))}:${pad(Math.floor((sec % 3600) / 60))}:${pad(sec % 60)}:${pad(f)}`;
}

export function shortTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r.toFixed(2).padStart(5, '0')}`;
}

export function parseTimecode(text: string, fps = 30): number | null {
  const parts = text.trim().split(/[:;]/).map(Number);
  if (parts.some((p) => !Number.isFinite(p))) return null;
  while (parts.length < 4) parts.unshift(0);
  const [h, m, s, f] = parts;
  return h * 3600 + m * 60 + s + f / fps;
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const snapFrame = (t: number, fps: number) => Math.round(t * fps) / fps;
