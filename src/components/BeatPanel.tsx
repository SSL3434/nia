import { useState } from 'react';
import { useStore } from '../store';
import type { BeatAnalysis, TransitionType } from '../types';
import { analyseMedia, beatMarkersForClip, cutOnBeats, findMusicClip, rescaleTempo, snapCutsToBeats, transitionsOnBeats } from '../engine/actions';
import { Seg, SliderRow } from './Controls';
import { Icon } from './Icons';
import { TRANSITIONS } from './ProjectPanel';

export function BeatPanel() {
  const media = useStore((s) => s.media);
  const clips = useStore((s) => s.clips);
  const selection = useStore((s) => s.selection);
  const markers = useStore((s) => s.markers);
  const beatFx = useStore((s) => s.beatFx);
  const busy = useStore((s) => s.busy);
  const musicClip = findMusicClip();
  const [mediaId, setMediaId] = useState<string>('');
  const audioMedia = media.filter((m) => m.hasAudio);
  const target = media.find((m) => m.id === (mediaId || musicClip?.mediaId)) ?? audioMedia.find((m) => m.kind === 'audio') ?? audioMedia[0];
  const analysis = target?.analysis;
  const [marks, setMarks] = useState({ beats: true, downbeats: true, onsets: false });
  const [offsetMs, setOffsetMs] = useState(0);
  const [cutEvery, setCutEvery] = useState(2);
  const [cutDown, setCutDown] = useState(false);
  const [trType, setTrType] = useState<TransitionType | 'mixed'>('zoomPunch');
  const [trDown, setTrDown] = useState(true);
  const [trLen, setTrLen] = useState(0.5);
  const [minBpm, setMinBpm] = useState(70);
  const [maxBpm, setMaxBpm] = useState(180);

  const beatCount = markers.filter((m) => m.kind === 'beat' || m.kind === 'downbeat').length;
  const s = useStore.getState();

  const placeMarkers = (a: BeatAnalysis) => {
    const st = useStore.getState();
    let clip = st.clips.find((c) => c.mediaId === target!.id && st.tracks.find((t) => t.id === c.trackId)?.kind === 'audio') ?? st.clips.find((c) => c.mediaId === target!.id);
    if (!clip) {
      const id = st.addClip(target!.id, { start: 0 });
      clip = useStore.getState().clips.find((c) => c.id === id);
    }
    if (!clip) return;
    const mk = beatMarkersForClip(clip, a, { ...marks, offsetMs });
    st.setMarkers(['beat', 'downbeat', 'onset'], mk);
    st.setUI({ status: `Placed ${mk.length} beat markers` });
  };

  const selectedVideo = clips.filter((c) => selection.includes(c.id) && s.tracks.find((t) => t.id === c.trackId)?.kind === 'video').map((c) => c.id);
  const v1 = clips.filter((c) => c.trackId === 'V1').map((c) => c.id);

  return (
    <div className="panel-pad stack">
      <div className="card">
        <h4>
          <Icon.music /> 1 · Detect beats
        </h4>
        {audioMedia.length === 0 ? (
          <div className="hint">Import a song (or any clip with audio) to detect its tempo and beats.</div>
        ) : (
          <>
            <div className="field">
              <span>Music source</span>
              <select value={target?.id ?? ''} onChange={(e) => setMediaId(e.target.value)}>
                {audioMedia.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} {m.analysis ? `· ${m.analysis.bpm} BPM` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid2">
              <label className="field">
                <span>Min BPM</span>
                <input type="number" value={minBpm} onChange={(e) => setMinBpm(Number(e.target.value))} />
              </label>
              <label className="field">
                <span>Max BPM</span>
                <input type="number" value={maxBpm} onChange={(e) => setMaxBpm(Number(e.target.value))} />
              </label>
            </div>
            <button className="btn primary" disabled={!!busy || !target} onClick={() => target && analyseMedia(target, { minBpm, maxBpm })}>
              {analysis ? 'Re-analyse' : 'Detect Beats'}
            </button>
            {analysis && target && (
              <>
                <div className="flex" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <div className="big-number">{analysis.bpm}</div>
                    <div className="hint">BPM · {analysis.beats.length} beats · {analysis.downbeats.length} bars</div>
                  </div>
                  <div className="flex">
                    <button className="btn small" title="Tempo detected twice too fast" onClick={() => s.updateMedia(target.id, { analysis: rescaleTempo(analysis, 0.5) })}>
                      ½×
                    </button>
                    <button className="btn small" title="Tempo detected twice too slow" onClick={() => s.updateMedia(target.id, { analysis: rescaleTempo(analysis, 2) })}>
                      2×
                    </button>
                  </div>
                </div>
                <BeatStrip a={analysis} duration={target.duration} />
              </>
            )}
          </>
        )}
      </div>

      <div className="card">
        <h4>
          <Icon.marker /> 2 · Mark beats on the timeline
        </h4>
        <div className="flex">
          <label className="flex">
            <input type="checkbox" checked={marks.beats} onChange={(e) => setMarks({ ...marks, beats: e.target.checked })} /> Every beat
          </label>
          <label className="flex">
            <input type="checkbox" checked={marks.downbeats} onChange={(e) => setMarks({ ...marks, downbeats: e.target.checked })} /> Downbeats (bar)
          </label>
          <label className="flex">
            <input type="checkbox" checked={marks.onsets} onChange={(e) => setMarks({ ...marks, onsets: e.target.checked })} /> Strong hits
          </label>
        </div>
        <SliderRow label="Sync offset" value={offsetMs} min={-200} max={200} step={5} onChange={(v) => setOffsetMs(v)} format={(v) => `${v.toFixed(0)} ms`} />
        <div className="flex">
          <button className="btn primary" disabled={!analysis} onClick={() => analysis && placeMarkers(analysis)}>
            Mark Beats
          </button>
          <button className="btn" disabled={!beatCount} onClick={() => s.clearMarkers(['beat', 'downbeat', 'onset'])}>
            Clear beat markers
          </button>
        </div>
        <div className="hint">Markers snap clips, the playhead and razor cuts. {beatCount ? `${beatCount} beat markers on timeline.` : ''}</div>
      </div>

      <div className="card">
        <h4>
          <Icon.scissors /> 3 · Edit to the beat
        </h4>
        <div className="flex">
          <span className="hint">Cut every</span>
          <Seg value={cutEvery} onChange={setCutEvery} options={[1, 2, 4, 8].map((n) => ({ value: n, label: `${n}` }))} />
          <span className="hint">{cutDown ? 'bars' : 'beats'}</span>
          <label className="flex">
            <input type="checkbox" checked={cutDown} onChange={(e) => setCutDown(e.target.checked)} /> bars
          </label>
        </div>
        <div className="flex">
          <button className="btn" disabled={!beatCount || !(selectedVideo.length || v1.length)} onClick={() => cutOnBeats(selectedVideo.length ? selectedVideo : v1, cutEvery, cutDown)}>
            Cut {selectedVideo.length ? 'selected' : 'V1'} clips on beats
          </button>
          <button className="btn" disabled={!beatCount} onClick={() => snapCutsToBeats(0.35)}>
            Snap existing cuts to beats
          </button>
        </div>
        <div className="field">
          <span>Transition at beat cuts</span>
          <div className="flex">
            <select value={trType} onChange={(e) => setTrType(e.target.value as TransitionType | 'mixed')}>
              <option value="mixed">Mixed (auto)</option>
              {TRANSITIONS.map((t) => (
                <option key={t.type} value={t.type}>
                  {t.name}
                </option>
              ))}
            </select>
            <label className="flex">
              <input type="checkbox" checked={trDown} onChange={(e) => setTrDown(e.target.checked)} /> downbeats only
            </label>
          </div>
        </div>
        <SliderRow label="Length (beats)" value={trLen} min={0.125} max={2} step={0.125} onChange={setTrLen} format={(v) => `${v}`} />
        <button className="btn primary" disabled={!beatCount} onClick={() => transitionsOnBeats(trType, trDown, trLen)}>
          Add transitions on the beat
        </button>
      </div>

      <div className="card">
        <h4>
          <Icon.bolt /> Beat FX (reacts to beat markers)
        </h4>
        <SliderRow label="Zoom pulse" value={beatFx.zoomPulse} min={0} max={1} step={0.01} onChange={(v) => s.setBeatFx({ zoomPulse: v })} />
        <SliderRow label="Flash (bars)" value={beatFx.flash} min={0} max={1} step={0.01} onChange={(v) => s.setBeatFx({ flash: v })} />
        <SliderRow label="Shake" value={beatFx.shake} min={0} max={1} step={0.01} onChange={(v) => s.setBeatFx({ shake: v })} />
      </div>
    </div>
  );
}

function BeatStrip({ a, duration }: { a: BeatAnalysis; duration: number }) {
  const n = a.energy.length;
  const down = new Set(a.downbeats);
  return (
    <div className="beat-strip">
      <svg viewBox={`0 0 ${Math.max(1, duration)} 1`} preserveAspectRatio="none" style={{ width: '100%', height: '100%', display: 'block' }}>
        <path
          d={`M0,1 ${a.energy.map((e, i) => `L${(i / Math.max(1, n)) * duration},${1 - e * 0.9}`).join(' ')} L${duration},1 Z`}
          fill="#33a38e55"
        />
        {a.beats.map((b) => (
          <line key={b} x1={b} x2={b} y1={down.has(b) ? 0 : 0.55} y2={1} stroke={down.has(b) ? '#ff6a3d' : '#3fb8d9'} strokeWidth={duration / 600} />
        ))}
      </svg>
    </div>
  );
}
