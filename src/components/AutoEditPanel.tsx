import { useEffect, useState } from 'react';
import { useStore } from '../store';
import type { TransitionType } from '../types';
import { autoMontage, removeSilence, sceneEditDetect } from '../engine/actions';
import type { CutPacing, SourceOrder, TransitionMode } from '../engine/autoEdit';
import { Seg, SliderRow } from './Controls';
import { Icon } from './Icons';
import { TRANSITIONS } from './ProjectPanel';
import { shortTime } from '../utils/time';

export function AutoEditPanel() {
  const media = useStore((s) => s.media);
  const clips = useStore((s) => s.clips);
  const selection = useStore((s) => s.selection);
  const busy = useStore((s) => s.busy);
  const music = media.filter((m) => m.kind === 'audio');
  const visual = media.filter((m) => m.kind === 'video' || m.kind === 'image');

  const [musicId, setMusicId] = useState('');
  const [sources, setSources] = useState<string[] | null>(null);
  const [pacing, setPacing] = useState<CutPacing>('auto');
  const [order, setOrder] = useState<SourceOrder>('sequential');
  const [transition, setTransition] = useState<TransitionType | 'mixed' | 'none'>('mixed');
  const [trMode, setTrMode] = useState<TransitionMode>('downbeats');
  const [maxLen, setMaxLen] = useState(30);
  const [beatFx, setBeatFx] = useState(true);
  const [keepAudio, setKeepAudio] = useState(false);
  const [seed, setSeed] = useState(7);

  const [thresh, setThresh] = useState(-38);
  const [minSil, setMinSil] = useState(0.45);
  const [pad, setPad] = useState(0.12);
  const [sens, setSens] = useState(0.5);

  useEffect(() => {
    if (!musicId && music[0]) setMusicId(music[0].id);
  }, [music, musicId]);
  const chosen = sources ?? visual.map((m) => m.id);
  const musicItem = media.find((m) => m.id === musicId);

  const selectedClips = clips.filter((c) => selection.includes(c.id));
  const selectedWithAudio = selectedClips.filter((c) => media.find((m) => m.id === c.mediaId)?.hasAudio).map((c) => c.id);
  const selectedVideo = selectedClips.filter((c) => media.find((m) => m.id === c.mediaId)?.kind === 'video').map((c) => c.id);

  return (
    <div className="panel-pad stack">
      <div className="card">
        <h4>
          <Icon.wand /> Auto Edit to Music
        </h4>
        <div className="hint">
          Detects the beat of your song and builds a montage on V1 that cuts on the beat, with transitions on the downbeats and the song on A1.
        </div>
        {music.length === 0 || visual.length === 0 ? (
          <div className="hint" style={{ color: '#e0b04a' }}>
            Import at least one song and one video/image to use Auto Edit.
          </div>
        ) : null}
        <div className="field">
          <span>Music</span>
          <select value={musicId} onChange={(e) => setMusicId(e.target.value)}>
            {music.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} {m.analysis ? `· ${m.analysis.bpm} BPM` : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <span>Footage ({chosen.length} selected)</span>
          <div style={{ maxHeight: 110, overflow: 'auto', display: 'grid', gap: 2 }}>
            {visual.map((m) => (
              <label key={m.id} className="flex" style={{ flexWrap: 'nowrap' }}>
                <input
                  type="checkbox"
                  checked={chosen.includes(m.id)}
                  onChange={(e) => setSources(e.target.checked ? [...chosen, m.id] : chosen.filter((x) => x !== m.id))}
                />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</span>
                <span className="hint">{shortTime(m.duration)}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="field">
          <span>Cut pacing</span>
          <Seg
            value={pacing}
            onChange={setPacing}
            options={[
              { value: 'auto', label: 'Auto (energy)' },
              { value: 1, label: '1 beat' },
              { value: 2, label: '2' },
              { value: 4, label: '4' },
              { value: 8, label: '8' },
            ]}
          />
        </div>
        <div className="field">
          <span>Shot selection</span>
          <Seg
            value={order}
            onChange={setOrder}
            options={[
              { value: 'sequential', label: 'In order' },
              { value: 'shuffle', label: 'Shuffle' },
              { value: 'best', label: 'Most action' },
            ]}
          />
        </div>
        <div className="grid2">
          <label className="field">
            <span>Transitions</span>
            <select value={transition} onChange={(e) => setTransition(e.target.value as TransitionType | 'mixed' | 'none')}>
              <option value="none">None (hard cuts)</option>
              <option value="mixed">Mixed (auto)</option>
              {TRANSITIONS.map((t) => (
                <option key={t.type} value={t.type}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Where</span>
            <select value={trMode} onChange={(e) => setTrMode(e.target.value as TransitionMode)}>
              <option value="downbeats">On downbeats</option>
              <option value="all">Every cut</option>
            </select>
          </label>
        </div>
        <SliderRow label="Length" value={maxLen} min={0} max={Math.max(10, Math.ceil(musicItem?.duration ?? 180))} step={1} onChange={setMaxLen} format={(v) => (v === 0 ? 'Full' : `${v.toFixed(0)}s`)} />
        <div className="flex">
          <label className="flex">
            <input type="checkbox" checked={beatFx} onChange={(e) => setBeatFx(e.target.checked)} /> Beat FX (zoom pulse + flash)
          </label>
          <label className="flex">
            <input type="checkbox" checked={keepAudio} onChange={(e) => setKeepAudio(e.target.checked)} /> Keep clip audio
          </label>
        </div>
        <div className="flex">
          <button
            className="btn primary"
            disabled={!!busy || !musicItem || !chosen.length}
            onClick={() =>
              autoMontage({ musicMediaId: musicId, sourceIds: chosen, pacing, order, transition, transitionMode: trMode, maxLength: maxLen, beatFx, keepClipAudio: keepAudio, seed })
            }
          >
            <Icon.bolt /> Auto Edit
          </button>
          <button
            className="btn"
            disabled={!!busy || !musicItem || !chosen.length}
            title="Try a different arrangement"
            onClick={() => {
              const next = seed + 1;
              setSeed(next);
              autoMontage({ musicMediaId: musicId, sourceIds: chosen, pacing, order: order === 'sequential' ? 'shuffle' : order, transition, transitionMode: trMode, maxLength: maxLen, beatFx, keepClipAudio: keepAudio, seed: next });
            }}
          >
            Remix ↻
          </button>
        </div>
        <div className="hint">Replaces V1 and A1. Undo with Ctrl+Z. Everything stays editable by hand afterwards.</div>
      </div>

      <div className="card">
        <h4>
          <Icon.wave /> Remove Silence (jump cuts)
        </h4>
        <div className="hint">For talking clips: removes pauses from the selected clip(s) and closes the gaps.</div>
        <SliderRow label="Threshold" value={thresh} min={-60} max={-15} step={1} onChange={setThresh} format={(v) => `${v} dB`} />
        <SliderRow label="Min silence" value={minSil} min={0.15} max={2} step={0.05} onChange={setMinSil} format={(v) => `${v.toFixed(2)}s`} />
        <SliderRow label="Padding" value={pad} min={0} max={0.5} step={0.01} onChange={setPad} format={(v) => `${v.toFixed(2)}s`} />
        <button className="btn primary" disabled={!!busy || !selectedWithAudio.length} onClick={() => removeSilence(selectedWithAudio, { thresholdDb: thresh, minSilence: minSil, padding: pad })}>
          Remove silence from {selectedWithAudio.length || 'selected'} clip(s)
        </button>
      </div>

      <div className="card">
        <h4>
          <Icon.film /> Scene Edit Detection
        </h4>
        <div className="hint">Finds the shot changes in the selected video clip(s) and cuts them apart. Also powers "Most action" shot selection.</div>
        <SliderRow label="Sensitivity" value={sens} min={0} max={1} step={0.05} onChange={setSens} />
        <button className="btn primary" disabled={!!busy || !selectedVideo.length} onClick={() => sceneEditDetect(selectedVideo, sens)}>
          Detect scenes in {selectedVideo.length || 'selected'} clip(s)
        </button>
      </div>
    </div>
  );
}
