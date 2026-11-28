// Calendar helpers. "Today" is the business day in APP_TIMEZONE (default Asia/Singapore, same as AdNexus), so reports,
// the demo data and the sync scheduler all agree on what today is, wherever the server runs.
let APP_TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Singapore';
try { new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE }); } catch { APP_TIMEZONE = 'UTC'; }

const ymdInTZ = (date = new Date(), tz = APP_TIMEZONE) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const todayInTZ = (tz = APP_TIMEZONE) => ymdInTZ(new Date(), tz);

function shiftYMD(ymd, delta) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d)); dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
// Monday of the week containing the date
function weekStart(ymd) { const [y, m, d] = ymd.split('-').map(Number); const dt = new Date(Date.UTC(y, m - 1, d)); return shiftYMD(ymd, -((dt.getUTCDay() + 6) % 7)); }
const monthOf = (ymd) => ymd.slice(0, 7);

// split [start,end] into consecutive windows of at most `days` days
function chunkRange(start, end, days) {
  const out = [];
  for (let s = start; s <= end; s = shiftYMD(s, days)) { const e = shiftYMD(s, days - 1); out.push({ start: s, end: e < end ? e : end }); }
  return out;
}

module.exports = { APP_TIMEZONE, ymdInTZ, todayInTZ, shiftYMD, daysBetween, weekStart, monthOf, chunkRange };
