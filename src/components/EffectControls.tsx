import { useStore } from '../store';
import { DEFAULT_EFFECTS, type ClipEffects } from '../types';
import { timecode } from '../utils/time';
import { Scrub, Section, SliderRow } from './Controls';
import { TRANSITIONS } from './ProjectPanel';
import { autoDuck } from '../engine/music';

export function EffectControls() {
  const selection = useStore((s) => s.selection);
  const clips = useStore((s) => s.clips);
  const media = useStore((s) => s.media);
  const fps = useStore((s) => s.sequence.fps);
  const clip = clips.find((c) => c.id === selection[selection.length - 1]);
  const s = useStore.getState();

  if (!clip)
    return (
      <div className="empty">
        Select a clip in the timeline to adjust its motion, opacity, color, speed, volume and transition.
        <br />
        <br />
        <span className="hint">Tip: drag the blue numbers left/right to scrub values, click to type.</span>
      </div>
    );

  const m = media.find((x) => x.id === clip.mediaId);
  const isAudio = m?.kind === 'audio';
  const fx = clip.effects;
  const setFx = (patch: Partial<ClipEffects>, _final: boolean) => s.updateEffects(clip.id, patch, false);
  const start = () => s.checkpoint();
  const reset = (keys: (keyof ClipEffects)[]) => {
    s.checkpoint();
    s.updateEffects(clip.id, Object.fromEntries(keys.map((k) => [k, DEFAULT_EFFECTS[k]])), false);
  };
  const resetBtn = (keys: (keyof ClipEffects)[]) => (
    <button className="btn small ghost" onClick={() => reset(keys)} title="Reset">
      ↺
    </button>
  );

  return (
    <div>
      <div className="panel-pad" style={{ borderBottom: '1px solid var(--line-soft)' }}>
        <div style={{ fontWeight: 600, color: '#fff', marginBottom: 2 }}>{m?.name ?? 'Clip'}</div>
        <div className="hint">
          {clip.trackId} · {timecode(clip.start, fps)} → {timecode(clip.start + clip.duration, fps)}
          {selection.length > 1 && ` · ${selection.length} selected`}
        </div>
      </div>

      {!isAudio && (
        <>
          <Section title="Motion" right={resetBtn(['posX', 'posY', 'scale', 'rotation'])}>
            <div className="row">
              <label>Position</label>
              <Scrub value={fx.posX} step={2} onStart={start} onChange={(v) => setFx({ posX: v }, false)} format={(v) => v.toFixed(0)} />
              <Scrub value={fx.posY} step={2} onStart={start} onChange={(v) => setFx({ posY: v }, false)} format={(v) => v.toFixed(0)} />
            </div>
            <SliderRow label="Scale" value={fx.scale * 100} min={10} max={400} step={1} onStart={start} onChange={(v) => setFx({ scale: v / 100 }, false)} format={(v) => v.toFixed(0)} />
            <SliderRow label="Rotation" value={fx.rotation} min={-180} max={180} step={0.5} onStart={start} onChange={(v) => setFx({ rotation: v }, false)} format={(v) => `${v.toFixed(1)}°`} />
          </Section>
          <Section title="Opacity" right={resetBtn(['opacity'])}>
            <SliderRow label="Opacity" value={fx.opacity * 100} min={0} max={100} step={1} onStart={start} onChange={(v) => setFx({ opacity: v / 100 }, false)} format={(v) => `${v.toFixed(0)}%`} />
          </Section>
          <Section title="Color Correction" right={resetBtn(['brightness', 'contrast', 'saturation'])}>
            <SliderRow label="Exposure" value={fx.brightness} min={0} max={2} step={0.01} onStart={start} onChange={(v) => setFx({ brightness: v }, false)} />
            <SliderRow label="Contrast" value={fx.contrast} min={0} max={2} step={0.01} onStart={start} onChange={(v) => setFx({ contrast: v }, false)} />
            <SliderRow label="Saturation" value={fx.saturation} min={0} max={3} step={0.01} onStart={start} onChange={(v) => setFx({ saturation: v }, false)} />
            <div className="flex">
              {[
                { n: 'Punchy', p: { contrast: 1.2, saturation: 1.35, brightness: 1.03 } },
                { n: 'Film', p: { contrast: 1.1, saturation: 0.8, brightness: 0.98 } },
                { n: 'B&W', p: { contrast: 1.25, saturation: 0, brightness: 1 } },
                { n: 'Faded', p: { contrast: 0.8, saturation: 0.75, brightness: 1.08 } },
              ].map((l) => (
                <button key={l.n} className="btn small" onClick={() => s.updateEffects(clip.id, l.p)}>
                  {l.n}
                </button>
              ))}
            </div>
          </Section>
          <Section title="Gaussian Blur" defaultOpen={fx.blur > 0} right={resetBtn(['blur'])}>
            <SliderRow label="Blurriness" value={fx.blur} min={0} max={60} step={0.5} onStart={start} onChange={(v) => setFx({ blur: v }, false)} format={(v) => v.toFixed(1)} />
          </Section>
        </>
      )}

      <Section title="Time Remapping">
        <SliderRow
          label="Speed"
          value={clip.speed * 100}
          min={10}
          max={400}
          step={5}
          onStart={start}
          format={(v) => `${v.toFixed(0)}%`}
          onChange={(v) => {
            // Keep the same source range: duration changes with speed.
            const newSpeed = v / 100;
            const srcLen = clip.duration * clip.speed;
            s.updateClip(clip.id, { speed: newSpeed, duration: srcLen / newSpeed }, false);
          }}
        />
      </Section>

      {(isAudio || m?.hasAudio) && (
        <Section title="Audio">
          <SliderRow
            label="Volume"
            value={clip.volume <= 0 ? -60 : 20 * Math.log10(clip.volume)}
            min={-60}
            max={6}
            step={0.5}
            onStart={start}
            format={(v) => (v <= -60 ? '-∞ dB' : `${v.toFixed(1)} dB`)}
            onChange={(v) => s.updateClip(clip.id, { volume: v <= -60 ? 0 : Math.pow(10, v / 20) }, false)}
          />
          <div className="flex">
            <button className="btn small" onClick={() => s.updateClip(clip.id, { volume: 0 })}>
              Mute clip
            </button>
            <button className="btn small" onClick={() => s.updateClip(clip.id, { volume: 1 })}>
              0 dB
            </button>
          </div>
          <SliderRow label="Fade in" value={clip.fadeIn ?? 0} min={0} max={Math.min(10, clip.duration / 2)} step={0.05} onStart={start} format={(v) => `${v.toFixed(2)}s`} onChange={(v) => s.updateClip(clip.id, { fadeIn: v }, false)} />
          <SliderRow label="Fade out" value={clip.fadeOut ?? 0} min={0} max={Math.min(10, clip.duration / 2)} step={0.05} onStart={start} format={(v) => `${v.toFixed(2)}s`} onChange={(v) => s.updateClip(clip.id, { fadeOut: v }, false)} />
          {isAudio && (
            <div className="stack" style={{ gap: 6 }}>
              <div className="flex">
                <button className="btn small" onClick={() => autoDuck(clip.id, clip.duck?.amount ?? 0.3)} title="Lower this music while people talk on the other tracks">
                  {clip.duck ? 'Re-check voices' : 'Duck under voices'}
                </button>
                {clip.duck && (
                  <button className="btn small" onClick={() => s.updateClip(clip.id, { duck: undefined })}>
                    Stop ducking
                  </button>
                )}
              </div>
              {clip.duck && (
                <>
                  <SliderRow
                    label="Duck to"
                    value={Math.round(20 * Math.log10(Math.max(0.01, clip.duck.amount)))}
                    min={-30}
                    max={-2}
                    step={1}
                    onStart={start}
                    format={(v) => `${v.toFixed(0)} dB`}
                    onChange={(v) => s.updateClip(clip.id, { duck: { ...clip.duck!, amount: Math.pow(10, v / 20) } }, false)}
                  />
                  <div className="hint">Dips under {clip.duck.ranges.length} stretch(es) of talking. Click “Re-check voices” after moving clips.</div>
                </>
              )}
            </div>
          )}
        </Section>
      )}

      {!isAudio && (
        <Section title="Transition In">
          <div className="row">
            <label>Type</label>
            <select
              value={clip.transitionIn?.type ?? ''}
              onChange={(e) =>
                s.setTransition(
                  selection.filter((id) => clips.some((c) => c.id === id)),
                  e.target.value ? { type: e.target.value as never, duration: clip.transitionIn?.duration ?? 0.5 } : undefined,
                )
              }
            >
              <option value="">None (cut)</option>
              {TRANSITIONS.map((t) => (
                <option key={t.type} value={t.type}>
                  {t.name}
                </option>
              ))}
            </select>
            <span />
          </div>
          {clip.transitionIn && (
            <SliderRow
              label="Duration"
              value={clip.transitionIn.duration}
              min={0.05}
              max={3}
              step={0.01}
              onStart={start}
              format={(v) => `${v.toFixed(2)}s`}
              onChange={(v) => s.updateClip(clip.id, { transitionIn: { ...clip.transitionIn!, duration: v } }, false)}
            />
          )}
          <div className="hint">Transitions are centered on the cut at the head of this clip.</div>
        </Section>
      )}
    </div>
  );
}
