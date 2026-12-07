-- DAPPER version migrations (docs/dapper-version-migration.md, service/dapper_migration.py).
--
-- dapper_migrations: one row per migration run. A run is planned (a dry run that writes only this row), then
-- applied. `progress` holds the phase cursor so an interrupted apply resumes where it stopped; every write an
-- apply makes is keyed by content ids, so repeating a batch changes nothing.
-- object_id_aliases: an id a migration replaced, and the id that replaces it under `to_version`. The old object
-- is never edited or deleted; GET /v1/objects/<old id> serves it with `deprecated_by`.
-- object_versions: the DAPPER version each object's id was minted under (written by deposits, by serving a
-- collection claim, and by migrations).
-- collection_dapper_versions: what a migration did to each collection release.
-- deposits.dapper_version: the version a deposit was checked under; deposits.migration_id and migrated_from: set on
-- the deposits a migration writes (its run, and the deposit it converted).
-- All additive. Each statement has one effect (scripts/migrate.py tolerates "already exists" on a re-run).

CREATE TABLE IF NOT EXISTS dapper_migrations (
  migration_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  to_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  to_commit VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL,
  state VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  phase VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
  progress TEXT NULL,
  scope TEXT NULL,
  release_versions TEXT NULL,
  plan_report MEDIUMTEXT NULL,
  apply_report MEDIUMTEXT NULL,
  created_by VARCHAR(320) NULL,
  created_at DATETIME NOT NULL,
  started_at DATETIME NULL,
  finished_at DATETIME NULL,
  heartbeat_at DATETIME NULL,
  cancel_requested TINYINT NOT NULL DEFAULT 0,
  error TEXT NULL,
  PRIMARY KEY (migration_id),
  KEY idx_dm_state (state, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS object_id_aliases (
  old_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  new_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  from_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  to_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  reason VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  migration_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (old_id, to_version),
  KEY idx_alias_new (new_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS object_versions (
  object_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  dapper_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  recorded_at DATETIME NOT NULL,
  PRIMARY KEY (object_id),
  KEY idx_ov_version (dapper_version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS collection_dapper_versions (
  collection_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  dapper_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  outcome VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  successor_version VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  migration_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  detail TEXT NULL,
  recorded_at DATETIME NOT NULL,
  PRIMARY KEY (collection_key, version, dapper_version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

ALTER TABLE deposits ADD COLUMN dapper_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL;

ALTER TABLE deposits ADD COLUMN migration_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL;

ALTER TABLE deposits ADD COLUMN migrated_from VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL;
