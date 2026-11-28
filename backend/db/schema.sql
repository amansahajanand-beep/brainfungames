-- AdSense Hub: PostgreSQL schema. Applied automatically on start (see lib/schema.js); later changes go in db/migrations/NNN_name.sql.
-- Every table below exists because a dashboard screen reads or writes it; the comment above each group says which.
-- Rules used throughout: uuid keys for things people create, bigint counters for the big fact tables, money as NUMERIC
-- (not float), every timestamp is timestamptz, deleting a parent removes what belongs to it.

/* ============================================================================================================
   A. WHO CAN SEE WHAT                                   Screens: Login, Admin > Sub-admins / My team, every report
   ============================================================================================================ */

-- One row per person. A sub-admin is created by the admin; a team member is created by a sub-admin (created_by = their
-- manager). Deleting a manager deletes their team (same rule the app has today).
CREATE TABLE users (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username         text NOT NULL,
  display_name     text NOT NULL,
  role             text NOT NULL CHECK (role IN ('admin', 'subadmin', 'member')),
  password_hash    text NOT NULL,                          -- scrypt "salt:hash"
  is_active        boolean NOT NULL DEFAULT true,
  created_by       uuid REFERENCES users (id) ON DELETE CASCADE,
  -- what they may use ("all_*" = everything, otherwise the grant tables below list the allowed ids; admin ignores these)
  all_metrics      boolean NOT NULL DEFAULT false,
  all_dimensions   boolean NOT NULL DEFAULT false,
  all_sites        boolean NOT NULL DEFAULT false,
  max_days         integer CHECK (max_days IS NULL OR max_days > 0),   -- longest period per report, NULL = unlimited
  can_export       boolean NOT NULL DEFAULT false,
  can_manage_users boolean NOT NULL DEFAULT false,         -- may add their own team
  max_team_size    integer NOT NULL DEFAULT 10 CHECK (max_team_size > 0),
  last_login_at    timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_has_a_manager CHECK (role <> 'member' OR created_by IS NOT NULL),
  CONSTRAINT only_subadmins_manage CHECK (role = 'subadmin' OR can_manage_users = false)
);
CREATE UNIQUE INDEX users_username_key ON users (lower(username));    -- sign-in is case-insensitive
CREATE INDEX users_created_by_idx ON users (created_by);               -- "my team" list

-- The metric / dimension ids are the AdSense API names (ESTIMATED_EARNINGS, COUNTRY_NAME ...). The catalogue lives in code,
-- so these two tables hold plain ids rather than a foreign key.
CREATE TABLE user_metric_grants    (user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE, metric_id    text NOT NULL, PRIMARY KEY (user_id, metric_id));
CREATE TABLE user_dimension_grants (user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE, dimension_id text NOT NULL, PRIMARY KEY (user_id, dimension_id));

-- Admin > Activity (sign-ins, reports run, account changes). Kept after a user is deleted, with the name they had.
CREATE TABLE audit_events (
  id          bigserial PRIMARY KEY,
  user_id     uuid REFERENCES users (id) ON DELETE SET NULL,
  username    text,
  action      text NOT NULL,                               -- login | report | user.create | google.connect | sync.run ...
  detail      jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_time_idx ON audit_events (created_at DESC);
CREATE INDEX audit_events_user_idx ON audit_events (user_id, created_at DESC);

-- Reports > "Saved reports" (today stored in the browser; this makes them follow the person to any device).
CREATE TABLE saved_reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name        text NOT NULL,
  config      jsonb NOT NULL,                              -- period, grouping, metrics, filters exactly as the builder holds them
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

-- Small switches: which account the dashboard shows (key 'active_account'), default timezone, and so on.
CREATE TABLE app_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES users (id) ON DELETE SET NULL
);

/* ============================================================================================================
   B. THE ADSENSE ACCOUNT AND ITS SITES                   Screens: Admin > Connections, site pickers, scoped access
   ============================================================================================================ */

-- One row per AdSense account, plus one built-in "demo" account. The dashboard shows whichever is active
-- (app_settings 'active_account'), so switching demo <-> live never deletes or mixes data.
CREATE TABLE adsense_accounts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id      text NOT NULL UNIQUE,                  -- 'pub-1234567890123456', or 'demo'
  display_name      text,
  currency          char(3) NOT NULL DEFAULT 'USD',
  time_zone         text,                                  -- the account's reporting time zone
  is_demo           boolean NOT NULL DEFAULT false,
  is_active         boolean NOT NULL DEFAULT true,
  google_email      text,
  connected_at      timestamptz,                           -- the sealed Google token itself lives in app_settings ('google'), never in this table
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Sites of an account. Access grants point here, so renaming/removing a site is one change.
CREATE TABLE sites (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES adsense_accounts (id) ON DELETE CASCADE,
  domain      text NOT NULL,
  state       text,                                        -- READY | GETTING_READY | NEEDS_ATTENTION (from AdSense)
  first_seen  date,
  last_seen   date,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, domain)
);
CREATE TABLE user_site_grants (
  user_id  uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  site_id  uuid NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, site_id)
);
CREATE INDEX user_site_grants_site_idx ON user_site_grants (site_id);

-- The words behind the breakdowns, stored once instead of in every fact row: countries, device types, ad units,
-- ad formats, products and custom channels. Also feeds the filter-value suggestions in the report builder.
CREATE TABLE dim_values (
  id          bigserial PRIMARY KEY,
  account_id  uuid NOT NULL REFERENCES adsense_accounts (id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('COUNTRY', 'PLATFORM', 'AD_UNIT', 'AD_FORMAT', 'PRODUCT', 'CUSTOM_CHANNEL')),
  code        text NOT NULL DEFAULT '',                    -- e.g. IN, MOBILE
  name        text NOT NULL,                               -- e.g. India, Mobile
  UNIQUE (account_id, kind, name),
  UNIQUE (id, kind)                                        -- lets fact_dim_daily prove a value belongs to the right kind
);

/* ============================================================================================================
   C. THE NUMBERS                                          Screens: Overview, Reports (everything with a number)
   Only additive counts are stored. Rates (CTR, RPM, CPC, coverage) are computed from sums at query time, so they stay
   correct when rows are added up by day, week, month, site, country ...
   ============================================================================================================ */

-- Whole account per day. Overview cards, sparklines, the trend chart and "best / slowest day" read this (tiny table).
CREATE TABLE fact_daily (
  account_id                uuid NOT NULL REFERENCES adsense_accounts (id) ON DELETE CASCADE,
  report_date               date NOT NULL,
  earnings                  numeric(18, 6) NOT NULL DEFAULT 0,
  page_views                bigint NOT NULL DEFAULT 0,
  impressions               bigint NOT NULL DEFAULT 0,
  clicks                    bigint NOT NULL DEFAULT 0,
  ad_requests               bigint NOT NULL DEFAULT 0,
  matched_ad_requests       bigint NOT NULL DEFAULT 0,
  individual_ad_impressions bigint NOT NULL DEFAULT 0,
  synced_at                 timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, report_date)
);

-- Per site per day: the same Overview for people limited to some sites, and "Top sites".
CREATE TABLE fact_site_daily (
  account_id                uuid NOT NULL REFERENCES adsense_accounts (id) ON DELETE CASCADE,
  report_date               date NOT NULL,
  site_id                   uuid NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
  earnings                  numeric(18, 6) NOT NULL DEFAULT 0,
  page_views                bigint NOT NULL DEFAULT 0,
  impressions               bigint NOT NULL DEFAULT 0,
  clicks                    bigint NOT NULL DEFAULT 0,
  ad_requests               bigint NOT NULL DEFAULT 0,
  matched_ad_requests       bigint NOT NULL DEFAULT 0,
  individual_ad_impressions bigint NOT NULL DEFAULT 0,
  synced_at                 timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, report_date, site_id)
);
CREATE INDEX fact_site_daily_site_idx ON fact_site_daily (site_id, report_date);

-- The detailed grain: day x site x country x device. Answers Reports that group or filter by any mix of
-- date / week / month / site / country / device, and "Top countries" / "Earnings by device".
CREATE TABLE fact_grain_daily (
  account_id                uuid NOT NULL REFERENCES adsense_accounts (id) ON DELETE CASCADE,
  report_date               date NOT NULL,
  site_id                   uuid NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
  country_id                bigint NOT NULL REFERENCES dim_values (id),
  platform_id               bigint NOT NULL REFERENCES dim_values (id),
  earnings                  numeric(18, 6) NOT NULL DEFAULT 0,
  page_views                bigint NOT NULL DEFAULT 0,
  impressions               bigint NOT NULL DEFAULT 0,
  clicks                    bigint NOT NULL DEFAULT 0,
  ad_requests               bigint NOT NULL DEFAULT 0,
  matched_ad_requests       bigint NOT NULL DEFAULT 0,
  individual_ad_impressions bigint NOT NULL DEFAULT 0,
  synced_at                 timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, report_date, site_id, country_id, platform_id)
);
CREATE INDEX fact_grain_site_idx ON fact_grain_daily (account_id, site_id, report_date);   -- scoped users
CREATE INDEX fact_grain_country_idx ON fact_grain_daily (account_id, country_id, report_date);

-- Breakdowns AdSense cannot combine with country/device: day x site x ONE of ad unit / ad format / product / custom
-- channel. Page views are not available per ad unit, so there is no page_views column here.
CREATE TABLE fact_dim_daily (
  account_id                uuid NOT NULL REFERENCES adsense_accounts (id) ON DELETE CASCADE,
  report_date               date NOT NULL,
  site_id                   uuid NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
  dim_kind                  text NOT NULL CHECK (dim_kind IN ('AD_UNIT', 'AD_FORMAT', 'PRODUCT', 'CUSTOM_CHANNEL')),
  value_id                  bigint NOT NULL,
  earnings                  numeric(18, 6) NOT NULL DEFAULT 0,
  impressions               bigint NOT NULL DEFAULT 0,
  clicks                    bigint NOT NULL DEFAULT 0,
  ad_requests               bigint NOT NULL DEFAULT 0,
  matched_ad_requests       bigint NOT NULL DEFAULT 0,
  individual_ad_impressions bigint NOT NULL DEFAULT 0,
  synced_at                 timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, report_date, site_id, value_id),
  FOREIGN KEY (value_id, dim_kind) REFERENCES dim_values (id, kind)       -- an ad unit id can never be stored as a country
);
CREATE INDEX fact_dim_kind_idx ON fact_dim_daily (account_id, dim_kind, report_date);

/* ============================================================================================================
   D. KEEPING THE NUMBERS UP TO DATE                       Screens: Admin > Data sync (status, history, run now)
   ============================================================================================================ */

-- Where the history walk is, and how far back the stored data is complete (reports older than covered_from still go
-- to AdSense live until the walk gets there). One row per account.
CREATE TABLE sync_state (
  account_id            uuid PRIMARY KEY REFERENCES adsense_accounts (id) ON DELETE CASCADE,
  cursor_date           date,                              -- next period (going backwards) the backfill will fetch
  covered_from          date,                              -- earliest day fully stored
  backfill_done         boolean NOT NULL DEFAULT false,    -- reached the start of the account's data
  empty_streak          integer NOT NULL DEFAULT 0,
  fail_streak           integer NOT NULL DEFAULT 0,
  rows_total            bigint NOT NULL DEFAULT 0,
  last_error            text,
  last_today_sync_at    timestamptz,                       -- the hourly job
  last_today_error      text,
  last_recent_sync_at   timestamptz,                       -- the daily 30-day job
  updated_at            timestamptz NOT NULL DEFAULT now()
);

-- One row per sync run: what ran, which dates, how many rows, and the error if it failed. The newest ~300 are kept.
CREATE TABLE sync_runs (
  id           bigserial PRIMARY KEY,
  account_id   uuid NOT NULL REFERENCES adsense_accounts (id) ON DELETE CASCADE,
  job          text NOT NULL CHECK (job IN ('today', 'recent', 'backfill', 'manual')),
  start_date   date,
  end_date     date,
  status       text NOT NULL CHECK (status IN ('running', 'ok', 'failed')),
  rows_grain   integer NOT NULL DEFAULT 0,
  rows_dim     integer NOT NULL DEFAULT 0,
  error        text,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX sync_runs_account_idx ON sync_runs (account_id, id DESC);

-- The built-in demo account, so the dashboard always has something to show before Google is connected.
INSERT INTO adsense_accounts (publisher_id, display_name, is_demo) VALUES ('demo', 'Demo data', true) ON CONFLICT (publisher_id) DO NOTHING;
