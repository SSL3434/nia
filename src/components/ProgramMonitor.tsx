import { useEffect, useRef, useState } from 'react';
import { sequenceDuration, useStore } from '../store';
import { beatTimesFromMarkers, renderFrame } from '../engine/compositor';
import { player } from '../engine/player';
import * as transport from '../engine/transport';
import { exporting } from '../engine/exporter';
import { timecode } from '../utils/time';
import { Icon } from './Icons';
import { isPhoneNow } from '../utils/device';

const QUALITIES = { Full: 1, '1/2': 0.5, '1/4': 0.25 } as const;

export function ProgramMonitor() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [quality, setQuality] = useState<keyof typeof QUALITIES>(() => (isPhoneNow() ? '1/4' : '1/2'));
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const fps = useStore((s) => s.sequence.fps);
  const seq = useStore((s) => s.sequence);
  const duration = useStore((s) => sequenceDuration(s));
  const hasClips = useStore((s) => s.clips.length > 0 || s.captions.length > 0);
  const loopRange = useStore((s) => s.loopRange);

  // Render loop: advances the clock, syncs media elements, draws the frame.
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (exporting) return;
      const t = transport.tick();
      const s = useStore.getState();
      const rate = transport.getRate();
      player.sync(s, t, rate > 0, Math.max(rate, 0) || 1);
      const c = canvasRef.current;
      if (!c) return;
      const ctx = c.getContext('2d');
      if (ctx) renderFrame(ctx, s, t, player.getVisual, beatTimesFromMarkers(s.markers));
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const q = QUALITIES[quality];
  const w = Math.round(seq.width * q);
  const h = Math.round(seq.height * q);

  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const go = (x: number) => transport.seek(((x - rect.left) / rect.width) * duration);
    go(e.clientX);
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => go(ev.clientX);
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const step = (frames: number) => {
    transport.pause();
    transport.seek(Math.round((useStore.getState().playhead + frames / fps) * fps) / fps);
  };

  return (
    <div className="panel monitor">
      <div className="panel-tabs">
        <button className="panel-tab active">Program: Sequence 01</button>
        <div className="spacer" />
        <span className="chip">
          {seq.width}×{seq.height} · {fps} fps
        </span>
      </div>
      <div className="monitor-stage">
        <canvas ref={canvasRef} width={w} height={h} style={{ aspectRatio: `${seq.width}/${seq.height}` }} />
        {!hasClips && (
          <div className="monitor-overlay">
            <div>
              <div style={{ fontSize: 14, color: '#aaa', marginBottom: 6 }}>No clips in sequence</div>
              Import media in the Project panel, then drag it onto the timeline
              <br />
              or use <b>Auto Edit</b> to build a beat-synced edit automatically.
            </div>
          </div>
        )}
      </div>
      <div className="monitor-bar">
        <span className="timecode">{timecode(playhead, fps)}</span>
        <div className="flex">
          <select value={quality} onChange={(e) => setQuality(e.target.value as keyof typeof QUALITIES)} title="Playback resolution">
            {Object.keys(QUALITIES).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </div>
        <span className="timecode dim">{timecode(duration, fps)}</span>
      </div>
      <div className="monitor-scrub" onPointerDown={scrub}>
        <div className="track" />
        {loopRange && duration > 0 && (
          <div
            style={{
              position: 'absolute',
              top: 5,
              height: 4,
              background: '#2680eb66',
              left: `${(loopRange[0] / duration) * 100}%`,
              width: `${((loopRange[1] - loopRange[0]) / duration) * 100}%`,
            }}
          />
        )}
        <div className="head" style={{ left: `${duration ? (playhead / duration) * 100 : 0}%` }} />
      </div>
      <div className="transport">
        <button className="icon-btn" title="Add Marker (M)" onClick={() => useStore.getState().addMarker(useStore.getState().playhead)}>
          <Icon.marker />
        </button>
        <button className="icon-btn" title="Go to Start (Home)" onClick={() => transport.seek(0)}>
          <Icon.toStart />
        </button>
        <button className="icon-btn" title="Step Back 1 Frame (Left)" onClick={() => step(-1)}>
          <Icon.stepBack />
        </button>
        <button className="icon-btn" title="Play/Stop (Space)" onClick={() => transport.toggle()} style={{ color: '#fff' }}>
          {playing ? <Icon.pause /> : <Icon.play />}
        </button>
        <button className="icon-btn" title="Step Forward 1 Frame (Right)" onClick={() => step(1)}>
          <Icon.stepFwd />
        </button>
        <button className="icon-btn" title="Go to End (End)" onClick={() => transport.seek(duration)}>
          <Icon.toEnd />
        </button>
        <button
          className={`icon-btn ${loopRange ? 'active' : ''}`}
          title="Loop selected clip(s) / clear loop"
          onClick={() => {
            const s = useStore.getState();
            if (s.loopRange) return s.setUI({ loopRange: null });
            const sel = s.clips.filter((c) => s.selection.includes(c.id));
            if (!sel.length) return s.setUI({ status: 'Select clips to loop over' });
            s.setUI({ loopRange: [Math.min(...sel.map((c) => c.start)), Math.max(...sel.map((c) => c.start + c.duration))] });
          }}
        >
          <Icon.loop />
        </button>
      </div>
    </div>
  );
}
