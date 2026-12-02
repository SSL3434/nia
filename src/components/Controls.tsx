import { useState, type ReactNode } from 'react';
import { Icon } from './Icons';

/** Premiere-style "scrubby" number: drag horizontally to change, click to type. */
export function Scrub({
  value,
  onChange,
  onStart,
  step = 1,
  min = -Infinity,
  max = Infinity,
  format = (v) => v.toFixed(1),
  parse = (s) => parseFloat(s),
}: {
  value: number;
  onChange: (v: number, final: boolean) => void;
  onStart?: () => void;
  step?: number;
  min?: number;
  max?: number;
  format?: (v: number) => string;
  parse?: (s: string) => number;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const clampV = (v: number) => Math.min(max, Math.max(min, v));
  if (editing)
    return (
      <input
        className="val"
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          setEditing(false);
          const v = parse(text);
          if (Number.isFinite(v)) onChange(clampV(v), true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setEditing(false);
          e.stopPropagation();
        }}
      />
    );
  return (
    <button
      className="val"
      onPointerDown={(e) => {
        const sx = e.clientX;
        const v0 = value;
        let moved = false;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => {
          const dx = ev.clientX - sx;
          if (!moved && Math.abs(dx) < 2) return;
          if (!moved) onStart?.();
          moved = true;
          const mult = ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1;
          onChange(clampV(v0 + dx * step * mult), false);
        };
        const up = () => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          if (!moved) {
            setText(format(value));
            setEditing(true);
          }
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      }}
    >
      {format(value)}
    </button>
  );
}

export function Section({ title, children, defaultOpen = true, right }: { title: ReactNode; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="section">
      <div className={`section-head ${open ? '' : 'closed'}`} onClick={() => setOpen(!open)}>
        <span className="chev" style={{ width: 12, height: 12, display: 'inline-flex' }}>
          <Icon.chevron />
        </span>
        <span style={{ flex: 1 }}>{title}</span>
        {right && <span onClick={(e) => e.stopPropagation()}>{right}</span>}
      </div>
      {open && <div className="section-body">{children}</div>}
    </div>
  );
}

export function SliderRow({
  label,
  value,
  min,
  max,
  step,
  onChange,
  onStart,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number, final: boolean) => void;
  onStart?: () => void;
  format?: (v: number) => string;
}) {
  return (
    <div className="row">
      <label>{label}</label>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onPointerDown={() => onStart?.()}
        onChange={(e) => onChange(Number(e.target.value), false)}
      />
      <Scrub value={value} onChange={onChange} onStart={onStart} step={(max - min) / 300} min={min} max={max} format={format ?? ((v) => v.toFixed(2))} />
    </div>
  );
}

export function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={String(o.value)} className={o.value === value ? 'active' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
