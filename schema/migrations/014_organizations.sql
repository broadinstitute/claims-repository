-- Organizations, users and collection docs (docs/organizations.md, docs/collection-docs.md).
--
-- A user is a verified Google email, stored lower case, created the first time the site's server calls the
-- account API for it or it approves a CLI sign-in. Every user gets a personal organization; anyone signed in may
-- create a team organization. A collection belongs to one organization (collections.organization); a collection
-- with none is a legacy collection, which only the API's admins (CLAIMS_ADMIN_EMAILS) may publish to.
-- No collection is assigned here: scripts/assign_collection.py assigns one, for an operator.
--
-- A collection's docs are markdown pages pushed on their own (PUT /v1/publish/{collection}/docs). The current set
-- is collection_docs; every change is kept in collection_doc_history. Each page is also stored as a
-- content-addressed DAPPER File in dapper_objects (file_id). A page is at most 200 KB, so MEDIUMTEXT.
-- Each statement has one effect (scripts/migrate.py tolerates "already exists" on a re-run).

CREATE TABLE IF NOT EXISTS users (
  email VARCHAR(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  name VARCHAR(255) NULL,
  personal_org VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME NOT NULL,
  last_seen_at DATETIME NOT NULL,
  PRIMARY KEY (email),
  UNIQUE KEY uq_users_personal_org (personal_org)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS organizations (
  org_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(255) NOT NULL,
  kind VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_by VARCHAR(320) NOT NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (org_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS organization_members (
  org_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  email VARCHAR(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  role VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  added_by VARCHAR(320) NULL,
  added_at DATETIME NOT NULL,
  PRIMARY KEY (org_key, email),
  KEY idx_om_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

ALTER TABLE collections ADD COLUMN organization VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL;

ALTER TABLE collections ADD KEY idx_collections_org (organization);

CREATE TABLE IF NOT EXISTS collection_docs (
  collection_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  page VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  position INT NOT NULL,
  title VARCHAR(255) NOT NULL,
  markdown MEDIUMTEXT NOT NULL,
  sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  file_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  updated_at DATETIME NOT NULL,
  updated_by VARCHAR(320) NULL,
  PRIMARY KEY (collection_key, page)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS collection_doc_history (
  id BIGINT NOT NULL AUTO_INCREMENT,
  collection_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  page VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  change_kind VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  title VARCHAR(255) NULL,
  markdown MEDIUMTEXT NULL,
  sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  file_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NULL,
  changed_at DATETIME NOT NULL,
  changed_by VARCHAR(320) NULL,
  PRIMARY KEY (id),
  KEY idx_cdh_page (collection_key, page)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
