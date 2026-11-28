import { useEffect, useState } from 'react';
import { useTheme } from '../context/providers.jsx';
import { cssVar, fmt } from './format.js';

const read = () => ({
  accent: cssVar('--accent'), grid: cssVar('--grid'), muted: cssVar('--muted'), surface: cssVar('--surface'),
  palette: ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6'].map(cssVar),
});
// chart colours come from the CSS variables, re-read after the theme actually changes
export function useChartColors() {
  const { theme } = useTheme();
  const [c, setC] = useState(read);
  useEffect(() => setC(read()), [theme]);
  return c;
}

export function lineOptions(c, col, cur, { ticks = 8 } = {}) {
  return {
    maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
    plugins: { legend: { display: false }, tooltip: { padding: 10, cornerRadius: 6, callbacks: { label: (x) => ` ${col.label}: ${fmt(x.parsed.y, col, cur)}` } } },
    scales: {
      y: { beginAtZero: true, grid: { color: c.grid }, border: { display: false }, ticks: { color: c.muted, callback: (v) => fmt(v, col, cur, true) } },
      x: { grid: { display: false }, ticks: { color: c.muted, maxRotation: 0, autoSkip: true, maxTicksLimit: ticks } },
    },
  };
}
