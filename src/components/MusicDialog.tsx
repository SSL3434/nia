import { useState } from 'react';
import { useStore } from '../store';
import { MUSIC_STYLES, type MusicStyle } from '../engine/musicGen';
import { createMusic } from '../engine/music';
import { Seg } from './Controls';

/** Compose an original backing track and add it to the project. */
export function MusicDialog({ onClose }: { onClose: () => void }) {
  const [style, setStyle] = useState<MusicStyle>('chill');
  const [seconds, setSeconds] = useState(60);
  const [working, setWorking] = useState(false);
  const [addToTimeline, setAddToTimeline] = useState(true);

  const create = async () => {
    setWorking(true);
    const m = await createMusic(style, seconds);
    setWorking(false);
    if (m && addToTimeline) {
      const s = useStore.getState();
      const busyA1 = s.clips.some((c) => c.trackId === 'A1');
      const track = s.tracks.find((t) => t.kind === 'audio' && !t.locked && !s.clips.some((c) => c.trackId === t.id))?.id ?? (busyA1 ? 'A2' : 'A1');
      const id = s.addClip(m.id, { trackId: track, start: 0 });
      if (id) useStore.getState().updateClip(id, { volume: 0.35, fadeIn: 0.5, fadeOut: 2 }, false);
    }
    if (m) onClose();
  };

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !working && onClose()}>
      <div className="dialog">
        <h3>Create music</h3>
        <div className="body">
          <div className="hint">
            Composes an original instrumental track on your device. It's yours to use anywhere (no copyright claims), and its beats are known exactly, so
            Auto Edit and Beat Sync line up perfectly.
          </div>
          <div className="music-styles">
            {MUSIC_STYLES.map((m) => (
              <button key={m.id} className={`music-style ${style === m.id ? 'active' : ''}`} onClick={() => setStyle(m.id)}>
                <b>{m.name}</b>
                <span>
                  {m.mood} · {m.bpm} BPM
                </span>
              </button>
            ))}
          </div>
          <div className="field">
            <span>Length</span>
            <Seg value={seconds} onChange={setSeconds} options={[30, 60, 120, 180].map((n) => ({ value: n, label: n < 60 ? `${n}s` : `${n / 60} min` }))} />
          </div>
          <label className="flex">
            <input type="checkbox" checked={addToTimeline} onChange={(e) => setAddToTimeline(e.target.checked)} /> Add it under my video (quiet, with fades)
          </label>
        </div>
        <div className="foot">
          <button className="btn" onClick={onClose} disabled={working}>
            Cancel
          </button>
          <button className="btn primary" onClick={create} disabled={working}>
            {working ? 'Composing…' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  );
}
