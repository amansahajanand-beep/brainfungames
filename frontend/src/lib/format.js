export const PRESETS = [['TODAY', 'Today'], ['YESTERDAY', 'Yesterday'], ['LAST_7_DAYS', '7D'], ['LAST_30_DAYS', '30D'], ['LAST_90_DAYS', '90D'], ['MONTH_TO_DATE', 'MTD'], ['YEAR_TO_DATE', 'YTD'], ['CUSTOM', 'Custom']];
export const OPS = [['EQUALS', 'equals'], ['NOT_EQUALS', 'does not equal'], ['CONTAINS', 'contains'], ['NOT_CONTAINS', 'does not contain'], ['REGEX', 'matches regex'], ['NOT_REGEX', 'does not match regex']];
export const MOPS = [['GT', '>'], ['GTE', '≥'], ['LT', '<'], ['LTE', '≤'], ['EQ', '=']];
export const opLabel = (k) => (OPS.concat(MOPS).find((o) => o[0] === k) || [k, k])[1];

export const HELP = {
  ESTIMATED_EARNINGS: 'Your estimated earnings for the period. Final amounts can change after AdSense reviews invalid traffic.',
  PAGE_VIEWS: 'How many times your pages were viewed.', PAGE_VIEWS_RPM: 'Earnings per 1,000 page views.',
  IMPRESSIONS: 'How many ads were shown.', IMPRESSIONS_RPM: 'Earnings per 1,000 ad impressions.',
  CLICKS: 'How many times visitors clicked your ads.', IMPRESSIONS_CTR: 'Click-through rate: clicks divided by impressions.',
  COST_PER_CLICK: 'Average earnings for each click (CPC).', AD_REQUESTS: 'How many times your pages asked AdSense for an ad.',
  AD_REQUESTS_COVERAGE: 'Share of ad requests that were filled with an ad.',
};

export const metricIcon = (id) => (/EARN/.test(id) ? 'dollar' : /RPM|COST/.test(id) ? 'trend' : /CTR|COVERAGE|VIEWAB|MEASUR|RATIO/.test(id) ? 'percent' : /CLICK/.test(id) ? 'cursor' : /IMPRESS/.test(id) ? 'eye' : /PAGE|REQUEST/.test(id) ? 'layers' : 'bars');
export const KC = ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6'];

export function fmt(v, col, cur, compact) {
  if (v == null || v === '' || !isFinite(v)) return '–';
  switch (col && col.format) {
    case 'currency': return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur || 'USD', maximumFractionDigits: compact && v >= 1000 ? 0 : 2 }).format(v);
    case 'percent': return (v * 100).toFixed(2) + '%';
    case 'int': return Math.round(v).toLocaleString();
    default: return Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
}

export const prettyRange = (s, e) => {
  const f = (x, y) => new Date(x + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(y ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  return s === e ? f(s, 1) : `${f(s)} – ${f(e, 1)}`;
};

export const groupBy = (list) => { const g = {}; list.forEach((x) => (g[x.group || 'Metrics'] ||= []).push(x)); return g; };

// previous period of the same length, for "vs previous period" deltas
export function previousRange(range) {
  const d = (s) => new Date(s + 'T00:00:00Z'), iso = (x) => x.toISOString().slice(0, 10);
  const len = range.days != null ? range.days : Math.round((d(range.end) - d(range.start)) / 864e5) + 1;
  const pe = new Date(d(range.start) - 864e5), ps = new Date(pe - (len - 1) * 864e5);
  return { preset: 'CUSTOM', start: iso(ps), end: iso(pe) };
}

export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export function downloadFile(name, mime, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
export const csvCell = (v) => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
