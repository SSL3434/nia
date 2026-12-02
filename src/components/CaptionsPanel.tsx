import { useRef, useState } from 'react';
import { useStore } from '../store';
import type { CaptionPreset } from '../types';
import { mixTimelineAudio, transcribe, WHISPER_MODELS } from '../engine/transcribe';
import { parseSubtitles, toSRT, toVTT } from '../engine/captions';
import { download } from '../engine/exporter';
import { uid } from '../utils/id';
import { shortTime } from '../utils/time';
import * as transport from '../engine/transport';
import { Section, SliderRow } from './Controls';
import { Icon } from './Icons';
import { isPhoneNow } from '../utils/device';

const LANGUAGES: [string, string][] = [
  ['', 'Auto-detect'],
  ['english', 'English'],
  ['hebrew', 'Hebrew'],
  ['spanish', 'Spanish'],
  ['french', 'French'],
  ['german', 'German'],
  ['italian', 'Italian'],
  ['portuguese', 'Portuguese'],
  ['arabic', 'Arabic'],
  ['russian', 'Russian'],
  ['japanese', 'Japanese'],
  ['korean', 'Korean'],
  ['chinese', 'Chinese'],
  ['hindi', 'Hindi'],
  ['dutch', 'Dutch'],
  ['turkish', 'Turkish'],
];

const PRESETS: { id: CaptionPreset; name: string; preview: React.CSSProperties }[] = [
  { id: 'boldPop', name: 'Bold Pop', preview: { color: '#fff', WebkitTextStroke: '1px #000', fontWeight: 900 } },
  { id: 'karaoke', name: 'Karaoke', preview: { color: '#ffd400', fontWeight: 900 } },
  { id: 'boxed', name: 'Boxed', preview: { color: '#000', background: '#ffd400', padding: '0 4px', borderRadius: 3, fontWeight: 900 } },
  { id: 'classic', name: 'Classic', preview: { color: '#fff', background: '#000a', padding: '0 4px', fontWeight: 600 } },
  { id: 'minimal', name: 'Minimal', preview: { color: '#fff', fontWeight: 500, textShadow: '0 1px 4px #000' } },
];

export function CaptionsPanel() {
  const captions = useStore((s) => s.captions);
  const style = useStore((s) => s.captionStyle);
  const busy = useStore((s) => s.busy);
  const playhead = useStore((s) => s.playhead);
  const selection = useStore((s) => s.selection);
  const hasClips = useStore((s) => s.clips.length > 0);
  const [model, setModel] = useState(() => WHISPER_MODELS[isPhoneNow() ? 0 : 1].id);
  const [lang, setLang] = useState('');
  const [wordLevel, setWordLevel] = useState(true);
  const [ignoreMusic, setIgnoreMusic] = useState(true);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const s = useStore.getState();

  const generate = async () => {
    setError('');
    const st = useStore.getState();
    st.setUI({ busy: { label: 'Mixing timeline audio…', progress: -1 } });
    try {
      const { samples, offset } = await mixTimelineAudio(st, { includeAudioTracks: !ignoreMusic });
      if (samples.length < 16000 * 0.5) throw new Error('No audible speech on the timeline. Add clips with audio (or untick "Ignore music tracks").');
      const caps = await transcribe(samples, { model, language: lang || undefined, wordLevel, maxChars: style.maxChars, offset }, (stage, p) =>
        useStore.getState().setUI({ busy: { label: `${stage}…`, progress: p } }),
      );
      useStore.getState().setCaptions(caps);
      useStore.getState().setUI({ busy: null, status: `Generated ${caps.length} captions` });
    } catch (e) {
      const msg = (e as Error).message;
      setError(msg);
      useStore.getState().setUI({ busy: null, status: `Captioning failed: ${msg}` });
    }
  };

  return (
    <div>
      <Section title={<span className="flex"><Icon.cc /> Auto Captions (speech to text)</span>}>
        <div className="hint">
          Transcribes your timeline locally in the browser with Whisper. The model downloads once (cached afterwards) — nothing is uploaded.
        </div>
        <div className="grid2">
          <label className="field">
            <span>Model</span>
            <select value={model} onChange={(e) => setModel(e.target.value)}>
              {WHISPER_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Language</span>
            <select value={lang} onChange={(e) => setLang(e.target.value)} disabled={model.endsWith('.en')}>
              {LANGUAGES.map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex">
          <label className="flex">
            <input type="checkbox" checked={wordLevel} onChange={(e) => setWordLevel(e.target.checked)} /> Word-level timing
          </label>
          <label className="flex">
            <input type="checkbox" checked={ignoreMusic} onChange={(e) => setIgnoreMusic(e.target.checked)} /> Ignore music tracks (A1–A3)
          </label>
        </div>
        <SliderRow label="Max chars" value={style.maxChars} min={8} max={80} step={1} onChange={(v) => s.setCaptionStyle({ maxChars: Math.round(v) })} format={(v) => v.toFixed(0)} />
        <button className="btn primary" disabled={!!busy || !hasClips} onClick={generate}>
          Generate Captions
        </button>
        {error && <div className="hint" style={{ color: '#ff8a84' }}>{error}</div>}
      </Section>

      <Section title="Caption Style">
        <div className="swatches">
          {PRESETS.map((p) => (
            <div key={p.id} className={`swatch ${style.preset === p.id ? 'active' : ''}`} onClick={() => s.setCaptionStyle({ preset: p.id })} title={p.name}>
              <span style={p.preview}>{p.name.split(' ')[0].toUpperCase()}</span>
            </div>
          ))}
        </div>
        <SliderRow label="Font size" value={style.fontSize} min={24} max={140} step={1} onChange={(v) => s.setCaptionStyle({ fontSize: v })} format={(v) => v.toFixed(0)} />
        <SliderRow label="Position" value={style.position * 100} min={8} max={95} step={1} onChange={(v) => s.setCaptionStyle({ position: v / 100 })} format={(v) => `${v.toFixed(0)}%`} />
        <SliderRow label="Outline" value={style.strokeWidth} min={0} max={20} step={0.5} onChange={(v) => s.setCaptionStyle({ strokeWidth: v })} format={(v) => v.toFixed(1)} />
        <div className="grid3">
          <label className="field">
            <span>Text</span>
            <input type="color" value={style.color} onChange={(e) => s.setCaptionStyle({ color: e.target.value })} />
          </label>
          <label className="field">
            <span>Highlight</span>
            <input type="color" value={style.highlight} onChange={(e) => s.setCaptionStyle({ highlight: e.target.value })} />
          </label>
          <label className="field">
            <span>Outline</span>
            <input type="color" value={style.strokeColor} onChange={(e) => s.setCaptionStyle({ strokeColor: e.target.value })} />
          </label>
        </div>
        <div className="flex">
          <label className="flex">
            <input type="checkbox" checked={style.uppercase} onChange={(e) => s.setCaptionStyle({ uppercase: e.target.checked })} /> UPPERCASE
          </label>
          <label className="flex">
            <input type="checkbox" checked={style.visible} onChange={(e) => s.setCaptionStyle({ visible: e.target.checked })} /> Show (burn into export)
          </label>
        </div>
      </Section>

      <Section
        title={`Transcript (${captions.length})`}
        right={
          <span className="flex">
            <button className="btn small" title="Add caption at playhead" onClick={() => s.addCaption({ start: playhead, end: playhead + 2, text: 'New caption' })}>
              + Add
            </button>
            <button className="btn small" onClick={() => fileRef.current?.click()}>
              Import
            </button>
            <button className="btn small" disabled={!captions.length} onClick={() => download(new Blob([toSRT(captions)], { type: 'text/plain' }), 'captions.srt')}>
              .srt
            </button>
            <button className="btn small" disabled={!captions.length} onClick={() => download(new Blob([toVTT(captions)], { type: 'text/vtt' }), 'captions.vtt')}>
              .vtt
            </button>
          </span>
        }
      >
        <input
          ref={fileRef}
          type="file"
          accept=".srt,.vtt,text/vtt"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            const caps = parseSubtitles(await f.text(), () => uid('cap'));
            s.setCaptions(caps);
            s.setUI({ status: `Imported ${caps.length} captions` });
          }}
        />
        {captions.length === 0 && <div className="hint">No captions yet. Generate them automatically, import an .srt/.vtt, or add them by hand.</div>}
        <div className="caption-list">
          {captions.map((c) => {
            const active = playhead >= c.start && playhead < c.end;
            return (
              <div key={c.id} className={`caption-row ${active || selection.includes(c.id) ? 'active' : ''}`}>
                <div className="times" onClick={() => transport.seek(c.start + 0.001)}>
                  {shortTime(c.start)}
                  <br />
                  {shortTime(c.end)}
                </div>
                <textarea
                  key={c.text}
                  defaultValue={c.text}
                  rows={1}
                  onKeyDown={(e) => e.stopPropagation()}
                  onBlur={(e) => e.target.value !== c.text && s.updateCaption(c.id, { text: e.target.value })}
                />
                <button className="icon-btn" title="Delete" onClick={() => s.removeCaption(c.id)}>
                  <Icon.trash />
                </button>
              </div>
            );
          })}
        </div>
        {captions.length > 0 && (
          <button className="btn small danger" onClick={() => s.setCaptions([])}>
            Delete all captions
          </button>
        )}
      </Section>
    </div>
  );
}
