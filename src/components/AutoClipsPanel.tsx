import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { cancelClipExport, exportClips, findAutoClips, openClip, type ClipFormat, type ClipMusic } from '../engine/autoClipsRunner';
import { WHISPER_MODELS } from '../engine/transcribe';
import { isPhoneNow } from '../utils/device';
import { shortTime } from '../utils/time';
import { Seg, SliderRow } from './Controls';
import { MUSIC_STYLES } from '../engine/musicGen';
import type { MusicChoice } from '../engine/music';
import { Icon } from './Icons';

const LENGTHS = [15, 30, 60, 90];
const COUNTS = [3, 5, 8, 10];

export function AutoClipsPanel({ onOpened }: { onOpened?: () => void }) {
  const media = useStore((s) => s.media);
  const busy = useStore((s) => s.busy);
  const result = useStore((s) => s.autoClips);
  const videos = media.filter((m) => m.kind === 'video');
  const longest = [...videos].sort((a, b) => b.duration - a.duration)[0];

  const [mediaId, setMediaId] = useState('');
  const [targetLen, setTargetLen] = useState(30);
  const [count, setCount] = useState(5);
  const [format, setFormat] = useState<ClipFormat>('vertical');
  const [captions, setCaptions] = useState(() => !isPhoneNow());
  const [removeSilence, setRemoveSilence] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [musicChoice, setMusicChoice] = useState<MusicChoice>('none');
  const [musicDb, setMusicDb] = useState(-14);
  const [duck, setDuck] = useState(true);
  const music: ClipMusic | undefined =
    musicChoice === 'none' ? undefined : { choice: musicChoice, level: Math.pow(10, musicDb / 20), duck };
  const audioMedia = media.filter((m) => m.kind === 'audio');

  useEffect(() => {
    if (!videos.some((v) => v.id === mediaId) && longest) setMediaId(longest.id);
  }, [videos, mediaId, longest]);

  const source = media.find((m) => m.id === mediaId);
  const resultMedia = result && media.find((m) => m.id === result.mediaId);

  const run = () =>
    findAutoClips({
      mediaId,
      targetLen,
      count,
      format,
      captions,
      removeSilence,
      model: WHISPER_MODELS[isPhoneNow() ? 0 : 1].id,
    });

  const exportList = async (ids: string[]) => {
    if (!result) return;
    setExporting(true);
    await exportClips(result, result.suggestions.filter((s) => ids.includes(s.id)), music);
    setExporting(false);
  };

  return (
    <div className="panel-pad stack">
      <div className="card">
        <h4>
          <Icon.scissors /> Auto Clips: long video → short clips
        </h4>
        <div className="hint">
          Finds the most engaging moments in a long video (loud reactions, action, strong opening lines), cuts them cleanly between sentences, reframes them
          for Reels / TikTok / Shorts and adds captions.
        </div>
        {videos.length === 0 ? (
          <div className="hint" style={{ color: '#e0b04a' }}>
            Import a video (a podcast, vlog, stream, game, talk…) to get started.
          </div>
        ) : (
          <>
            <label className="field">
              <span>Video</span>
              <select value={mediaId} onChange={(e) => setMediaId(e.target.value)}>
                {videos.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} · {shortTime(v.duration)}
                  </option>
                ))}
              </select>
            </label>
            <div className="field">
              <span>Clip length</span>
              <Seg value={targetLen} onChange={setTargetLen} options={LENGTHS.map((l) => ({ value: l, label: `~${l}s` }))} />
            </div>
            <div className="field">
              <span>How many clips</span>
              <Seg value={count} onChange={setCount} options={COUNTS.map((c) => ({ value: c, label: `${c}` }))} />
            </div>
            <div className="field">
              <span>Format</span>
              <Seg
                value={format}
                onChange={setFormat}
                options={[
                  { value: 'vertical', label: '9:16 Vertical' },
                  { value: 'square', label: '1:1 Square' },
                  { value: 'original', label: 'Original' },
                ]}
              />
            </div>
            <label className="flex">
              <input type="checkbox" checked={captions} onChange={(e) => setCaptions(e.target.checked)} /> Captions + smarter picks (transcribes speech; slower)
            </label>
            <label className="flex">
              <input type="checkbox" checked={removeSilence} onChange={(e) => setRemoveSilence(e.target.checked)} /> Remove pauses (jump cuts)
            </label>
            <label className="field">
              <span>Background music (optional)</span>
              <select value={musicChoice} onChange={(e) => setMusicChoice(e.target.value)}>
                <option value="none">No music</option>
                <optgroup label="Create original music (free to use)">
                  {MUSIC_STYLES.map((m) => (
                    <option key={m.id} value={`gen:${m.id}`}>
                      {m.name} · {m.bpm} BPM
                    </option>
                  ))}
                </optgroup>
                {audioMedia.length > 0 && (
                  <optgroup label="Your music">
                    {audioMedia.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            {musicChoice !== 'none' && (
              <>
                <SliderRow label="Music level" value={musicDb} min={-30} max={0} step={1} onChange={setMusicDb} format={(v) => `${v.toFixed(0)} dB`} />
                <label className="flex">
                  <input type="checkbox" checked={duck} onChange={(e) => setDuck(e.target.checked)} /> Lower the music while people talk
                </label>
                {musicChoice.startsWith('gen:') && <div className="hint">An original track is composed on your device the first time, then reused.</div>}
              </>
            )}
            <button className="btn primary" disabled={!!busy || !source} onClick={run}>
              <Icon.bolt /> Find best clips
            </button>
            {source && source.duration < targetLen * 1.5 && (
              <div className="hint">This video is short, so you'll get one or two clips. Auto Clips works best on videos several minutes long.</div>
            )}
          </>
        )}
      </div>

      {result && resultMedia && (
        <div className="stack">
          <div className="flex" style={{ justifyContent: 'space-between' }}>
            <b style={{ color: '#eee' }}>
              {result.suggestions.length} clips from {resultMedia.name}
            </b>
            {exporting ? (
              <button className="btn small danger" onClick={cancelClipExport}>
                Stop export
              </button>
            ) : (
              <button className="btn small primary" disabled={!!busy || !result.suggestions.length} onClick={() => exportList(result.suggestions.map((s) => s.id))}>
                Export all
              </button>
            )}
          </div>
          {result.note && <div className="hint" style={{ color: '#e0b04a' }}>{result.note}</div>}
          {result.suggestions.length === 0 && <div className="empty">No clear moments found. Try a shorter clip length.</div>}
          {result.suggestions.map((s, i) => (
            <div key={s.id} className="clip-card">
              <div className={`clip-thumb ${result.options.format}`} style={result.thumbs[s.id] ? { backgroundImage: `url(${result.thumbs[s.id]})` } : undefined}>
                <span className={`clip-score ${s.score >= 85 ? 'hi' : s.score >= 70 ? 'mid' : ''}`}>{s.score}</span>
              </div>
              <div className="clip-info">
                <div className="clip-title">
                  {i + 1}. {s.title}
                </div>
                <div className="hint">
                  {shortTime(s.start)} – {shortTime(s.end)} · {Math.round(s.end - s.start)}s
                </div>
                <div className="flex" style={{ gap: 4 }}>
                  {s.reasons.map((r) => (
                    <span key={r} className="chip">
                      {r}
                    </span>
                  ))}
                </div>
                {s.text && <div className="clip-text">“{s.text}”</div>}
                <div className="flex">
                  <button
                    className="btn small"
                    disabled={!!busy}
                    onClick={async () => {
                      await openClip(result, s, true, music);
                      onOpened?.();
                    }}
                  >
                    Open in timeline
                  </button>
                  <button className="btn small" disabled={!!busy} onClick={() => exportList([s.id])}>
                    Export
                  </button>
                </div>
              </div>
            </div>
          ))}
          <div className="hint">
            “Open in timeline” replaces the current timeline with that clip so you can tweak it (Ctrl+Z / Undo brings your previous edit back). Exports keep your
            timeline as it is. The score compares moments within this video.
          </div>
        </div>
      )}
    </div>
  );
}
