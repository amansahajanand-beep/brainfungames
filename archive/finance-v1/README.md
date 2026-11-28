# Finance v1 (archived)

Multi-source finance sheet: AdMob, Ad Manager, Google Ads, Firebase, apps mapping, GST.
Removed from the live app on request ("only AdSense for now").

- lib/finance/*, public/finance.js : the feature files
- snapshots/ : full copies of every file as they were WITH the feature (server.js, test.js, lib/google.js, lib/reports.js, lib/store.js, public/app.js, public/connections.js, public/index.html, public/style.css, data/db.json)

To restore: copy lib/finance and public/finance.js back, then copy the snapshot files over their originals (snapshot names use "_" for "/").
