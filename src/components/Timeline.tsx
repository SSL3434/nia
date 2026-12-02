import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clipEnd, sequenceDuration, useStore } from '../store';
import type { Caption, Clip, MediaItem, Marker, Track, TransitionType } from '../types';
import { PEAKS_PER_SECOND } from '../types';
import { timecode } from '../utils/time';
import * as transport from '../engine/transport';
import { Icon } from './Icons';
import { transitionName } from './ProjectPanel';
import { importFiles } from '../engine/importer';
import { deleteSelection } from '../engine/actions';

const ROW_H: Record<string, number> = { video: 52, audio: 46, caption: 28 };
const RULER_H = 28;
const SNAP_PX = 8;

type Row = { kind: 'caption'; id: 'C1' } | { kind: 'track'; track: Track } | { kind: 'sep' };

function useRows(tracks: Track[]): Row[] {
  return useMemo(() => {
    const v = tracks.filter((t) => t.kind === 'video').reverse();
    const a = tracks.filter((t) => t.kind === 'audio');
    return [
      { kind: 'caption', id: 'C1' } as Row,
      ...v.map((track) => ({ kind: 'track', track }) as Row),
      { kind: 'sep' } as Row,
      ...a.map((track) => ({ kind: 'track', track }) as Row),
    ];
  }, [tracks]);
}

const rowHeight = (r: Row) => (r.kind === 'sep' ? 6 : r.kind === 'caption' ? ROW_H.caption : ROW_H[r.track.kind]);

/** Collect snap targets (seconds). */
function snapTargets(excludeIds: Set<string>) {
  const s = useStore.getState();
  const pts: number[] = [0, s.playhead];
  for (const c of s.clips) if (!excludeIds.has(c.id)) pts.push(c.start, clipEnd(c));
  for (const m of s.markers) pts.push(m.time);
  return pts;
}

function snap(t: number, targets: number[], pxPerSec: number): { t: number; hit: number | null } {
  let best: number | null = null;
  let bestD = SNAP_PX / pxPerSec;
  for (const p of targets) {
    const d = Math.abs(p - t);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best === null ? { t, hit: null } : { t: best, hit: best };
}

export function Timeline() {
  const tracks = useStore((s) => s.tracks);
  const clips = useStore((s) => s.clips);
  const media = useStore((s) => s.media);
  const markers = useStore((s) => s.markers);
  const captions = useStore((s) => s.captions);
  const pxPerSec = useStore((s) => s.pxPerSec);
  const tool = useStore((s) => s.tool);
  const snapping = useStore((s) => s.snapping);
  const selection = useStore((s) => s.selection);
  const fps = useStore((s) => s.sequence.fps);
  const rows = useRows(tracks);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const [dropRow, setDropRow] = useState<string | null>(null);
  const [showBeatGrid, setShowBeatGrid] = useState(true);
  const selectedTransition = useStore((s) => s.transitionSel);
  const setSelectedTransition = (id: string | null) => useStore.getState().setUI({ transitionSel: id });
  const duration = sequenceDuration({ clips, captions });
  const width = Math.max((duration + 30) * pxPerSec, 2000);
  const mediaById = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const selSet = useMemo(() => new Set(selection), [selection]);
  const lockedTracks = useMemo(() => new Set(tracks.filter((t) => t.locked).map((t) => t.id)), [tracks]);

  const xToTime = useCallback(
    (clientX: number) => {
      const el = scrollRef.current!;
      const rect = el.getBoundingClientRect();
      return Math.max(0, (clientX - rect.left + el.scrollLeft) / pxPerSec);
    },
    [pxPerSec],
  );

  const rowAtY = useCallback(
    (clientY: number): Row | null => {
      const el = scrollRef.current!;
      const rect = el.getBoundingClientRect();
      let y = clientY - rect.top + el.scrollTop - RULER_H;
      for (const r of rows) {
        const h = rowHeight(r);
        if (y < h) return r;
        y -= h;
      }
      return null;
    },
    [rows],
  );

  // Ctrl/Alt + wheel zooms around the pointer.
  useEffect(() => {
    const el = scrollRef.current!;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.altKey || e.metaKey)) return;
      e.preventDefault();
      const s = useStore.getState();
      const rect = el.getBoundingClientRect();
      const tAt = (e.clientX - rect.left + el.scrollLeft) / s.pxPerSec;
      const next = Math.max(4, Math.min(800, s.pxPerSec * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      s.setUI({ pxPerSec: next });
      requestAnimationFrame(() => (el.scrollLeft = tAt * next - (e.clientX - rect.left)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Two-finger pinch zooms the timeline around the fingers.
  useEffect(() => {
    const el = scrollRef.current!;
    let pinch: { d0: number; pps0: number; tAt: number; x: number } | null = null;
    const info = (e: TouchEvent) => {
      const [a, b] = [e.touches[0], e.touches[1]];
      const rect = el.getBoundingClientRect();
      return { d: Math.abs(a.clientX - b.clientX) + 1, x: (a.clientX + b.clientX) / 2 - rect.left };
    };
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const { d, x } = info(e);
      const pps = useStore.getState().pxPerSec;
      pinch = { d0: d, pps0: pps, tAt: (x + el.scrollLeft) / pps, x };
    };
    const move = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const { d } = info(e);
      const next = Math.max(4, Math.min(800, pinch.pps0 * (d / pinch.d0)));
      useStore.getState().setUI({ pxPerSec: next });
      el.scrollLeft = pinch.tAt * next - pinch.x;
    };
    const end = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null;
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, []);

  // Keep the playhead in view during playback.
  useEffect(
    () =>
      useStore.subscribe((s, prev) => {
        if (!s.playing || s.playhead === prev.playhead) return;
        const el = scrollRef.current;
        if (!el) return;
        const x = s.playhead * s.pxPerSec;
        if (x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = x - 80;
        else if (x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 80);
      }),
    [],
  );

  // ---------- Ruler scrubbing ----------
  const onRulerDown = (e: React.PointerEvent) => {
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const s = useStore.getState();
    const go = (x: number) => {
      let t = xToTime(x);
      if (s.snapping && !e.shiftKey) t = snap(t, snapTargets(new Set()).slice(2).concat(s.markers.map((m) => m.time)), s.pxPerSec).t;
      transport.seek(t);
    };
    go(e.clientX);
    const move = (ev: PointerEvent) => go(ev.clientX);
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
  };

  // ---------- Clip interactions ----------
  const onClipDown = (e: React.PointerEvent, clip: Clip, mode: 'move' | 'trimL' | 'trimR') => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const s = useStore.getState();
    if (lockedTracks.has(clip.trackId)) return;
    setSelectedTransition(null);

    if (s.tool === 'razor') {
      let t = xToTime(e.clientX);
      if (s.snapping) t = snap(t, snapTargets(new Set([clip.id])), s.pxPerSec).t;
      t = Math.round(t * fps) / fps;
      s.splitAt(t, e.shiftKey ? undefined : [clip.id]);
      return;
    }
    if (s.tool === 'hand') return;

    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      s.select([clip.id], true);
      return;
    }
    // Touch: the first tap only selects, so swiping over clips still scrolls the timeline.
    if (e.pointerType === 'touch' && mode === 'move' && !s.selection.includes(clip.id)) {
      s.select([clip.id]);
      return;
    }
    if (!s.selection.includes(clip.id)) s.select([clip.id]);

    const ripple = s.tool === 'ripple';
    const startX = e.clientX;
    const startY = e.clientY;
    const moving = s.selection.includes(clip.id) && mode === 'move' ? s.clips.filter((c) => s.selection.includes(c.id)) : [clip];
    const orig = new Map(moving.map((c) => [c.id, { ...c }]));
    const origAll = s.clips.map((c) => ({ ...c }));
    const m = s.media.find((x) => x.id === clip.mediaId);
    const targets = snapTargets(new Set(moving.map((c) => c.id)));
    let started = false;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);

    const move = (ev: PointerEvent) => {
      const dxPx = ev.clientX - startX;
      if (!started) {
        if (Math.abs(dxPx) < 3 && Math.abs(ev.clientY - startY) < 3) return;
        started = true;
        s.checkpoint();
      }
      const st = useStore.getState();
      let dt = dxPx / st.pxPerSec;
      let hit: number | null = null;
      const o = orig.get(clip.id)!;

      if (mode === 'move') {
        if (st.snapping && !ev.shiftKey) {
          // snap either edge of the grabbed clip
          const a = snap(o.start + dt, targets, st.pxPerSec);
          const b = snap(o.start + o.duration + dt, targets, st.pxPerSec);
          if (a.hit !== null) {
            dt = a.t - o.start;
            hit = a.hit;
          } else if (b.hit !== null) {
            dt = b.t - o.start - o.duration;
            hit = b.hit;
          }
        }
        const minStart = Math.min(...moving.map((c) => orig.get(c.id)!.start));
        dt = Math.max(dt, -minStart);
        // vertical: change track (same kind)
        const row = rowAtY(ev.clientY);
        let trackShift: Track | null = null;
        if (row && row.kind === 'track' && moving.length === 1) {
          const curTrack = st.tracks.find((t) => t.id === o.trackId)!;
          if (row.track.kind === curTrack.kind && !row.track.locked) trackShift = row.track;
        }
        useStore.setState({
          clips: st.clips.map((c) => {
            const oc = orig.get(c.id);
            if (!oc) return c;
            return { ...c, start: Math.round((oc.start + dt) * 1000) / 1000, trackId: trackShift ? trackShift.id : oc.trackId };
          }),
        });
      } else if (mode === 'trimL') {
        let newStart = o.start + dt;
        if (st.snapping && !ev.shiftKey) {
          const r = snap(newStart, targets, st.pxPerSec);
          newStart = r.t;
          hit = r.hit;
        }
        const maxShift = o.duration - 1 / fps;
        let shift = Math.min(newStart - o.start, maxShift);
        // can't go before source 0 (except images) or timeline 0
        if (m?.kind !== 'image') shift = Math.max(shift, -o.in / o.speed);
        shift = Math.max(shift, -o.start);
        const patch = { start: o.start + shift, in: o.in + shift * o.speed, duration: o.duration - shift };
        useStore.setState({
          clips: (ripple ? origAll : st.clips).map((c) => {
            if (c.id === clip.id) return ripple ? { ...c, in: patch.in, duration: patch.duration } : { ...c, ...patch };
            if (ripple && c.trackId === o.trackId && c.start >= clipEnd(o) - 1e-4) return { ...c, start: c.start - shift };
            return c;
          }),
        });
      } else {
        let newEnd = o.start + o.duration + dt;
        if (st.snapping && !ev.shiftKey) {
          const r = snap(newEnd, targets, st.pxPerSec);
          newEnd = r.t;
          hit = r.hit;
        }
        let dur = Math.max(1 / fps, newEnd - o.start);
        if (m && m.kind !== 'image') dur = Math.min(dur, (m.duration - o.in) / o.speed);
        const delta = dur - o.duration;
        useStore.setState({
          clips: (ripple ? origAll : st.clips).map((c) => {
            if (c.id === clip.id) return { ...c, duration: dur };
            if (ripple && c.trackId === o.trackId && c.start >= clipEnd(o) - 1e-4) return { ...c, start: c.start + delta };
            return c;
          }),
        });
      }
      setSnapLine(hit);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setSnapLine(null);
      if (started && !ripple) for (const c of moving) useStore.getState().resolveOverlaps(c.id);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  // ---------- Empty area: deselect / marquee / hand ----------
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const onBackgroundDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const s = useStore.getState();
    const el = scrollRef.current!;
    setSelectedTransition(null);
    if (s.tool === 'hand') {
      const sx = e.clientX;
      const sl = el.scrollLeft;
      const move = (ev: PointerEvent) => (el.scrollLeft = sl - (ev.clientX - sx));
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      return;
    }
    if (e.pointerType === 'touch') {
      const sx = e.clientX;
      const sy = e.clientY;
      let cancelled = false;
      const cancel = () => (cancelled = true);
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        if (cancelled || Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8) return;
        s.select([]);
        transport.seek(xToTime(ev.clientX));
      };
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      return;
    }
    if (!e.shiftKey) s.select([]);
    const rect = el.getBoundingClientRect();
    const toLocal = (cx: number, cy: number) => ({ x: cx - rect.left + el.scrollLeft, y: cy - rect.top + el.scrollTop });
    const p0 = toLocal(e.clientX, e.clientY);
    let moved = false;
    const move = (ev: PointerEvent) => {
      const p1 = toLocal(ev.clientX, ev.clientY);
      if (!moved && Math.hypot(p1.x - p0.x, p1.y - p0.y) < 4) return;
      moved = true;
      setMarquee({ x0: p0.x, y0: p0.y, x1: p1.x, y1: p1.y });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setMarquee(null);
      if (!moved) {
        transport.seek(xToTime(ev.clientX));
        return;
      }
      const p1 = toLocal(ev.clientX, ev.clientY);
      const [xa, xb] = [Math.min(p0.x, p1.x), Math.max(p0.x, p1.x)];
      const [ya, yb] = [Math.min(p0.y, p1.y), Math.max(p0.y, p1.y)];
      const st = useStore.getState();
      const ids: string[] = [];
      let y = RULER_H;
      for (const r of rows) {
        const h = rowHeight(r);
        if (r.kind === 'track' && y + h > ya && y < yb) {
          for (const c of st.clips)
            if (c.trackId === r.track.id && c.start * st.pxPerSec < xb && clipEnd(c) * st.pxPerSec > xa) ids.push(c.id);
        }
        y += h;
      }
      st.select(ids, ev.shiftKey);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ---------- Drag & drop from project / effects panels ----------
  const onDragOver = (e: React.DragEvent) => {
    const types = e.dataTransfer.types;
    if (types.includes('application/x-nia-media') || types.includes('application/x-nia-transition') || types.includes('Files')) {
      e.preventDefault();
      const r = rowAtY(e.clientY);
      setDropRow(r?.kind === 'track' ? r.track.id : null);
    }
  };
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDropRow(null);
    const s = useStore.getState();
    const row = rowAtY(e.clientY);
    let t = xToTime(e.clientX);
    if (s.snapping) t = snap(t, snapTargets(new Set()), s.pxPerSec).t;

    const trType = e.dataTransfer.getData('application/x-nia-transition') as TransitionType;
    if (trType) {
      if (row?.kind !== 'track') return;
      // Apply to the clip whose head is nearest the drop point on that track.
      const onTrack = s.clips.filter((c) => c.trackId === row.track.id);
      const target = onTrack.reduce<Clip | null>((best, c) => {
        if (!best) return c;
        return Math.abs(c.start - t) < Math.abs(best.start - t) ? c : best;
      }, null);
      if (!target) return;
      const prev = onTrack.find((c) => Math.abs(clipEnd(c) - target.start) < 0.05);
      const maxD = Math.min(target.duration, prev ? prev.duration : target.duration);
      s.setTransition([target.id], { type: trType, duration: Math.min(0.5, maxD * 0.8) });
      s.setUI({ status: `Applied ${transitionName(trType)}` });
      return;
    }
    let mediaId = e.dataTransfer.getData('application/x-nia-media');
    if (!mediaId && e.dataTransfer.files.length) {
      const items = await importFiles(e.dataTransfer.files);
      let at = t;
      for (const m of items) {
        useStore.getState().addClip(m.id, { trackId: row?.kind === 'track' ? row.track.id : undefined, start: at });
        at += m.duration;
      }
      return;
    }
    if (!mediaId) return;
    s.addClip(mediaId, { trackId: row?.kind === 'track' ? row.track.id : undefined, start: t });
  };

  const onCaptionDown = (e: React.PointerEvent, cap: Caption, mode: 'move' | 'trimL' | 'trimR') => {
    e.stopPropagation();
    const s = useStore.getState();
    if (e.pointerType === 'touch' && mode === 'move' && !s.selection.includes(cap.id)) {
      s.select([cap.id]);
      transport.seek(cap.start);
      return;
    }
    s.select([cap.id]);
    const startX = e.clientX;
    const o = { ...cap };
    let started = false;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dt = (ev.clientX - startX) / useStore.getState().pxPerSec;
      if (!started) {
        if (Math.abs(ev.clientX - startX) < 3) return;
        started = true;
        s.checkpoint();
      }
      const patch =
        mode === 'move'
          ? { start: Math.max(0, o.start + dt), end: Math.max(0, o.start + dt) + (o.end - o.start) }
          : mode === 'trimL'
            ? { start: Math.min(o.end - 0.1, Math.max(0, o.start + dt)) }
            : { end: Math.max(o.start + 0.1, o.end + dt) };
      useStore.setState((st) => ({ captions: st.captions.map((c) => (c.id === cap.id ? { ...c, ...patch } : c)) }));
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      if (!started) transport.seek(cap.start);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const zoomTo = (pps: number) => useStore.getState().setUI({ pxPerSec: Math.max(4, Math.min(800, pps)) });
  const fitTimeline = () => {
    const el = scrollRef.current;
    if (!el) return;
    zoomTo((el.clientWidth - 40) / Math.max(5, duration));
    el.scrollLeft = 0;
  };

  let yAcc = RULER_H;
  const beatLines = showBeatGrid ? markers : markers.filter((m) => m.kind === 'user');

  return (
    <div className={`panel timeline ${tool === 'razor' ? 'razor-mode' : ''} ${tool === 'hand' ? 'hand-mode' : ''}`}>
      <div className="panel-tabs">
        <button className="panel-tab active">Sequence 01</button>
        <div className="spacer" />
      </div>
      <div className="tl-toolbar">
        <PlayheadTimecode fps={fps} />
        <button className={`icon-btn ${snapping ? 'active' : ''}`} title="Snap in Timeline (S)" onClick={() => useStore.getState().setUI({ snapping: !snapping })}>
          <Icon.magnet />
        </button>
        <button className="icon-btn" title="Add Marker (M)" onClick={() => useStore.getState().addMarker(useStore.getState().playhead)}>
          <Icon.marker />
        </button>
        <button className={`icon-btn desktop-only ${showBeatGrid ? 'active' : ''}`} title="Show beat grid" onClick={() => setShowBeatGrid(!showBeatGrid)}>
          <Icon.music />
        </button>
        <button className="icon-btn" title="Split at playhead (Ctrl+K)" onClick={() => useStore.getState().splitAt(useStore.getState().playhead)}>
          <Icon.scissors />
        </button>
        <button
          className={`icon-btn phone-only ${tool === 'razor' ? 'active' : ''}`}
          title="Razor: tap a clip to cut it"
          onClick={() => useStore.getState().setUI({ tool: tool === 'razor' ? 'select' : 'razor' })}
        >
          <Icon.razor />
        </button>
        <button className="icon-btn phone-only" title="Delete selected" disabled={!selection.length && !selectedTransition} onClick={() => deleteSelection(false)}>
          <Icon.trash />
        </button>
        <div style={{ flex: 1 }} />
        <button className="icon-btn" title="Zoom out (-)" onClick={() => zoomTo(pxPerSec / 1.4)}>
          <Icon.zoomOut />
        </button>
        <input className="tl-zoom" type="range" min={0} max={1} step={0.001} value={Math.log(pxPerSec / 4) / Math.log(200)} onChange={(e) => zoomTo(4 * Math.pow(200, Number(e.target.value)))} />
        <button className="icon-btn" title="Zoom in (=)" onClick={() => zoomTo(pxPerSec * 1.4)}>
          <Icon.zoomIn />
        </button>
        <button className="btn small ghost" onClick={fitTimeline} title="Zoom to sequence (\)">
          Fit
        </button>
      </div>
      <div className="tl-main">
        <div className="tl-headers">
          <div className="tl-ruler-head" />
          <HeaderRows rows={rows} scrollRef={scrollRef} />
        </div>
        <div
          className="tl-scroll"
          ref={scrollRef}
          onDragOver={onDragOver}
          onDragLeave={() => setDropRow(null)}
          onDrop={onDrop}
          onScroll={(e) => {
            const hdr = (e.currentTarget.parentElement?.querySelector('.tl-header-rows') as HTMLElement) ?? null;
            if (hdr) hdr.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`;
          }}
        >
          <div className="tl-content" style={{ width }} onPointerDown={onBackgroundDown}>
            <Ruler width={width} pxPerSec={pxPerSec} fps={fps} markers={markers} onDown={onRulerDown} />
            {rows.map((r, i) => {
              const h = rowHeight(r);
              const top = yAcc;
              yAcc += h;
              if (r.kind === 'sep') return <div key={`sep${i}`} className="tl-sep" />;
              if (r.kind === 'caption')
                return (
                  <div key="C1" className="tl-row caption" style={{ height: h }}>
                    {captions.map((c) => (
                      <CaptionBlock key={c.id} cap={c} pxPerSec={pxPerSec} selected={selSet.has(c.id)} onDown={onCaptionDown} />
                    ))}
                  </div>
                );
              const tr = r.track;
              return (
                <div key={tr.id} className={`tl-row ${tr.kind} ${dropRow === tr.id ? 'drop-target' : ''}`} style={{ height: h }} data-top={top}>
                  {clips
                    .filter((c) => c.trackId === tr.id)
                    .map((c) => (
                      <ClipView
                        key={c.id}
                        clip={c}
                        media={mediaById.get(c.mediaId)}
                        pxPerSec={pxPerSec}
                        selected={selSet.has(c.id)}
                        locked={tr.locked}
                        hidden={tr.kind === 'video' ? tr.hidden : tr.muted}
                        onDown={onClipDown}
                      />
                    ))}
                  {clips
                    .filter((c) => c.trackId === tr.id && c.transitionIn)
                    .map((c) => (
                      <div
                        key={`tr_${c.id}`}
                        className={`transition-block ${selectedTransition === c.id ? 'selected' : ''}`}
                        style={{ left: (c.start - c.transitionIn!.duration / 2) * pxPerSec, width: Math.max(8, c.transitionIn!.duration * pxPerSec) }}
                        title={`${transitionName(c.transitionIn!.type)} (${c.transitionIn!.duration.toFixed(2)}s) — Delete to remove`}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setSelectedTransition(c.id);
                          const s = useStore.getState();
                          s.select([c.id]);
                          s.setUI({ activePanel: 'effectControls' });
                        }}
                      >
                        {c.transitionIn!.duration * pxPerSec > 50 ? transitionName(c.transitionIn!.type) : ''}
                      </div>
                    ))}
                </div>
              );
            })}
            {beatLines.map((m) => (
              <div key={`bl_${m.id}`} className={`beat-line ${m.kind}`} style={{ left: m.time * pxPerSec }} />
            ))}
            <PlayheadLine pxPerSec={pxPerSec} />
            {snapLine !== null && <div className="snap-line" style={{ left: snapLine * pxPerSec }} />}
            {marquee && (
              <div
                className="marquee"
                style={{
                  left: Math.min(marquee.x0, marquee.x1),
                  top: Math.min(marquee.y0, marquee.y1),
                  width: Math.abs(marquee.x1 - marquee.x0),
                  height: Math.abs(marquee.y1 - marquee.y0),
                }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function PlayheadTimecode({ fps }: { fps: number }) {
  const t = useStore((s) => s.playhead);
  return <span className="timecode">{timecode(t, fps)}</span>;
}

function PlayheadLine({ pxPerSec }: { pxPerSec: number }) {
  const t = useStore((s) => s.playhead);
  return <div className="playhead" style={{ left: t * pxPerSec }} />;
}

function HeaderRows({ rows, scrollRef }: { rows: Row[]; scrollRef: React.RefObject<HTMLDivElement | null> }) {
  const update = useStore((s) => s.updateTrack);
  const addTrack = useStore((s) => s.addTrack);
  void scrollRef;
  return (
    <div style={{ overflow: 'hidden', flex: 1 }}>
      <div className="tl-header-rows">
        {rows.map((r, i) => {
          if (r.kind === 'sep') return <div key={`s${i}`} className="tl-sep" />;
          if (r.kind === 'caption')
            return (
              <div key="C1" className="th" style={{ height: ROW_H.caption }}>
                <span className="th-name">C1</span>
                <span className="th-label" style={{ color: 'var(--text-faint)', fontSize: 11 }}>Subtitles</span>
              </div>
            );
          const t = r.track;
          return (
            <div key={t.id} className="th" style={{ height: ROW_H[t.kind] }}>
              <span className="th-name">{t.id}</span>
              <button className={`icon-btn ${t.locked ? 'warn' : ''}`} title="Toggle Track Lock" onClick={() => update(t.id, { locked: !t.locked })}>
                {t.locked ? <Icon.lock /> : <Icon.unlock />}
              </button>
              {t.kind === 'video' && (
                <button className={`icon-btn ${t.hidden ? '' : 'on'}`} title="Toggle Track Output" onClick={() => update(t.id, { hidden: !t.hidden })}>
                  {t.hidden ? <Icon.eyeOff /> : <Icon.eye />}
                </button>
              )}
              <button className={`icon-btn th-mute ${t.muted ? 'mute-on' : ''}`} title="Mute Track" onClick={() => update(t.id, { muted: !t.muted })}>
                {t.muted ? <Icon.mute /> : <Icon.speaker />}
              </button>
              {i === rows.length - 1 && (
                <button className="icon-btn" title="Add audio track" onClick={() => addTrack('audio')}>
                  <Icon.plus />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Ruler({ width, pxPerSec, fps, markers, onDown }: { width: number; pxPerSec: number; fps: number; markers: Marker[]; onDown: (e: React.PointerEvent) => void }) {
  // Choose a label spacing that keeps labels ~90px apart.
  const steps = [1 / fps, 5 / fps, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const major = steps.find((s) => s * pxPerSec >= 90) ?? 600;
  const minor = major / (major >= 1 ? 5 : 4);
  const ticks: React.ReactElement[] = [];
  const total = width / pxPerSec;
  for (let t = 0, i = 0; t <= total; t = ++i * minor) {
    const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
    ticks.push(
      <div key={i} style={{ position: 'absolute', left: t * pxPerSec, bottom: 0, width: 1, height: isMajor ? 10 : 5, background: isMajor ? '#777' : '#4a4a4a' }}>
        {isMajor && <span style={{ position: 'absolute', left: 4, bottom: 9, fontSize: 10, color: '#8a8a8a', whiteSpace: 'nowrap' }}>{timecode(t, fps)}</span>}
      </div>,
    );
  }
  return (
    <div
      className="tl-ruler"
      style={{ width }}
      onPointerDown={(e) => {
        e.stopPropagation();
        onDown(e);
      }}
    >
      {ticks}
      {markers.map((m) => (
        <div
          key={m.id}
          className={`marker ${m.kind}`}
          style={{ left: m.time * pxPerSec, height: RULER_H }}
          title={`${m.kind === 'user' ? m.label ?? 'Marker' : m.kind} @ ${timecode(m.time, fps)}${m.kind === 'user' ? ' (Alt+click to delete)' : ''}`}
          onPointerDown={(e) => {
            if (m.kind !== 'user') return;
            e.stopPropagation();
            if (e.altKey) useStore.getState().removeMarker(m.id);
            else transport.seek(m.time);
          }}
        />
      ))}
    </div>
  );
}

const CaptionBlock = memo(function CaptionBlock({
  cap,
  pxPerSec,
  selected,
  onDown,
}: {
  cap: Caption;
  pxPerSec: number;
  selected: boolean;
  onDown: (e: React.PointerEvent, c: Caption, mode: 'move' | 'trimL' | 'trimR') => void;
}) {
  return (
    <div
      className={`caption-block ${selected ? 'selected' : ''}`}
      style={{ left: cap.start * pxPerSec, width: Math.max(4, (cap.end - cap.start) * pxPerSec) }}
      onPointerDown={(e) => onDown(e, cap, 'move')}
      onDoubleClick={() => useStore.getState().setUI({ activePanel: 'captions' })}
      title={cap.text}
    >
      <div className="clip-handle l" onPointerDown={(e) => onDown(e, cap, 'trimL')} />
      {cap.text}
      <div className="clip-handle r" onPointerDown={(e) => onDown(e, cap, 'trimR')} />
    </div>
  );
});

const ClipView = memo(function ClipView({
  clip,
  media,
  pxPerSec,
  selected,
  locked,
  hidden,
  onDown,
}: {
  clip: Clip;
  media?: MediaItem;
  pxPerSec: number;
  selected: boolean;
  locked: boolean;
  hidden: boolean;
  onDown: (e: React.PointerEvent, c: Clip, mode: 'move' | 'trimL' | 'trimR') => void;
}) {
  const w = clip.duration * pxPerSec;
  const kind = media?.kind ?? 'video';
  const fxChanged = Object.entries(clip.effects).some(([k, v]) => (k === 'blur' || k === 'posX' || k === 'posY' || k === 'rotation' ? v !== 0 : v !== 1)) || clip.speed !== 1;
  return (
    <div
      className={`clip ${kind} ${selected ? 'selected' : ''} ${locked ? 'locked' : ''} ${hidden ? 'disabled' : ''}`}
      style={{ left: clip.start * pxPerSec, width: Math.max(2, w) }}
      onPointerDown={(e) => onDown(e, clip, 'move')}
      onDoubleClick={() => useStore.getState().setUI({ activePanel: 'effectControls' })}
      title={`${media?.name ?? 'Missing media'}\nIn ${clip.in.toFixed(2)}s · Duration ${clip.duration.toFixed(2)}s${clip.speed !== 1 ? ` · ${Math.round(clip.speed * 100)}%` : ''}`}
    >
      <div className="clip-label">
        {fxChanged && <span className="fx">fx</span>}
        {media?.name ?? 'Missing media'}
        {clip.speed !== 1 && <span>[{Math.round(clip.speed * 100)}%]</span>}
      </div>
      {media?.thumbnail && kind !== 'audio' && <div className="clip-thumbs" style={{ backgroundImage: `url(${media.thumbnail})` }} />}
      {media?.peaks && kind === 'audio' && <Waveform peaks={media.peaks} clip={clip} pxPerSec={pxPerSec} />}
      {!locked && (
        <>
          <div className="clip-handle l" onPointerDown={(e) => onDown(e, clip, 'trimL')} />
          <div className="clip-handle r" onPointerDown={(e) => onDown(e, clip, 'trimR')} />
        </>
      )}
    </div>
  );
});

function Waveform({ peaks, clip, pxPerSec }: { peaks: number[]; clip: Clip; pxPerSec: number }) {
  const w = Math.max(1, Math.round(clip.duration * pxPerSec));
  const n = Math.min(w, 2000);
  let d = '';
  for (let i = 0; i < n; i++) {
    const tSrc = clip.in + ((i / n) * clip.duration) * clip.speed;
    const tSrc2 = clip.in + (((i + 1) / n) * clip.duration) * clip.speed;
    let m = 0;
    for (let k = Math.floor(tSrc * PEAKS_PER_SECOND); k <= Math.floor(tSrc2 * PEAKS_PER_SECOND) && k < peaks.length; k++) m = Math.max(m, peaks[k] ?? 0);
    const amp = Math.min(1, m * Math.min(2, clip.volume || 0.05)) * 14;
    d += `M${(i * w) / n},${15 - amp}V${15 + amp + 0.5}`;
  }
  return (
    <svg className="clip-wave" viewBox={`0 0 ${w} 30`} preserveAspectRatio="none">
      <path d={d} stroke={'#0b3d34'} strokeWidth={Math.max(1, w / n)} />
    </svg>
  );
}
