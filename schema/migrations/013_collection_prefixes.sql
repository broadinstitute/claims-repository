-- Prefixes declared per collection, and their history (docs/prefixes.md). There is no repository-wide prefix
-- table: a collection's deposits (a DAPPER document's `prefixes`) and its manifest declare them. Binary
-- collation keeps `GEO` and `geo` distinct. The keys enforce the two rules within one collection: a prefix has
-- one expansion, and an expansion has one spelling.
-- scripts/migrate.py backfills collection_prefixes from published manifests when it is empty.

CREATE TABLE IF NOT EXISTS collection_prefixes (
  collection_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  prefix VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expansion VARCHAR(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  declared_at DATETIME NOT NULL,
  declared_by VARCHAR(255) NULL,
  deposit_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL,
  source VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (collection_key, prefix),
  UNIQUE KEY uq_cp_expansion (collection_key, expansion)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Every declaration and correction, oldest first: who changed a prefix, when, and from what.
CREATE TABLE IF NOT EXISTS collection_prefix_history (
  id BIGINT NOT NULL AUTO_INCREMENT,
  collection_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  prefix VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expansion VARCHAR(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  previous_expansion VARCHAR(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  changed_at DATETIME NOT NULL,
  changed_by VARCHAR(255) NULL,
  deposit_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL,
  source VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  note TEXT NULL,
  PRIMARY KEY (id),
  KEY idx_cph_collection (collection_key, prefix)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Which collections hold an object (GET /v1/objects/{id}, the admin overview): release_objects is keyed by
-- collection first, so a lookup by object needs its own index.
ALTER TABLE release_objects ADD KEY idx_robj_object (object_id, collection_key);
-- ... and a claim's release is found through its mint context, keyed by release first.
ALTER TABLE release_mint_contexts ADD KEY idx_rmc_activity (activity_id, release_id);
