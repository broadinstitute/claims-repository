-- Stars and trending (docs/collections.md, service/stars.py).
--
-- collection_stars: who starred which collection. Only counts are public; the emails are read only by the account
-- API, for the user's own stars. Starring is idempotent (one row per collection and email); unstarring deletes it.
-- collection_activity_daily: per collection and UTC day, the successful runQuery calls (GraphQL runQuery and REST
-- POST /v1/collections/{c}/queries/{name}:run) and the stars given that day (not taken back by an unstar). The
-- service adds to a row with INSERT ... ON DUPLICATE KEY UPDATE; a query run is counted after the query's own
-- writes, in its own short transaction, best effort.
-- Each statement has one effect (scripts/migrate.py tolerates "already exists" on a re-run).

CREATE TABLE IF NOT EXISTS collection_stars (
  collection_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  email VARCHAR(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  starred_at DATETIME NOT NULL,
  PRIMARY KEY (collection_key, email),
  KEY idx_cs_email (email, starred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS collection_activity_daily (
  collection_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  day DATE NOT NULL,
  query_runs BIGINT NOT NULL DEFAULT 0,
  new_stars INT NOT NULL DEFAULT 0,
  PRIMARY KEY (collection_key, day),
  KEY idx_cad_day (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
