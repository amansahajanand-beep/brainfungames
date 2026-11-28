// Seeded demo data for the four app-monetisation sources, built so ROAS differs per app (some profitable, some not).
// Native identifiers are kept (AdMob app id, Ad Manager ad-unit name, Google Ads campaign, GA4 property) so the
// mapping table has real work to do, exactly like live data.
const DAYS = 400;
const APPS = [
  { name: 'Pixel Racer', platform: 'android', dau: 6200, arpdau: 0.060, paid: 260, cpi: 0.95 },
  { name: 'Word Quest', platform: 'android', dau: 4300, arpdau: 0.050, paid: 190, cpi: 0.75 },
  { name: 'Fit Tracker', platform: 'ios', dau: 2600, arpdau: 0.105, paid: 120, cpi: 2.40 },
  { name: 'Budget Buddy', platform: 'android', dau: 1800, arpdau: 0.120, paid: 90, cpi: 1.90 },
  { name: 'Photo Magic', platform: 'ios', dau: 3900, arpdau: 0.060, paid: 210, cpi: 1.50 },
  { name: 'Sky Puzzle', platform: 'android', dau: 5200, arpdau: 0.040, paid: 300, cpi: 0.85 },
].map((a, i) => ({
  ...a, admobAppId: `ca-app-pub-1000000000000000~${3000000000 + i * 1111}`, property: String(410000000 + i),
  units: [`${a.name} - Rewarded`, `${a.name} - Interstitial`],
  campaigns: [{ id: String(7000 + i * 2), name: `UA | ${a.name} | US | tCPI`, share: 0.65 }, { id: String(7001 + i * 2), name: `UA | ${a.name} | IN | tCPI`, share: 0.35 }],
}));

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const iso = (d) => d.toISOString().slice(0, 10);
let cache = null;
function build() {
  const rand = rng(2026), today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const out = { admob: [], adManager: [], ads: [], firebase: [] };
  APPS.forEach((a, ai) => {
    for (let k = DAYS - 1; k >= 0; k--) {
      const dt = new Date(today); dt.setUTCDate(dt.getUTCDate() - k);
      const date = iso(dt), dow = dt.getUTCDay();
      const season = (dow === 0 || dow === 6 ? 1.1 : 0.97) * (1 + 0.12 * Math.sin((DAYS - k) / 33 + ai)) * (1 + (DAYS - k) / 2200);
      const dau = Math.round(a.dau * season * (0.92 + rand() * 0.16));
      const paid = Math.round(a.paid * season * (0.75 + rand() * 0.5));
      const spend = paid * a.cpi * (0.85 + rand() * 0.3);
      const organic = Math.round(paid * 0.35 * (0.7 + rand() * 0.6));
      const earn = dau * a.arpdau * (0.85 + rand() * 0.3);
      const imp = Math.round(dau * 6.5 * (0.9 + rand() * 0.2));
      out.admob.push({ date, appId: a.admobAppId, appName: a.name, earnings: earn, impressions: imp, clicks: Math.round(imp * 0.018), requests: Math.round(imp * 1.35) });
      const mRev = earn * 0.22;
      a.units.forEach((u, ui) => out.adManager.push({ date, adUnit: u, revenue: mRev * (ui ? 0.4 : 0.6), impressions: Math.round(imp * 0.16 * (ui ? 0.4 : 0.6)) }));
      a.campaigns.forEach((c) => out.ads.push({ date, campaignId: c.id, campaign: c.name, cost: spend * c.share, impressions: Math.round(paid * c.share * 90), clicks: Math.round(paid * c.share * 3.4), conversions: Math.round(paid * c.share * 0.96) }));
      out.firebase.push({ date, property: a.property, activeUsers: dau, newUsers: paid + organic, sessions: Math.round(dau * 2.3) });
    }
  });
  return out;
}
const data = () => (cache ||= build());
const within = (rows, s, e) => rows.filter((r) => r.date >= s && r.date <= e);

module.exports = {
  APPS,
  admob: (s, e) => within(data().admob, s, e),
  adManager: (s, e) => within(data().adManager, s, e),
  ads: (s, e) => within(data().ads, s, e),
  firebase: (s, e) => within(data().firebase, s, e),
  // mapping rows for the "Add demo apps" shortcut
  demoMappings: () => APPS.map((a) => ({ name: a.name, platform: a.platform, admobAppId: a.admobAppId, adManagerUnits: [a.name], adsCampaigns: [`| ${a.name} |`], firebaseProperty: a.property, gstRate: null })),
  options: () => ({
    admobApps: APPS.map((a) => ({ id: a.admobAppId, name: a.name })), adUnits: APPS.flatMap((a) => a.units),
    campaigns: APPS.flatMap((a) => a.campaigns.map((c) => ({ id: c.id, name: c.name }))), properties: APPS.map((a) => ({ id: a.property, name: a.name + ' (GA4)' })),
  }),
};
