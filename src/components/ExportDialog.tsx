import { useMemo, useRef, useState } from 'react';
import { sequenceDuration, useStore } from '../store';
import { download, exportVideo, supportedFormats } from '../engine/exporter';
import { shortTime } from '../utils/time';
import { isTouchDevice } from '../utils/device';

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const seq = useStore((s) => s.sequence);
  const duration = useStore((s) => sequenceDuration(s));
  const formats = useMemo(supportedFormats, []);
  const [format, setFormat] = useState<'mp4' | 'webm'>(formats.mp4 ? 'mp4' : 'webm');
  const [scale, setScale] = useState(1);
  const [fps, setFps] = useState(seq.fps);
  const [mbps, setMbps] = useState(12);
  const [name, setName] = useState('My Edit');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const abort = useRef<AbortController | null>(null);
  // On phones the finished file is offered through the share sheet (Save Video / Files / apps).
  const [result, setResult] = useState<File | null>(null);

  const w = Math.round((seq.width * scale) / 2) * 2;
  const h = Math.round((seq.height * scale) / 2) * 2;

  const run = async () => {
    setError('');
    setProgress(0);
    abort.current = new AbortController();
    try {
      const blob = await exportVideo({ width: w, height: h, fps, bitrate: mbps * 1e6, format, onProgress: setProgress, signal: abort.current.signal });
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      const file = new File([blob], `${name || 'export'}.${ext}`, { type: blob.type });
      useStore.getState().setUI({ status: `Exported ${file.name} (${(blob.size / 1e6).toFixed(1)} MB)` });
      const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
      if (isTouchDevice() && nav.canShare?.({ files: [file] })) {
        setResult(file); // sharing needs a fresh tap, so show a button
        setProgress(null);
        return;
      }
      await download(blob, file.name);
      onClose();
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message);
      setProgress(null);
    }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && progress === null && onClose()}>
      <div className="dialog">
        <h3>Export</h3>
        <div className="body">
          <label className="field">
            <span>File name</span>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          </label>
          <div className="grid2">
            <label className="field">
              <span>Format</span>
              <select value={format} onChange={(e) => setFormat(e.target.value as 'mp4' | 'webm')}>
                <option value="mp4" disabled={!formats.mp4}>
                  MP4 (H.264){formats.mp4 ? '' : ' — not supported here'}
                </option>
                <option value="webm" disabled={!formats.webm}>
                  WebM (VP9)
                </option>
              </select>
            </label>
            <label className="field">
              <span>Resolution</span>
              <select value={scale} onChange={(e) => setScale(Number(e.target.value))}>
                <option value={1}>
                  {seq.width}×{seq.height} (Match sequence)
                </option>
                <option value={2 / 3}>
                  {Math.round((seq.width * 2) / 3)}×{Math.round((seq.height * 2) / 3)}
                </option>
                <option value={0.5}>
                  {seq.width / 2}×{seq.height / 2}
                </option>
              </select>
            </label>
            <label className="field">
              <span>Frame rate</span>
              <select value={fps} onChange={(e) => setFps(Number(e.target.value))}>
                {[24, 25, 30, 50, 60].map((f) => (
                  <option key={f} value={f}>
                    {f} fps
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Bitrate</span>
              <select value={mbps} onChange={(e) => setMbps(Number(e.target.value))}>
                {[4, 8, 12, 20, 35].map((b) => (
                  <option key={b} value={b}>
                    {b} Mbps
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="hint">
            Duration {shortTime(duration)}. Export renders in real time — keep this tab open and the screen on until it finishes. Captions and beat FX are burned in.
          </div>
          {progress !== null && (
            <div className="stack" style={{ gap: 4 }}>
              <div className="progress" style={{ width: '100%', height: 6 }}>
                <div style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
              <div className="hint">Rendering… {Math.round(progress * 100)}%</div>
            </div>
          )}
          {error && <div className="hint" style={{ color: '#ff8a84' }}>{error}</div>}
          {result && (
            <div className="hint" style={{ color: '#9fe0a8' }}>
              Done — {result.name} ({(result.size / 1e6).toFixed(1)} MB). Tap “Save / Share” and choose “Save Video” to put it in your Photos.
            </div>
          )}
        </div>
        <div className="foot">
          {result ? (
            <>
              <button className="btn" onClick={() => download(result, result.name)}>
                Download
              </button>
              <button
                className="btn primary"
                onClick={() =>
                  navigator
                    .share({ files: [result], title: result.name })
                    .then(onClose)
                    .catch((e: Error) => e.name !== 'AbortError' && setError(e.message))
                }
              >
                Save / Share
              </button>
            </>
          ) : progress === null ? (
            <>
              <button className="btn" onClick={onClose}>
                Cancel
              </button>
              <button className="btn primary" onClick={run} disabled={duration <= 0}>
                Export
              </button>
            </>
          ) : (
            <button className="btn" onClick={() => abort.current?.abort()}>
              Stop
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
