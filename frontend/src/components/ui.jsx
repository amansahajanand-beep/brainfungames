import { useEffect, useState } from 'react';
import { fmt, HELP } from '../lib/format.js';

const IC = {
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  plug: '<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 01-12 0zM12 18v4"/>',
  file: '<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8zM14 3v5h5M9 13h6M9 17h6"/>',
  link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
  grid: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6M16 4.5a3.5 3.5 0 010 7M18 14c2.2.6 3.5 2.6 3.5 6"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  refresh: '<path d="M20 11a8 8 0 00-14-4M4 4v4h4M4 13a8 8 0 0014 4M20 20v-4h-4"/>',
  dollar: '<path d="M12 2v20M17 6.5C16 5 14.3 4.5 12 4.5c-2.8 0-4.5 1.3-4.5 3.2 0 4.8 9 2.2 9 7 0 2-1.8 3.3-4.5 3.3-2.5 0-4.3-.7-5.5-2.5"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  cursor: '<path d="M5 3l14 7-6 2-2 6z"/>',
  percent: '<path d="M19 5L5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>',
  bars: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18"/>',
};

export function Icon({ name, sm }) {
  return <svg className={'ic' + (sm ? ' sm' : '')} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: IC[name] || IC.bars }} />;
}

export function Modal({ children, onClose }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-body" role="dialog" aria-modal="true">{children}</div>
    </div>
  );
}

export function HelpTip({ id }) {
  return HELP[id] ? <> <span className="help" title={HELP[id]} tabIndex={0} aria-label={HELP[id]}>?</span></> : null;
}

// text that counts up from 0 to the value when it first appears (respects reduced motion)
export function CountUp({ value, format, cur }) {
  const col = { format };
  const [text, setText] = useState(fmt(value, col, cur));
  useEffect(() => {
    if (!isFinite(value) || matchMedia('(prefers-reduced-motion: reduce)').matches) { setText(fmt(value, col, cur)); return undefined; }
    const t0 = Date.now() + 120;
    const iv = setInterval(() => {
      const p = Math.min(1, Math.max(0, (Date.now() - t0) / 1100)), e = 1 - Math.pow(1 - p, 4);
      setText(fmt(p >= 1 ? value : value * e, col, cur)); if (p >= 1) clearInterval(iv);
    }, 30);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, format, cur]);
  return <>{text}</>;
}

export function Spark({ vals, color = 'var(--accent)' }) {
  if (!vals || vals.length < 2) return null;
  const w = 200, h = 34, max = Math.max(...vals), min = Math.min(...vals), rng = max - min || 1;
  const pts = vals.map((x, i) => [(i / (vals.length - 1)) * w, h - 3 - ((x - min) / rng) * (h - 8)]);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      <path d={`${line} L${w} ${h} L0 ${h}Z`} fill={color} opacity=".12" />
      <path d={line} fill="none" stroke={color} strokeWidth="1.8" vectorEffect="non-scaling-stroke" pathLength="1" />
    </svg>
  );
}

export function Delta({ cur, prev }) {
  if (prev == null || !prev) return null;
  const pc = ((cur - prev) / prev) * 100, flat = Math.abs(pc) < 0.05;
  return <span className={`delta ${flat ? 'flat' : pc > 0 ? 'up' : 'down'}`}>{pc > 0 ? '▲' : pc < 0 ? '▼' : ''} {Math.abs(pc).toFixed(1)}%</span>;
}

export function PeriodPicker({ preset, start, end, onPreset, onStart, onEnd, onApply, presets }) {
  return (
    <>
      <div className="seg">{presets.map(([k, l]) => <button key={k} className={preset === k ? 'on' : ''} onClick={() => onPreset(k)}>{l}</button>)}</div>
      {preset === 'CUSTOM' && (
        <div className="date-custom">
          <input type="date" value={start} onChange={(e) => onStart(e.target.value)} />
          <span className="muted">to</span>
          <input type="date" value={end} onChange={(e) => onEnd(e.target.value)} />
          <button className="btn small primary" onClick={onApply}>Apply</button>
        </div>
      )}
    </>
  );
}
