import { Fragment, useEffect, useRef, useState } from 'react';
import { clipEnd, useStore } from './store';
import { ProgramMonitor } from './components/ProgramMonitor';
import { ProjectPanel } from './components/ProjectPanel';
import { Timeline } from './components/Timeline';
import { EffectControls } from './components/EffectControls';
import { AutoEditPanel } from './components/AutoEditPanel';
import { BeatPanel } from './components/BeatPanel';
import { CaptionsPanel } from './components/CaptionsPanel';
import { ExportDialog } from './components/ExportDialog';
import { AudioMeters, Menu, ToolsBar, Workspaces, type MenuItem } from './components/Chrome';
import { Icon } from './components/Icons';
import { importFile, importFiles } from './engine/importer';
import { clearAll, loadMediaFile, loadProject, saveProject } from './engine/persist';
import { player } from './engine/player';
import * as transport from './engine/transport';
import type { MediaItem, ProjectState } from './types';

const PANEL_TABS = [
  { id: 'effectControls', label: 'Effect Controls' },
  { id: 'autoEdit', label: 'Auto Edit' },
  { id: 'beats', label: 'Beat Sync' },
  { id: 'captions', label: 'Captions' },
] as const;

const SEQ_PRESETS = [
  { label: '16:9 — 1920×1080 (YouTube)', width: 1920, height: 1080 },
  { label: '9:16 — 1080×1920 (Reels / TikTok / Shorts)', width: 1080, height: 1920 },
  { label: '1:1 — 1080×1080 (Square)', width: 1080, height: 1080 },
  { label: '4:5 — 1080×1350 (Feed)', width: 1080, height: 1350 },
  { label: '16:9 — 1280×720', width: 1280, height: 720 },
  { label: '16:9 — 3840×2160 (4K)', width: 3840, height: 2160 },
];

function projectOf(s: ProjectState): ProjectState {
  const { sequence, media, tracks, clips, markers, captions, captionStyle, beatFx } = s;
  return { sequence, media, tracks, clips, markers, captions, captionStyle, beatFx };
}

export default function App() {
  const activePanel = useStore((s) => s.activePanel);
  const status = useStore((s) => s.status);
  const busy = useStore((s) => s.busy);
  const selectionCount = useStore((s) => s.selection.length);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const [showExport, setShowExport] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const restored = useRef(false);
  const gridRef = useRef<HTMLElement>(null);
  const [layout, setLayout] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('nia-layout') ?? '') as { left: number; top: number };
    } catch {
      return { left: 34, top: 54 };
    }
  });
  const dragSplit = (axis: 'x' | 'y') => (e: React.PointerEvent) => {
    const grid = gridRef.current!;
    const rect = grid.getBoundingClientRect();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) =>
      setLayout((l) => {
        const next =
          axis === 'x'
            ? { ...l, left: Math.min(70, Math.max(18, ((ev.clientX - rect.left) / rect.width) * 100)) }
            : { ...l, top: Math.min(80, Math.max(25, ((ev.clientY - rect.top) / rect.height) * 100)) };
        try {
          localStorage.setItem('nia-layout', JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // Restore the autosaved project (including media files) on load.
  useEffect(() => {
    (async () => {
      const saved = await loadProject();
      if (saved && saved.media.length + saved.clips.length > 0) {
        const media: MediaItem[] = saved.media.map((m) => ({ ...m, url: '' }));
        useStore.getState().loadProject({ ...saved, media });
        useStore.getState().setUI({ status: 'Restoring project…' });
        for (const m of saved.media) {
          const file = await loadMediaFile(m.id);
          if (file) await importFile(file, m.id);
        }
        player.setMedia(useStore.getState().media);
        useStore.getState().setUI({ status: 'Project restored' });
      }
      restored.current = true;
    })();
  }, []);

  // Autosave (debounced).
  useEffect(() => {
    let timer: number | undefined;
    return useStore.subscribe((s, prev) => {
      if (!restored.current) return;
      if (s.clips === prev.clips && s.media === prev.media && s.markers === prev.markers && s.captions === prev.captions && s.tracks === prev.tracks && s.captionStyle === prev.captionStyle && s.beatFx === prev.beatFx && s.sequence === prev.sequence) return;
      clearTimeout(timer);
      timer = window.setTimeout(() => void saveProject(projectOf(useStore.getState())), 800);
    });
  }, []);

  // Keyboard shortcuts (Premiere-style defaults).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement;
      if (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT' || tgt.isContentEditable) return;
      const s = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      const fps = s.sequence.fps;
      const k = e.key.toLowerCase();
      const editPoints = () => {
        const pts = new Set<number>([0]);
        for (const c of s.clips) {
          pts.add(Math.round(c.start * 1000) / 1000);
          pts.add(Math.round(clipEnd(c) * 1000) / 1000);
        }
        return [...pts].sort((a, b) => a - b);
      };
      let handled = true;
      if (mod && k === 'z' && !e.shiftKey) s.undo();
      else if ((mod && k === 'z' && e.shiftKey) || (mod && k === 'y')) s.redo();
      else if (mod && k === 'k') s.splitAt(s.playhead, s.selection.length ? s.clips.filter((c) => s.selection.includes(c.id)).map((c) => c.id) : undefined);
      else if (mod && k === 'a') s.select(s.clips.map((c) => c.id));
      else if (mod && k === 'e') setShowExport(true);
      else if (mod && k === 'i') importRef.current?.click();
      else if (mod) handled = false;
      else if (k === ' ') transport.toggle();
      else if (k === 'k') transport.pause();
      else if (k === 'l') transport.shuttle(1);
      else if (k === 'j') transport.shuttle(-1);
      else if (k === 'arrowleft') {
        transport.pause();
        transport.seek(Math.round((s.playhead - (e.shiftKey ? 5 : 1) / fps) * fps) / fps);
      } else if (k === 'arrowright') {
        transport.pause();
        transport.seek(Math.round((s.playhead + (e.shiftKey ? 5 : 1) / fps) * fps) / fps);
      } else if (k === 'arrowup') transport.seek([...editPoints()].reverse().find((p) => p < s.playhead - 1e-3) ?? 0);
      else if (k === 'arrowdown') {
        const n = editPoints().find((p) => p > s.playhead + 1e-3);
        if (n !== undefined) transport.seek(n);
      } else if (k === 'home') transport.seek(0);
      else if (k === 'end') transport.seek(Math.max(0, ...s.clips.map(clipEnd)));
      else if (k === 'v') s.setUI({ tool: 'select' });
      else if (k === 'c') s.setUI({ tool: 'razor' });
      else if (k === 'b') s.setUI({ tool: 'ripple' });
      else if (k === 'h') s.setUI({ tool: 'hand' });
      else if (k === 's') s.setUI({ snapping: !s.snapping, status: `Snapping ${!s.snapping ? 'on' : 'off'}` });
      else if (k === 'm') s.addMarker(s.playhead);
      else if (k === '=' || k === '+') s.setUI({ pxPerSec: Math.min(800, s.pxPerSec * 1.4) });
      else if (k === '-') s.setUI({ pxPerSec: Math.max(4, s.pxPerSec / 1.4) });
      else if (k === 'delete' || k === 'backspace') {
        if (s.transitionSel) {
          s.setTransition([s.transitionSel], undefined);
          s.setUI({ transitionSel: null });
        } else {
          const capIds = s.selection.filter((id) => s.captions.some((c) => c.id === id));
          capIds.forEach((id) => s.removeCaption(id));
          s.deleteClips(
            s.selection.filter((id) => s.clips.some((c) => c.id === id)),
            e.shiftKey || e.altKey,
          );
        }
      } else if (k === 'escape') s.select([]);
      else if (k === '?') setShowHelp(true);
      else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const s = useStore.getState();
  const fileMenu: MenuItem[] = [
    { label: 'Import…', kbd: 'Ctrl+I', action: () => importRef.current?.click() },
    { label: 'Export Media…', kbd: 'Ctrl+E', action: () => setShowExport(true) },
    { sep: true, label: '' },
    {
      label: 'New Project (clears autosave)',
      action: async () => {
        if (!confirm('Start a new project? The current project and its imported media will be removed from this browser.')) return;
        transport.pause();
        await clearAll();
        useStore.getState().newProject();
        player.setMedia([]);
      },
    },
  ];
  const editMenu: MenuItem[] = [
    { label: 'Undo', kbd: 'Ctrl+Z', action: () => s.undo() },
    { label: 'Redo', kbd: 'Ctrl+Shift+Z', action: () => s.redo() },
    { sep: true, label: '' },
    { label: 'Select All', kbd: 'Ctrl+A', action: () => s.select(useStore.getState().clips.map((c) => c.id)) },
    { label: 'Clear', kbd: 'Delete', action: () => s.deleteClips(useStore.getState().selection) },
    { label: 'Ripple Delete', kbd: 'Shift+Delete', action: () => s.deleteClips(useStore.getState().selection, true) },
    { label: 'Close Gap at Playhead (V1)', action: () => s.rippleCloseGap('V1', useStore.getState().playhead) },
  ];
  const seqMenu: MenuItem[] = [
    { label: 'Add Edit (split at playhead)', kbd: 'Ctrl+K', action: () => s.splitAt(useStore.getState().playhead) },
    { label: 'Add Video Track', action: () => s.addTrack('video') },
    { label: 'Add Audio Track', action: () => s.addTrack('audio') },
    { sep: true, label: '' },
    ...SEQ_PRESETS.map((p) => ({
      label: p.label,
      action: () => {
        s.checkpoint();
        s.setSequence({ width: p.width, height: p.height });
      },
    })),
    { sep: true, label: '' },
    ...[24, 25, 30, 60].map((f) => ({ label: `Timebase ${f} fps`, action: () => s.setSequence({ fps: f }) })),
  ];
  const markerMenu: MenuItem[] = [
    { label: 'Add Marker', kbd: 'M', action: () => s.addMarker(useStore.getState().playhead) },
    { label: 'Clear Beat Markers', action: () => s.clearMarkers(['beat', 'downbeat', 'onset']) },
    { label: 'Clear All Markers', action: () => s.clearMarkers() },
  ];

  return (
    <div className="app">
      <input
        ref={importRef}
        type="file"
        multiple
        hidden
        accept="video/*,audio/*,image/*"
        onChange={(e) => {
          if (e.target.files) void importFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <header className="header">
        <div className="brand">
          <div className="brand-logo">Ns</div>
          Nia Studio
        </div>
        <div className="mode-tabs">
          <Menu label="File" items={fileMenu} />
          <Menu label="Edit" items={editMenu} />
          <Menu label="Sequence" items={seqMenu} />
          <Menu label="Markers" items={markerMenu} />
          <button className="mode-tab" onClick={() => setShowHelp(true)}>
            Help
          </button>
        </div>
        <Workspaces />
        <div className="header-right">
          <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => s.undo()}>
            <Icon.undo />
          </button>
          <button className="icon-btn" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => s.redo()}>
            <Icon.redo />
          </button>
          <button className="btn" onClick={() => importRef.current?.click()}>
            Import
          </button>
          <button className="btn primary" onClick={() => setShowExport(true)}>
            Export
          </button>
        </div>
      </header>

      <main className="workspace-grid" ref={gridRef} style={{ '--left-w': `${layout.left}%`, '--top-h': `${layout.top}%` } as React.CSSProperties}>
        <div className="splitter x" style={{ left: `calc(${layout.left}% + 2px)`, height: `${layout.top}%` }} onPointerDown={dragSplit('x')} />
        <div className="splitter y" style={{ top: `calc(${layout.top}% + 2px)` }} onPointerDown={dragSplit('y')} />
        <div className="panel" style={{ gridArea: 'left' }}>
          <div className="panel-tabs">
            {PANEL_TABS.map((t) => (
              <button key={t.id} className={`panel-tab ${activePanel === t.id ? 'active' : ''}`} onClick={() => useStore.getState().setUI({ activePanel: t.id })}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="panel-body">
            {activePanel === 'effectControls' && <EffectControls />}
            {activePanel === 'autoEdit' && <AutoEditPanel />}
            {activePanel === 'beats' && <BeatPanel />}
            {activePanel === 'captions' && <CaptionsPanel />}
          </div>
        </div>
        <ProgramMonitor />
        <ProjectPanel />
        <div className="timeline-wrap">
          <ToolsBar />
          <Timeline />
          <AudioMeters />
        </div>
      </main>

      <footer className="statusbar">
        {busy ? (
          <span className="busy">
            <span className={`progress ${busy.progress < 0 ? 'indeterminate' : ''}`}>
              <div style={{ width: `${Math.max(0, busy.progress) * 100}%` }} />
            </span>
            {busy.label}
          </span>
        ) : (
          <span>{status}</span>
        )}
        <span style={{ marginLeft: 'auto' }}>{selectionCount ? `${selectionCount} selected` : ''}</span>
        <span>Press ? for shortcuts</span>
      </footer>

      {showExport && <ExportDialog onClose={() => setShowExport(false)} />}
      {showHelp && <HelpDialog onClose={() => setShowHelp(false)} />}
    </div>
  );
}

function HelpDialog({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ['Space / K', 'Play-stop / pause'],
    ['J / L', 'Shuttle reverse / forward (press again for faster)'],
    ['← / →', 'Step 1 frame (Shift: 5 frames)'],
    ['↑ / ↓', 'Previous / next edit point'],
    ['V / B / C / H', 'Selection / Ripple / Razor / Hand tool'],
    ['Ctrl+K', 'Add edit (split at playhead)'],
    ['Delete / Shift+Delete', 'Delete / ripple delete'],
    ['M', 'Add marker'],
    ['S', 'Toggle snapping'],
    ['+ / − or Ctrl+wheel', 'Zoom timeline'],
    ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'],
    ['Ctrl+E', 'Export'],
  ];
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog">
        <h3>Keyboard Shortcuts & Workflow</h3>
        <div className="body">
          <div style={{ display: 'grid', gridTemplateColumns: '170px 1fr', gap: '6px 12px' }}>
            {rows.map(([a, b]) => (
              <Fragment key={a}>
                <span className="timecode" style={{ fontSize: 12 }}>
                  {a}
                </span>
                <span>{b}</span>
              </Fragment>
            ))}
          </div>
          <div className="hint">
            <b>Quick start:</b> import a song and some clips → <b>Auto Edit</b> → Auto Edit. Or work by hand: drag media to the timeline, then use <b>Beat Sync</b> to detect beats, mark them, cut on them and
            add transitions. <b>Captions</b> generates subtitles from speech.
          </div>
        </div>
        <div className="foot">
          <button className="btn primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
