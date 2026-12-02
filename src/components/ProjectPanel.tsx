import { useRef, useState } from 'react';
import { useStore } from '../store';
import { importFiles } from '../engine/importer';
import { deleteMediaFile } from '../engine/persist';
import { shortTime, timecode } from '../utils/time';
import type { TransitionType } from '../types';
import { Icon } from './Icons';
import { MusicDialog } from './MusicDialog';
import * as transport from '../engine/transport';

export const TRANSITIONS: { type: TransitionType; name: string; group: string }[] = [
  { type: 'crossDissolve', name: 'Cross Dissolve', group: 'Dissolve' },
  { type: 'dipToBlack', name: 'Dip to Black', group: 'Dissolve' },
  { type: 'dipToWhite', name: 'Dip to White (Flash)', group: 'Dissolve' },
  { type: 'zoomPunch', name: 'Zoom Punch', group: 'Beat / Dynamic' },
  { type: 'whipPan', name: 'Whip Pan', group: 'Beat / Dynamic' },
  { type: 'spin', name: 'Spin', group: 'Beat / Dynamic' },
  { type: 'glitch', name: 'Glitch', group: 'Beat / Dynamic' },
  { type: 'slideLeft', name: 'Push Left', group: 'Slide' },
  { type: 'slideUp', name: 'Push Up', group: 'Slide' },
];

export const transitionName = (t: TransitionType) => TRANSITIONS.find((x) => x.type === t)?.name ?? t;

type Tab = 'project' | 'effects' | 'markers';

export function ProjectPanel() {
  const [tab, setTab] = useState<Tab>('project');
  return (
    <div className="panel bottomleft">
      <div className="panel-tabs">
        <button className={`panel-tab ${tab === 'project' ? 'active' : ''}`} onClick={() => setTab('project')}>
          Project
        </button>
        <button className={`panel-tab ${tab === 'effects' ? 'active' : ''}`} onClick={() => setTab('effects')}>
          Effects
        </button>
        <button className={`panel-tab ${tab === 'markers' ? 'active' : ''}`} onClick={() => setTab('markers')}>
          Markers
        </button>
      </div>
      <div className="panel-body">
        {tab === 'project' && <MediaBin />}
        {tab === 'effects' && <EffectsList />}
        {tab === 'markers' && <MarkerList />}
      </div>
    </div>
  );
}

export function MediaBin() {
  const media = useStore((s) => s.media);
  const selected = useStore((s) => s.selectedMediaId);
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [showMusic, setShowMusic] = useState(false);

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files.length) void importFiles(e.dataTransfer.files);
      }}
      style={{ minHeight: '100%' }}
    >
      <input
        ref={input}
        type="file"
        multiple
        accept="video/*,audio/*,image/*"
        hidden
        onChange={(e) => {
          if (e.target.files) void importFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <div className={`dropzone ${over ? 'over' : ''}`} onClick={() => input.current?.click()}>
        <b>Import media</b> — choose or drop video, music &amp; photos
      </div>
      <div className="flex" style={{ padding: '0 8px' }}>
        <button className="btn small" onClick={() => setShowMusic(true)} title="Compose an original backing track">
          <Icon.music /> Create music
        </button>
      </div>
      {showMusic && <MusicDialog onClose={() => setShowMusic(false)} />}
      {media.length === 0 ? null : (
        <div className="media-grid">
          {media.map((m) => (
            <div
              key={m.id}
              className={`media-item ${selected === m.id ? 'selected' : ''}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-nia-media', m.id);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => useStore.getState().setUI({ selectedMediaId: m.id })}
              onDoubleClick={() => {
                const s = useStore.getState();
                s.addClip(m.id);
                s.setUI({ status: `Added ${m.name} to timeline` });
              }}
              title={`${m.name}\nDouble-click to append to the timeline, or drag onto a track`}
            >
              <div className="media-thumb" style={m.thumbnail ? { backgroundImage: `url(${m.thumbnail})` } : undefined}>
                {!m.thumbnail && (m.kind === 'audio' ? <Icon.music /> : <Icon.film />)}
                {m.kind === 'audio' && m.peaks && <MiniWave peaks={m.peaks} />}
                {m.analysis && <span className="badge">♪ {m.analysis.bpm} BPM</span>}
                <span className="dur">{shortTime(m.duration)}</span>
                <button
                  className="media-add"
                  title="Add to the end of the timeline"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    const s = useStore.getState();
                    s.addClip(m.id);
                    s.setUI({ status: `Added ${m.name} to timeline` });
                  }}
                >
                  +
                </button>
              </div>
              <div className="media-name">{m.name}</div>
            </div>
          ))}
        </div>
      )}
      {selected && (
        <div className="flex" style={{ padding: '0 8px 8px' }}>
          <button
            className="btn small danger"
            onClick={() => {
              const s = useStore.getState();
              s.removeMedia(selected);
              void deleteMediaFile(selected);
              s.setUI({ selectedMediaId: null });
            }}
          >
            Remove from project
          </button>
        </div>
      )}
    </div>
  );
}

function MiniWave({ peaks }: { peaks: number[] }) {
  const n = 80;
  const step = Math.max(1, Math.floor(peaks.length / n));
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let k = i * step; k < (i + 1) * step && k < peaks.length; k++) m = Math.max(m, peaks[k]);
    pts.push(m);
  }
  return (
    <svg viewBox={`0 0 ${n} 20`} preserveAspectRatio="none" style={{ position: 'absolute', inset: '20% 4px', width: 'calc(100% - 8px)', height: '60%' }}>
      <path d={pts.map((p, i) => `M${i + 0.5},${10 - p * 9}V${10 + p * 9}`).join('')} stroke="#33a38e" strokeWidth="0.7" />
    </svg>
  );
}

function EffectsList() {
  const selection = useStore((s) => s.selection);
  const groups = Array.from(new Set(TRANSITIONS.map((t) => t.group)));
  return (
    <div className="fx-list">
      <div className="hint" style={{ padding: '2px 6px 6px' }}>
        Drag a transition onto a cut in the timeline, or select clips and click to apply to their head.
      </div>
      {groups.map((g) => (
        <div key={g}>
          <div className="fx-folder">▾ Video Transitions / {g}</div>
          {TRANSITIONS.filter((t) => t.group === g).map((t) => (
            <div
              key={t.type}
              className="fx-item"
              draggable
              onDragStart={(e) => e.dataTransfer.setData('application/x-nia-transition', t.type)}
              onDoubleClick={() => {
                const s = useStore.getState();
                const clipIds = selection.filter((id) => s.clips.some((c) => c.id === id));
                if (!clipIds.length) return s.setUI({ status: 'Select clip(s) first' });
                s.setTransition(clipIds, { type: t.type, duration: 0.5 });
                s.setUI({ status: `Applied ${t.name} to ${clipIds.length} clip(s)` });
              }}
              title="Drag to a cut, or double-click to apply to selected clips"
            >
              <span className="fx-ico" />
              {t.name}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function MarkerList() {
  const markers = useStore((s) => s.markers);
  const fps = useStore((s) => s.sequence.fps);
  const user = markers.filter((m) => m.kind === 'user');
  const beats = markers.filter((m) => m.kind !== 'user');
  return (
    <div className="panel-pad stack">
      <div className="flex">
        <span className="chip">
          <b>{user.length}</b> markers
        </span>
        <span className="chip">
          <b>{beats.filter((m) => m.kind === 'beat' || m.kind === 'downbeat').length}</b> beat markers
        </span>
        <div style={{ flex: 1 }} />
        <button className="btn small" onClick={() => useStore.getState().clearMarkers(['user'])}>
          Clear markers
        </button>
      </div>
      {user.length === 0 && <div className="empty">Press M to add a marker at the playhead.</div>}
      {user.map((m) => (
        <div key={m.id} className="flex" style={{ justifyContent: 'space-between' }}>
          <span className="timecode" style={{ fontSize: 12, cursor: 'pointer' }} onClick={() => transport.seek(m.time)}>
            {timecode(m.time, fps)}
          </span>
          <span style={{ color: 'var(--text-dim)', flex: 1, marginLeft: 8 }}>{m.label ?? 'Marker'}</span>
          <button className="icon-btn" onClick={() => useStore.getState().removeMarker(m.id)}>
            <Icon.trash />
          </button>
        </div>
      ))}
    </div>
  );
}
