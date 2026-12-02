import type { ReactElement } from 'react';

const P = (d: string, fill = false) => (
  <svg viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

export const Icon: Record<string, () => ReactElement> = {
  play: () => P('M7 4.5v15l12-7.5z', true),
  pause: () => P('M6 4h4v16H6zM14 4h4v16h-4z', true),
  stepBack: () => P('M18 5v14L9 12zM6 5h2v14H6z', true),
  stepFwd: () => P('M6 5v14l9-7zM16 5h2v14h-2z', true),
  toStart: () => P('M5 5h2v14H5zM19 5v14l-10-7z', true),
  toEnd: () => P('M17 5h2v14h-2zM5 5v14l10-7z', true),
  marker: () => P('M6 3h12v12l-6 6-6-6z', true),
  select: () => P('M5 3l13 8-6 1.5L9.5 19z', true),
  razor: () => P('M4 20L20 4M14 4h6v6M9 15l-5 5'),
  ripple: () => P('M4 4v16M20 4v16M8 12h8M8 12l3-3M8 12l3 3M16 12l-3-3M16 12l-3 3'),
  hand: () => P('M8 12V5.5a1.5 1.5 0 013 0V11M11 10V4.5a1.5 1.5 0 013 0V11M14 10V5.5a1.5 1.5 0 013 0V13c0 4-2.5 7-6 7-2.5 0-4-1.2-5.2-3L4 13.5a1.5 1.5 0 012.5-1.6L8 14'),
  magnet: () => P('M6 4v8a6 6 0 0012 0V4M6 4h4v8a2 2 0 004 0V4h4M6 8h4M14 8h4'),
  eye: () => P('M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z'),
  eyeOff: () => P('M3 3l18 18M10.6 6.1A10 10 0 0112 6c6.5 0 10 6 10 6a17 17 0 01-3 3.7M6.6 6.6A17 17 0 002 12s3.5 6 10 6c1.7 0 3.2-.4 4.5-1'),
  lock: () => P('M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3'),
  unlock: () => P('M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 016.8-1.2'),
  speaker: () => P('M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 010 7'),
  mute: () => P('M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6'),
  plus: () => P('M12 5v14M5 12h14'),
  trash: () => P('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13'),
  import: () => P('M12 3v12M7 10l5 5 5-5M4 17v3h16v-3'),
  export: () => P('M12 15V3M7 8l5-5 5 5M4 17v3h16v-3'),
  undo: () => P('M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3'),
  redo: () => P('M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3'),
  wand: () => P('M15 4V2M15 10V8M11 6h2M17 6h2M5 21L16 10M13.5 7.5l3 3'),
  music: () => P('M9 18V5l11-2v13M9 18a3 3 0 11-6 0 3 3 0 016 0zM20 16a3 3 0 11-6 0 3 3 0 016 0z'),
  cc: () => P('M3 5h18v14H3zM10 10.5a2.5 2.5 0 100 3M17 10.5a2.5 2.5 0 100 3'),
  scissors: () => P('M6 9a3 3 0 100-6 3 3 0 000 6zM6 21a3 3 0 100-6 3 3 0 000 6zM20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12'),
  film: () => P('M3 4h18v16H3zM7 4v16M17 4v16M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4'),
  image: () => P('M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3z'),
  wave: () => P('M2 12h2M6 8v8M10 4v16M14 7v10M18 10v4M22 12h-2'),
  chevron: () => P('M6 9l6 6 6-6'),
  close: () => P('M6 6l12 12M18 6L6 18'),
  zoomIn: () => P('M11 18a7 7 0 100-14 7 7 0 000 14zM21 21l-5-5M8 11h6M11 8v6'),
  zoomOut: () => P('M11 18a7 7 0 100-14 7 7 0 000 14zM21 21l-5-5M8 11h6'),
  loop: () => P('M17 2l4 4-4 4M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 01-3 3H3'),
  sliders: () => P('M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4'),
  bolt: () => P('M13 2L4 14h7l-1 8 9-12h-7z', true),
};
