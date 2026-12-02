/** Caption building + SRT/VTT import/export. Pure functions. */
import type { Caption } from '../types';

export interface AsrChunk {
  text: string;
  timestamp: [number, number | null];
}

export interface BuildOptions {
  maxChars: number;
  maxDuration: number;
  /** True if each chunk is a single word with its own timestamp. */
  wordLevel: boolean;
  offset?: number;
  makeId: () => string;
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

export function buildCaptions(chunks: AsrChunk[], opts: BuildOptions): Caption[] {
  const off = opts.offset ?? 0;
  const caps: Caption[] = [];
  const push = (start: number, end: number, text: string) => {
    const t = clean(text);
    if (!t || /^\[.*\]$|^\(.*\)$/.test(t)) return; // skip [Music], (applause) etc.
    caps.push({ id: opts.makeId(), start: off + start, end: off + Math.max(end, start + 0.2), text: t });
  };

  if (opts.wordLevel) {
    let words: { w: string; s: number; e: number }[] = [];
    const flush = () => {
      if (words.length) push(words[0].s, words[words.length - 1].e, words.map((x) => x.w).join(' '));
      words = [];
    };
    for (const c of chunks) {
      const s = c.timestamp[0];
      const e = c.timestamp[1] ?? s + 0.3;
      const w = clean(c.text);
      if (!w) continue;
      const len = words.map((x) => x.w).join(' ').length + 1 + w.length;
      const gap = words.length ? s - words[words.length - 1].e : 0;
      const dur = words.length ? e - words[0].s : 0;
      if (words.length && (len > opts.maxChars || gap > 0.6 || dur > opts.maxDuration)) flush();
      words.push({ w, s, e });
      if (/[.!?]$/.test(w)) flush();
    }
    flush();
    return caps;
  }

  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const s = c.timestamp[0];
    const e = c.timestamp[1] ?? chunks[i + 1]?.timestamp[0] ?? s + 3;
    const text = clean(c.text);
    if (!text) continue;
    // Split long segments into caption-sized pieces with proportional timing.
    const words = text.split(' ');
    const pieces: string[] = [];
    let cur = '';
    for (const w of words) {
      if (cur && (cur + ' ' + w).length > opts.maxChars) {
        pieces.push(cur);
        cur = w;
      } else cur = cur ? cur + ' ' + w : w;
    }
    if (cur) pieces.push(cur);
    const total = pieces.reduce((a, p) => a + p.length, 0) || 1;
    let t = s;
    for (const p of pieces) {
      const d = ((e - s) * p.length) / total;
      push(t, t + d, p);
      t += d;
    }
  }
  return caps;
}

function fmt(t: number, sep: ',' | '.') {
  const ms = Math.round(Math.max(0, t) * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (n: number, l = 2) => n.toString().padStart(l, '0');
  return `${p(h)}:${p(m)}:${p(s)}${sep}${p(r, 3)}`;
}

export function toSRT(caps: Caption[]): string {
  return caps.map((c, i) => `${i + 1}\n${fmt(c.start, ',')} --> ${fmt(c.end, ',')}\n${c.text}\n`).join('\n');
}

export function toVTT(caps: Caption[]): string {
  return 'WEBVTT\n\n' + caps.map((c) => `${fmt(c.start, '.')} --> ${fmt(c.end, '.')}\n${c.text}\n`).join('\n');
}

function parseTs(s: string): number {
  const m = s.trim().match(/(?:(\d+):)?(\d+):(\d+)[,.](\d+)/);
  if (!m) return 0;
  return (Number(m[1] ?? 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0').slice(0, 3)) / 1000;
}

export function parseSubtitles(text: string, makeId: () => string): Caption[] {
  const blocks = text.replace(/\r/g, '').split(/\n\s*\n/);
  const caps: Caption[] = [];
  for (const b of blocks) {
    const lines = b.split('\n').filter((l) => l.trim());
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti < 0) continue;
    const [a, z] = lines[ti].split('-->');
    const body = lines.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '');
    if (body.trim()) caps.push({ id: makeId(), start: parseTs(a), end: parseTs(z), text: body.trim() });
  }
  return caps;
}
