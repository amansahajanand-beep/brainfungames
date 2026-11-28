# AdSense Hub

A dashboard for Google AdSense data with an admin, sub-admins and team members, each limited to the sites, metrics and filters they are given.

- **frontend/** React app (Vite, React Router, Chart.js)
- **backend/** Node + Express API, PostgreSQL storage and the sync scheduler

## Run it (one server)

```powershell
cd frontend
npm install
npm run build

cd ..\backend
npm install
copy .env.example .env      # then edit .env
npm start
```

Open http://localhost:3000 (set `PORT` in `backend/.env` to change it). The backend serves the built React app from `frontend/dist`.

## Develop (hot reload)

```powershell
cd backend
npm start                   # API on :3000
```

```powershell
cd frontend
npm run dev                 # app on http://localhost:5173, /api is proxied to :3000
```

If the API runs on another port: `$env:API_TARGET="http://localhost:3100"; npm run dev`. For the Google sign-in return trip to land on the dev server, set `FRONTEND_URL=http://localhost:5173` in `backend/.env`.

## First sign-in

The first admin is created automatically: username `admin`, password from `ADMIN_PASSWORD` in `backend/.env` (default `ChangeMe123!`). This only happens when no users exist yet. Change the password from the sidebar after signing in.

## Database and stored data

With a PostgreSQL database configured, everything is stored there: users and permissions, saved reports, the activity log, settings, and the AdSense numbers themselves.

1. Create an empty database, e.g. `CREATE DATABASE adsense_hub;`
2. Put the connection in `backend/.env` (`PG_HOST`, `PG_PORT`, `PG_USER`, `PG_PASSWORD`, `PG_DATABASE`, or `DATABASE_URL`) and restart.
3. The tables are created automatically (`backend/db/schema.sql`). The first time, the users, settings and activity already in `backend/data/db.json` are copied in; the file is left untouched as a backup.

Once a database is configured it must be reachable, otherwise the server refuses to start rather than quietly using old data. With **no** database configured the app works as before (data in `backend/data/db.json`, reports read straight from AdSense or the demo data).

`backend/data/secret.key` (signs login tokens and seals the Google token) stays a file and is never stored in the database. Keep it private and keep it with your backups.

### Data sync (the scheduler)

Needs the database. It copies AdSense data into the tables, the same pattern as AdNexus (`node-cron`, timezone `APP_TIMEZONE`):

| When | What |
| --- | --- |
| every hour at :20 | yesterday and today (today keeps moving, yesterday gets late revisions) |
| every day at 04:15 | the last 30 days, to pick up AdSense's revisions |
| every 10 minutes | one more step of the **history backfill**: walks backwards in 31-day chunks, remembering where it is, until it reaches the start of the account's data |
| at start-up | today, then the 30-day window, then the backfill runs until it is done |

Reports are answered from the database whenever the stored data can answer them exactly (any mix of day / week / month, site, country, device; or one of ad unit, ad format, product, custom channel; and their filters). Anything else (other dimensions, page views per ad unit, Active View, dates older than the backfill has reached) is answered live from AdSense, so nothing is ever approximated. The Reports page shows which one you got ("Stored data · synced 14:20").

Each AdSense account, and the built-in demo account, has its own stored data, so switching between demo and live never deletes or mixes anything.

Manage it in **Admin > Data sync** (status, run history, run now, walk history again), or from the command line:

```powershell
cd backend
npm run sync -- status
npm run sync -- today
npm run sync -- range 2025-01-01 2025-03-31
npm run sync -- backfill
npm run worker              # only the scheduler, no web server (set SYNC_DISABLED=true on the API server)
npm run dev:memdb           # the whole app on an in-memory database, to try it without installing PostgreSQL
```

## Connect Google AdSense

1. In Google Cloud Console enable the **AdSense Management API** and create an OAuth client of type **Web application**.
2. Put these in `backend/.env`:
   ```
   GOOGLE_CLIENT_ID=...apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   GOOGLE_REDIRECT_URI=http://localhost:3000/auth/adsense/callback
   ```
   Add the same redirect URI to the OAuth client, then restart the backend.
3. In the app go to **Admin > Connections**, click **Connect with Google**, choose the AdSense account and switch to live data. The sync then starts storing your real data.

Without these it runs on built-in demo data.

## Tests

```powershell
cd backend
npm test
```

Runs the permission rules and Google flow against the JSON file and against PostgreSQL (in-memory), the store tests, and the stored-data tests (database answers must equal the source's, for many report shapes). They never read your `.env`. They use an in-memory PostgreSQL emulator, so run the app against a real PostgreSQL once before relying on it.

## Layout

| Path | What it is |
| --- | --- |
| `backend/server.js` | Express server, login, permissions, Google connection and sync routes, serves `frontend/dist` |
| `backend/db/schema.sql` | The database schema (applied automatically; later changes go in `db/migrations/`) |
| `backend/lib/store.js`, `store-pg.js` | Users, settings, activity, saved reports: JSON file or PostgreSQL |
| `backend/lib/warehouse.js` | Stored AdSense numbers: writing a date range, and answering reports from them |
| `backend/lib/sync/` | Sync jobs (hourly, daily, backfill) and the cron scheduler |
| `backend/lib/reports.js`, `adsense.js`, `google.js` | Report engine and permissions, AdSense source (live or demo), Google OAuth |
| `backend/data/` | `db.json` (used only without a database) and `secret.key`. Keep private |
| `frontend/src/pages/` | Overview, Reports, Admin (Sub-admins, Connections, Data sync, Activity), Login |
| `archive/` | `vanilla-frontend/` the previous plain-JavaScript frontend; `finance-v1/` the removed AdMob / Ad Manager / Google Ads / Firebase finance sheet |
