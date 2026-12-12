-- Spy engine: viral TikToks + long-running Meta ads, found automatically.
--
-- Two tables, both server-only (service role; RLS on with no policies):
--
-- spy_items  — one row per video/ad, shared by every user. Keyed by
--              "platform:external_id" so the same TikTok found by two scans
--              is stored once. Each scan that sees it appends a metrics
--              snapshot, which turns "views per hour since posting" into real
--              measured growth. The teardown is cached here too, so an ad is
--              analysed (and paid for) once, whoever opens it.
-- spy_scans  — one row per scan. Same query within the cache window reuses
--              the latest scan instead of re-running the scrapers.
--
-- The app works without these tables (no cache, no growth history), so this
-- can be applied whenever.

CREATE TABLE IF NOT EXISTS spy_items (
  key            text PRIMARY KEY,                 -- "tiktok:7234..." | "meta:9876..."
  platform       text NOT NULL,                    -- tiktok | meta
  data           jsonb NOT NULL,                   -- normalized item (lib/spy/types.ts SpyItem)
  snapshots      jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{t, views, likes, comments, shares}] newest last, max 20
  teardown       jsonb,                            -- cached teardown, null until someone opens it
  teardown_at    timestamptz,
  first_seen_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS spy_items_last_seen_idx ON spy_items (last_seen_at DESC);

CREATE TABLE IF NOT EXISTS spy_scans (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  query_key   text NOT NULL,                       -- normalized keywords|platforms|country
  query       jsonb NOT NULL,
  results     jsonb NOT NULL,                      -- [{key, score, tags, signals}] ranked
  patterns    jsonb,                               -- cross-video analysis
  sources     jsonb,                               -- per-source status {tiktok: {ok, count, error}}
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS spy_scans_query_idx ON spy_scans (query_key, created_at DESC);
CREATE INDEX IF NOT EXISTS spy_scans_user_idx ON spy_scans (user_id, created_at DESC);

ALTER TABLE spy_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE spy_scans ENABLE ROW LEVEL SECURITY;
