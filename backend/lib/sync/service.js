// Copies AdSense data into PostgreSQL (warehouse.js).
//   syncToday()    yesterday -> today                (hourly: today keeps moving, yesterday gets late revisions)
//   syncRecent()   last ADSENSE_SYNC_LOOKBACK_DAYS   (daily: catches revisions to recent days)
//   backfillTick() walks BACKWARDS from the recent window in chunks, remembering where it is, until it reaches the start
//                  of the account's data (BACKFILL_EMPTY_STOP empty chunks in a row) or the floor date
// Jobs run one at a time (a small queue); the hourly job is high priority and makes a running backfill pause.
// Each AdSense account (and the built-in demo account) has its own stored data, so switching demo <-> live is harmless.
const adsense = require('../adsense');
const google = require('../google');
const db = require('../db');
const dates = require('../dates');
const wh = require('../warehouse');
const { SCOPE_DIMENSION } = require('../catalog');

const log = (...a) => console.log('[sync]', ...a);
const warn = (...a) => console.warn('[sync]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const int = (k, d, min, max) => { const n = parseInt(process.env[k] || '', 10); return Math.min(max, Math.max(min, Number.isFinite(n) ? n : d)); };
const cfg = () => ({
  grainChunkDays: int('SYNC_GRAIN_CHUNK_DAYS', 14, 1, 62), backfillChunkDays: int('PUBLISHER_BACKFILL_CHUNK_DAYS', 31, 7, 92),
  chunksPerRun: int('PUBLISHER_BACKFILL_CHUNKS_PER_RUN', 2, 1, 50), emptyStop: int('PUBLISHER_BACKFILL_EMPTY_STOP', 6, 1, 60),
  floor: process.env.PUBLISHER_BACKFILL_FLOOR || '2015-01-01', lookback: int('ADSENSE_SYNC_LOOKBACK_DAYS', 30, 2, 400),
  pauseMs: int('PUBLISHER_BACKFILL_PAUSE_MS', 1500, 0, 60000), rowLimit: int('SYNC_ROW_LIMIT', 100000, 1000, 1000000),
});
const crons = () => ({
  today: process.env.SYNC_TODAY_CRON || '20 * * * *', recent: process.env.SYNC_RECENT_CRON || '15 4 * * *', backfill: process.env.SYNC_BACKFILL_CRON || '*/10 * * * *',
  timezone: dates.APP_TIMEZONE,
});

// Metrics requested from the source. Page views do not exist per ad unit, so the breakdowns leave them out.
const LIVE_GRAIN = ['ESTIMATED_EARNINGS', 'PAGE_VIEWS', 'IMPRESSIONS', 'CLICKS', 'AD_REQUESTS', 'MATCHED_AD_REQUESTS', 'INDIVIDUAL_AD_IMPRESSIONS'];
const DEMO_GRAIN = ['ESTIMATED_EARNINGS', 'PAGE_VIEWS', 'IMPRESSIONS', 'CLICKS', 'AD_REQUESTS'];
const noPV = (l) => l.filter((m) => m !== 'PAGE_VIEWS');

/* ------------------------------ one-at-a-time queue ------------------------------ */
let chain = Promise.resolve(), highWaiting = 0;
const inflight = new Map();
// the same label already queued or running is shared (no pile-ups); high = the hourly sync, which pauses a running backfill
function runExclusive(label, fn, { high = false } = {}) {
  if (inflight.has(label)) return inflight.get(label);
  if (high) highWaiting++;
  const p = chain.then(async () => { if (high) highWaiting--; return fn(); });
  chain = p.catch(() => {});
  const tracked = p.finally(() => inflight.delete(label));
  inflight.set(label, tracked);
  return tracked;
}
const highPriorityWaiting = () => highWaiting > 0;

/* ------------------------------ helpers ------------------------------ */
async function assertReady() {
  if (db.isReady() || (await db.init())) return;
  throw new Error(db.status().configured ? 'Database is not reachable: ' + (db.status().error || 'unknown error') : 'Database is not configured (set PG_HOST / PG_DATABASE or DATABASE_URL)');
}
// which stored account the dashboard is currently reading: the demo account, or the connected AdSense account
const publisherId = () => adsense.publisherId();
async function currentAccount(currency) {
  const demo = !adsense.isReal(), st = demo ? {} : google.status();
  return wh.ensureAccount({ publisherId: publisherId(), displayName: demo ? 'Demo data' : st.accountName || null, email: demo ? null : st.email || null, currency: currency || null, isDemo: demo });
}
const n = (v) => Number(v) || 0;
const base = (r, live) => ({ earnings: n(r.ESTIMATED_EARNINGS), impressions: n(r.IMPRESSIONS), clicks: n(r.CLICKS), ad_requests: n(r.AD_REQUESTS),
  matched_ad_requests: live ? n(r.MATCHED_AD_REQUESTS) : n(r.IMPRESSIONS), individual_ad_impressions: live ? n(r.INDIVIDUAL_AD_IMPRESSIONS) : 0 }); // demo: "matched" = shown, like the demo coverage metric
function mergeRows(rows, keyOf) { // the source may repeat a key; add them up so the primary key stays unique
  const m = new Map();
  for (const r of rows) { const k = keyOf(r), cur = m.get(k); if (!cur) m.set(k, { ...r }); else for (const f of Object.keys(r)) if (typeof r[f] === 'number') cur[f] += r[f]; }
  return [...m.values()];
}
async function fetchAdaptive(dimensions, metrics, start, end, limit) { // a truncated answer is split in half until it fits
  const r = await adsense.fetchSource({ start, end, metrics, dimensions, filters: [], limit });
  if (r.rows.length >= limit && start < end) {
    const mid = dates.shiftYMD(start, Math.floor(dates.daysBetween(start, end) / 2));
    const a = await fetchAdaptive(dimensions, metrics, start, mid, limit), b = await fetchAdaptive(dimensions, metrics, dates.shiftYMD(mid, 1), end, limit);
    return { rows: [...a.rows, ...b.rows], currency: r.currency };
  }
  return r;
}

/* ------------------------------ sync a date range (no queueing; callers wrap it) ------------------------------ */
async function syncRangeRaw(acct, start, end, job) {
  const c = cfg(), live = adsense.isReal(), gm = live ? LIVE_GRAIN : DEMO_GRAIN, dm = noPV(gm);
  const runId = await wh.startRun(acct.id, job, start, end);
  let g = 0, d = 0, currency = null;
  try {
    for (const w of dates.chunkRange(start, end, c.grainChunkDays)) {
      const gr = await fetchAdaptive(['DATE', SCOPE_DIMENSION, 'COUNTRY_NAME', 'PLATFORM_TYPE_NAME'], gm, w.start, w.end, c.rowLimit);
      currency = gr.currency || currency;
      const grain = mergeRows(gr.rows.filter((r) => r.DATE).map((r) => ({ date: r.DATE, site: String(r[SCOPE_DIMENSION] || ''), country: String(r.COUNTRY_NAME || ''), platform: String(r.PLATFORM_TYPE_NAME || ''), page_views: n(r.PAGE_VIEWS), ...base(r, live) })),
        (r) => [r.date, r.site, r.country, r.platform].join('\u0001'));
      const dims = {};
      for (const dimId of wh.EXTRA) {
        if (dimId === SCOPE_DIMENSION) continue;
        const dr = await fetchAdaptive(['DATE', SCOPE_DIMENSION, dimId], dm, w.start, w.end, c.rowLimit);
        dims[wh.KIND_OF[dimId]] = mergeRows(dr.rows.filter((r) => r.DATE).map((r) => ({ date: r.DATE, site: String(r[SCOPE_DIMENSION] || ''), name: String(r[dimId] || ''), ...base(r, live) })),
          (r) => [r.date, r.site, r.name].join('\u0001'));
      }
      const w2 = await wh.writeRange(acct.id, w.start, w.end, grain, dims);
      g += w2.grain; d += w2.dim;
    }
    if (currency) await wh.ensureAccount({ publisherId: acct.publisherId, currency });
    await wh.finishRun(acct.id, runId, { status: 'ok', grain: g, dim: d });
    wh.forgetCoverage();
    return { start, end, grain: g, dim: d };
  } catch (e) { await wh.finishRun(acct.id, runId, { status: 'failed', grain: g, dim: d, error: e.message }).catch(() => {}); throw e; }
}

function todayWindow() {
  const tz = dates.todayInTZ(), utc = new Date().toISOString().slice(0, 10); // cover both calendars so the newest day is never missed
  return { start: dates.shiftYMD(tz < utc ? tz : utc, -1), end: tz > utc ? tz : utc };
}
// where the history walk begins: the day before the window the regular syncs keep fresh
const defaultCursor = () => dates.shiftYMD(dates.shiftYMD(todayWindow().end, -(cfg().lookback - 1)), -1);
const skipDemo = () => !adsense.isReal() && process.env.SYNC_DEMO === 'false';
const nowIso = () => new Date().toISOString();

async function recentRaw(acct) {
  const c = cfg(), { end } = todayWindow(), start = dates.shiftYMD(end, -(c.lookback - 1));
  const r = await syncRangeRaw(acct, start, end, 'recent');
  const st = await wh.ensureState(acct.id, defaultCursor());
  await wh.saveState(acct.id, { covered_from: !st.covered_from || start < st.covered_from ? start : st.covered_from, last_recent_sync_at: nowIso() });
  wh.forgetCoverage();
  return r;
}

/* ------------------------------ public jobs ------------------------------ */
function syncToday() {
  if (skipDemo()) return Promise.resolve({ skipped: 'demo sync disabled' });
  return runExclusive('today', async () => {
    await assertReady(); const acct = await currentAccount(); await wh.ensureState(acct.id, defaultCursor());
    const w = todayWindow();
    try {
      const r = await syncRangeRaw(acct, w.start, w.end, 'today');
      await wh.saveState(acct.id, { last_today_sync_at: nowIso(), last_today_error: null });
      return r;
    } catch (e) { await wh.saveState(acct.id, { last_today_error: String(e.message).slice(0, 500) }).catch(() => {}); throw e; }
  }, { high: true });
}
function syncRecent() {
  if (skipDemo()) return Promise.resolve({ skipped: 'demo sync disabled' });
  return runExclusive('recent', async () => { await assertReady(); return recentRaw(await currentAccount()); }, { high: true });
}
function checkRange(start, end) {
  const bad = (m) => Object.assign(new Error(m), { status: 400 });
  if (!/^\d{4}-\d\d-\d\d$/.test(start || '') || !/^\d{4}-\d\d-\d\d$/.test(end || '') || start > end) return bad('Give a valid start and end date (YYYY-MM-DD, start before end)');
  if (dates.daysBetween(start, end) > 800) return bad('Pick at most about 2 years at a time; the backfill covers older history');
  return null;
}
function syncRange(start, end) {
  const err = checkRange(start, end); if (err) return Promise.reject(err);
  return runExclusive(`range:${start}:${end}`, async () => { await assertReady(); return syncRangeRaw(await currentAccount(), start, end, 'manual'); }, { high: true });
}

function backfillTick({ untilDone = false } = {}) {
  if (process.env.SYNC_BACKFILL === 'false' || skipDemo()) return Promise.resolve({ skipped: 'backfill disabled' });
  return runExclusive('backfill', async () => {
    await assertReady();
    const acct = await currentAccount();
    let st = await wh.getState(acct.id);
    if (!st || !st.covered_from) { await recentRaw(acct); st = await wh.getState(acct.id); } // the walk starts just before the window the regular syncs keep fresh
    if (st.backfill_done) return { done: true };
    const c = cfg();
    let cursor = st.cursor_date, empty = st.empty_streak, total = st.rows_total, covered = st.covered_from, done = false, lastError = null, fails = st.fail_streak, chunks = 0;
    const save = () => wh.saveState(acct.id, { cursor_date: cursor, covered_from: covered, empty_streak: empty, fail_streak: fails, rows_total: total, backfill_done: done, last_error: lastError });
    while (!done && (untilDone || chunks < c.chunksPerRun)) {
      if (highPriorityWaiting()) break; // the hourly sync is waiting: pause here, the position is saved
      const from = dates.shiftYMD(cursor, -(c.backfillChunkDays - 1));
      try {
        const r = await syncRangeRaw(acct, from, cursor, 'backfill');
        const to = cursor;
        total += r.grain; empty = r.grain === 0 ? empty + 1 : 0; fails = 0; lastError = null; covered = from;
        cursor = dates.shiftYMD(from, -1); chunks++;
        if (empty >= c.emptyStop || cursor < c.floor) done = true;
        log(`backfill ${from} -> ${to}: ${r.grain} rows${done ? ' (reached the start of the data)' : ''}`);
      } catch (e) { fails++; lastError = e.message; warn(`backfill ${from} failed (${fails}): ${e.message}`); break; } // stay on this chunk, retry on the next tick
      await save(); wh.forgetCoverage();
      if (!done && c.pauseMs) await sleep(c.pauseMs);
    }
    await save(); wh.forgetCoverage();
    return { done, cursor, chunks };
  });
}

// walk the whole history again (e.g. after fixing a data problem). Reports keep using the stored data meanwhile.
async function resetBackfill() {
  await assertReady();
  const acct = await currentAccount(), st = await wh.getState(acct.id); if (!st) return { reset: false };
  const start = dates.shiftYMD(todayWindow().end, -(cfg().lookback - 1));
  await wh.saveState(acct.id, { cursor_date: dates.shiftYMD(start, -1), empty_streak: 0, fail_streak: 0, rows_total: 0, backfill_done: false, last_error: null });
  wh.forgetCoverage();
  return { reset: true };
}

async function status() {
  const out = { database: db.status(), mode: adsense.isReal() ? 'live' : 'demo', account: publisherId(), schedule: crons(), running: [...inflight.keys()], disabled: process.env.SYNC_DISABLED === 'true' };
  if (!db.isReady()) return out;
  const a = await wh.accountByPublisher(publisherId());
  if (!a) return { ...out, stored: false };
  const st = await wh.getState(a.id);
  const iso = (v) => (v ? new Date(v).toISOString() : null);
  return Object.assign(out, await wh.counts(a.id), {
    stored: !!st, currency: a.currency,
    lastTodaySyncAt: st ? iso(st.last_today_sync_at) : null, lastTodayError: st ? st.last_today_error : null, lastRecentSyncAt: st ? iso(st.last_recent_sync_at) : null,
    backfill: st ? { done: !!st.backfill_done, cursor: st.cursor_date, coveredFrom: st.covered_from, rowsTotal: st.rows_total, emptyStreak: st.empty_streak, failStreak: st.fail_streak, lastError: st.last_error } : null,
    runs: (await wh.recentRuns(a.id, 15)).map((r) => ({ ...r, started_at: iso(r.started_at), finished_at: iso(r.finished_at) })),
  });
}

module.exports = { checkRange, syncToday, syncRecent, syncRange, backfillTick, resetBackfill, status, crons, highPriorityWaiting, cfg };
