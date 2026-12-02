import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { clearAll } from '../engine/persist';
import { player } from '../engine/player';
import * as transport from '../engine/transport';
import { ProgramMonitor } from './ProgramMonitor';
import { Timeline } from './Timeline';
import { MediaBin } from './ProjectPanel';
import { EffectControls } from './EffectControls';
import { AutoEditPanel } from './AutoEditPanel';
import { AutoClipsPanel } from './AutoClipsPanel';
import { BeatPanel } from './BeatPanel';
import { CaptionsPanel } from './CaptionsPanel';
import { Icon } from './Icons';
import { InstallButton } from './Install';
import { SEQ_PRESETS } from '../utils/presets';

type Sheet = 'media' | 'edit' | 'auto' | 'clips' | 'beats' | 'captions';

const TABS: { id: Sheet; label: string; icon: keyof typeof Icon }[] = [
  { id: 'media', label: 'Media', icon: 'film' },
  { id: 'edit', label: 'Edit', icon: 'sliders' },
  { id: 'auto', label: 'Auto Edit', icon: 'bolt' },
  { id: 'clips', label: 'Clips', icon: 'scissors' },
  { id: 'beats', label: 'Beats', icon: 'music' },
  { id: 'captions', label: 'Captions', icon: 'cc' },
];

/** Phone layout: monitor on top, timeline below, panels in a bottom sheet opened from a tab bar. */
export function MobileShell({ onImport, onExport }: { onImport: () => void; onExport: () => void }) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const busy = useStore((s) => s.busy);
  const status = useStore((s) => s.status);
  const hasMedia = useStore((s) => s.media.length > 0);
  const seq = useStore((s) => s.sequence);
  const s = useStore.getState();

  // Show a status message briefly after actions.
  const [toast, setToast] = useState('');
  useEffect(() => {
    if (!status || status === 'Ready') return;
    setToast(status);
    const t = setTimeout(() => setToast(''), 2600);
    return () => clearTimeout(t);
  }, [status]);

  const title = TABS.find((t) => t.id === sheet)?.label ?? '';

  return (
    <div className="phone">
      <header className="m-top">
        <div className="brand">
          <div className="brand-logo">Ns</div>
        </div>
        <button className="icon-btn" title="Undo" disabled={!canUndo} onClick={() => s.undo()}>
          <Icon.undo />
        </button>
        <button className="icon-btn" title="Redo" disabled={!canRedo} onClick={() => s.redo()}>
          <Icon.redo />
        </button>
        <div style={{ flex: 1 }} />
        <InstallButton compact />
        <button className="btn" onClick={onImport}>
          <Icon.import /> Import
        </button>
        <button className="btn primary" onClick={onExport}>
          Export
        </button>
      </header>

      <ProgramMonitor />
      <Timeline />

      {(busy || toast) && (
        <div className="m-status">
          {busy ? (
            <>
              <span className={`progress ${busy.progress < 0 ? 'indeterminate' : ''}`}>
                <div style={{ width: `${Math.max(0, busy.progress) * 100}%` }} />
              </span>
              <span>{busy.label}</span>
            </>
          ) : (
            <span>{toast}</span>
          )}
        </div>
      )}

      {sheet && (
        <>
          <div className="m-scrim" onClick={() => setSheet(null)} />
          <section className="m-sheet" role="dialog" aria-label={title}>
            <div className="m-sheet-head">
              <span className="m-grabber" />
              <b>{title}</b>
              <button className="icon-btn" title="Close" onClick={() => setSheet(null)}>
                <Icon.close />
              </button>
            </div>
            <div className="m-sheet-body">
              {sheet === 'media' && (
                <div>
                  <MediaBin />
                  {hasMedia && <div className="hint" style={{ padding: '0 12px 8px' }}>Tap + to add a clip to the end of the timeline.</div>}
                  <div className="panel-pad stack" style={{ borderTop: '1px solid var(--line-soft)' }}>
                    <label className="field">
                      <span>Video format</span>
                      <select
                        value={`${seq.width}x${seq.height}`}
                        onChange={(e) => {
                          const p = SEQ_PRESETS.find((x) => `${x.width}x${x.height}` === e.target.value);
                          if (!p) return;
                          s.checkpoint();
                          s.setSequence({ width: p.width, height: p.height });
                        }}
                      >
                        {SEQ_PRESETS.map((p) => (
                          <option key={p.label} value={`${p.width}x${p.height}`}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      className="btn danger"
                      onClick={async () => {
                        if (!confirm('Start a new project? The current project and its media will be removed from this phone.')) return;
                        transport.pause();
                        await clearAll();
                        useStore.getState().newProject();
                        player.setMedia([]);
                        setSheet(null);
                      }}
                    >
                      New project
                    </button>
                  </div>
                </div>
              )}
              {sheet === 'edit' && <EffectControls />}
              {sheet === 'auto' && <AutoEditPanel />}
              {sheet === 'clips' && <AutoClipsPanel onOpened={() => setSheet(null)} />}
              {sheet === 'beats' && <BeatPanel />}
              {sheet === 'captions' && <CaptionsPanel />}
            </div>
          </section>
        </>
      )}

      <nav className="m-tabbar">
        {TABS.map((t) => {
          const I = Icon[t.icon];
          return (
            <button key={t.id} className={`m-tab ${sheet === t.id ? 'active' : ''}`} onClick={() => setSheet(sheet === t.id ? null : t.id)}>
              <I />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
