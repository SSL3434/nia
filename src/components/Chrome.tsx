import { useEffect, useRef, useState } from 'react';
import { useStore, type PanelTab } from '../store';
import { getAudio, hasAudioContext } from '../engine/audio';
import type { Tool } from '../types';
import { Icon } from './Icons';

export interface MenuItem {
  label: string;
  kbd?: string;
  action?: () => void;
  sep?: boolean;
}

export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button className={`mode-tab ${open ? 'active' : ''}`} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && (
        <div className="menu-list">
          {items.map((it, i) =>
            it.sep ? (
              <div key={i} className="menu-sep" />
            ) : (
              <div
                key={i}
                className="menu-item"
                onClick={() => {
                  setOpen(false);
                  it.action?.();
                }}
              >
                <span>{it.label}</span>
                {it.kbd && <span className="kbd">{it.kbd}</span>}
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}

const WORKSPACES: { id: PanelTab; label: string }[] = [
  { id: 'effectControls', label: 'Editing' },
  { id: 'autoEdit', label: 'Auto Edit' },
  { id: 'autoClips', label: 'Auto Clips' },
  { id: 'beats', label: 'Beat Sync' },
  { id: 'captions', label: 'Captions' },
];

export function Workspaces() {
  const active = useStore((s) => s.activePanel);
  return (
    <div className="workspaces">
      {WORKSPACES.map((w) => (
        <button key={w.id} className={`workspace ${active === w.id ? 'active' : ''}`} onClick={() => useStore.getState().setUI({ activePanel: w.id })}>
          {w.label}
        </button>
      ))}
    </div>
  );
}

const TOOLS: { id: Tool; icon: keyof typeof Icon; title: string }[] = [
  { id: 'select', icon: 'select', title: 'Selection Tool (V)' },
  { id: 'ripple', icon: 'ripple', title: 'Ripple Edit Tool (B)' },
  { id: 'razor', icon: 'razor', title: 'Razor Tool (C)' },
  { id: 'hand', icon: 'hand', title: 'Hand Tool (H)' },
];

export function ToolsBar() {
  const tool = useStore((s) => s.tool);
  return (
    <div className="tools">
      {TOOLS.map((t) => {
        const I = Icon[t.icon];
        return (
          <button key={t.id} className={`icon-btn ${tool === t.id ? 'active' : ''}`} title={t.title} onClick={() => useStore.getState().setUI({ tool: t.id })}>
            <I />
          </button>
        );
      })}
    </div>
  );
}

export function AudioMeters() {
  const l = useRef<HTMLDivElement>(null);
  const r = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const buf = new Float32Array(1024);
    const peaks = [0, 0];
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!hasAudioContext()) return;
      const { analyserL, analyserR } = getAudio();
      [analyserL, analyserR].forEach((a, i) => {
        a.getFloatTimeDomainData(buf);
        let m = 0;
        for (let k = 0; k < buf.length; k++) m = Math.max(m, Math.abs(buf[k]));
        const db = 20 * Math.log10(m + 1e-6);
        const level = Math.max(0, Math.min(1, (db + 54) / 54));
        peaks[i] = Math.max(level, peaks[i] - 0.015);
        const el = i === 0 ? l.current : r.current;
        if (el) el.style.height = `${peaks[i] * 100}%`;
      });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="meters" title="Audio Meters">
      <div className="meter">
        <div ref={l} style={{ height: 0 }} />
      </div>
      <div className="meter">
        <div ref={r} style={{ height: 0 }} />
      </div>
    </div>
  );
}
