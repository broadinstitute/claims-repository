// Browser-side calls to the admin API, always through the same-origin proxy
// (/api/admin/*), which adds the server's signed assertion.

export class AdminApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

type Params = Record<string, string | number | boolean | null | undefined>;

export async function adminGet<T>(path: string, params?: Params): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const res = await fetch(`/api/admin/${path}${search.size ? `?${search}` : ""}`, { cache: "no-store", headers: { Accept: "application/json" } });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) { window.location.assign("/admin/signin"); }
  if (!res.ok) throw new AdminApiError(typeof body.error === "string" ? body.error : `${res.status} ${res.statusText}`, res.status);
  return body as T;
}

/** A write through the proxy (the paths policy.ts lists as writable). Same 401 redirect and errors as adminGet. */
export async function adminPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`/api/admin/${path}`, {
    method: "POST", cache: "no-store",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { window.location.assign("/admin/signin"); }
  if (!res.ok) throw new AdminApiError(typeof data.error === "string" ? data.error : `${res.status} ${res.statusText}`, res.status);
  return data as T;
}

export type Release = { id: string; version: string; publishedAt: string | null; gitCommit: string | null };
export type ReleaseRef = Release & { isCurrent: boolean };
/** A dimension value on a dataset: the stored value and its label (null when the registry has none). */
export type DimensionValues = Record<string, { value: string; label: string | null }>;

export type CollectionSummary = {
  key: string; title: string; description: string | null; methods: string[]; owners: string[];
  currentRelease: Release | null; releases: number; datasets: number;
  claims: { minted: number }; updatedAt: string | null;
};


export type Overview = {
  asOf: string;
  database: { backend: "sqlite" | "mysql"; name: string; pingMs: number };
  claims: { minted: number; uncollected: number; assertions: number; lastAssertedAt: string | null; minted24h: number; asserted24h: number };
  collections: CollectionSummary[];
  objectsByClass: { className: string; count: number }[];
  mintTimeline: { date: string; minted: number }[];
  api: { startedAt: string; uptimeSeconds: number; requests: number; errors5xx: number; graphql: { requests: number; ok: number; failed: number; minted: number; reasserted: number } };
  registration: { enabled: boolean; roots: string[] };
};

export type Spec = Record<string, unknown>;

export type DatasetFile = { role: string; fileId: string; filename: string | null; sha256: string | null; sizeBytes: number | null; location: string | null };
export type CollectionDataset = {
  id: string; dimensions: DimensionValues; files: DatasetFile[];
  counts: Record<string, number>; claims: { minted: number };
};
export type TemplateClaim = {
  key: string; statement: string;
  proposition: { statement?: string; subject?: string; relation?: string; object?: string; kind?: string };
  classify: string | null; scores: string[];
  minted: number; assertions: number;
  example: { claimId: string; statement: string | null } | null;
};
export type CollectionTemplate = {
  name: string; version: string; for: string; groupBy: string | null; fileId: string; path: string; sha256: string;
  claims: TemplateClaim[];
};
export type MetricInfo = { name: string; scoreKind: string; scale: string; better: string; description: string | null; interpretation: string | null };
export type QueryExample = { variables: Record<string, unknown>; rest: unknown; body: unknown; graphql: unknown };
export type CollectionQuery = {
  name: string; description: string | null; params: Record<string, Spec>; plan: unknown;
  example: QueryExample | null; fileId: string; path: string; sha256: string;
};
export type SourceFile = { kind: "manifest" | "template" | "query"; name: string; path: string; fileId?: string; sha256: string; sizeBytes: number | null };

export type CollectionDetail = CollectionSummary & {
  dapperProfile: string | null;
  release: ReleaseRef;
  releaseHistory: ReleaseRef[];
  dimensions: { name: string; resolve: string | null; description: string | null }[];
  entities: Record<string, Spec>;
  rowKinds: Record<string, Spec>; edgeKinds: Record<string, Spec>;
  fileRoles: Record<string, Spec>;
  metrics: MetricInfo[];
  tierRules: Record<string, Spec>;
  datasets: CollectionDataset[];
  templates: CollectionTemplate[];
  queries: CollectionQuery[];
  sourceFiles: SourceFile[];
  dapperDocumentUrl: string | null;
  manifest: unknown;
};

/** run_query's result object, returned unchanged by the read-only example endpoint. */
export type QueryRun = {
  collection: string; release: { id: string; version: string }; query: string;
  variables: Record<string, unknown>; rows: Record<string, unknown>[]; warnings: string[];
};

export type ClaimRow = {
  claimId: string; collection: string | null; claimKey: string | null; kind: string | null;
  subject: string | null; datasetId: string | null; dimensions: DimensionValues | null;
  minted: boolean; timesAsserted: number; mintedAt: string | null; lastAssertedAt: string | null;
};
export type ClaimList = { total: number; page: number; pageSize: number; rows: ClaimRow[] };

export type ScoreDoc = { id: string; missing?: boolean; metric?: string; score_kind?: string; value?: number; interpretation?: string };
export type EvidenceDoc = { id: string; missing?: boolean; name?: string; explanation?: string; [key: string]: unknown };
export type Triple = { subject: string; predicate: string; object: string };

export type ClaimSource = {
  collection: string | null; claimKey: string;
  template: { name: string; version: string; fileId: string } | null;
  releases: string[];
  dataset: { id: string; dimensions: DimensionValues };
  row: null | {
    rowId: number | string; kind: string;
    subject: { id: string; value: string; label: string | null };
    object: { id: string; label: string | null };
    columns: Record<string, unknown>; fileId: string;
  };
  group: null | { edgeKind: string; id: string; label: string | null; count: number };
};

export type ClaimDetail = {
  claimId: string; minted: boolean; identityProfile: string; timesAsserted: number;
  mintedAt: string | null; lastAssertedAt: string | null; method: string | null;
  collection: string | null; claimKey: string | null;
  triple: Triple | null; statement: string | null;
  verification: { collectionBacked: boolean; renders: boolean | null; storedMatches: boolean | null; error: string | null };
  claim: Record<string, unknown>; proposition: Record<string, unknown> | null;
  scores: ScoreDoc[]; evidence: EvidenceDoc[];
  source: ClaimSource | null;
  claimsAssessingProposition: number; resolverUrl: string;
};

// The object browser: any stored object of any class, as stored.

export type ObjectSummary = { id: string; className: string | null; label: string | null; stored: boolean };
export type ObjectRow = {
  id: string; className: string; label: string | null; identityProfile: string; timesSeen: number;
  createdAt: string | null; lastSeenAt: string | null; slots: string[];
};
export type ObjectList = { total: number; page: number; pageSize: number; rows: ObjectRow[] };
export type ClassCount = { className: string; count: number };
export type ObjectClasses = { total: number; classes: ClassCount[]; edgeClasses: ClassCount[]; deposits: number };
export type DepositRef = {
  depositId: string; receivedAt: string | null; objectCount: number;
  depositor: { keyId: string; name: string }; status?: string;
};
export type DepositList = { total: number; page: number; pageSize: number; rows: DepositRef[] };
export type ObjectEdge = {
  className: string; subject: string; object: string; predicate: string | null; document: unknown; depositIds: string[];
  subjectSummary?: ObjectSummary | null; objectSummary?: ObjectSummary | null;
};
export type Doc = Record<string, unknown>;
export type ObjectDetail = {
  id: string; stored: boolean; className: string | null; label: string | null; identityProfile: string | null;
  timesSeen: number; createdAt: string | null; lastSeenAt: string | null; document: Doc | null; triple: Triple | null;
  references: (ObjectSummary & { slot: string })[];
  referencedBy: { total: number; objects: ObjectSummary[] };
  edges: ObjectEdge[]; deposits: DepositRef[]; resolverUrl: string | null;
};

// Scientific accounts: one account with everything it points at, each object as stored.

export type AccountRow = {
  id: string; question: string | null; claims: number; attributedTo: string[]; storedAt: string | null;
  timesSeen: number; deposits: number; lastDeposit: DepositRef | null;
};
export type AccountList = { total: number; page: number; pageSize: number; rows: AccountRow[] };
export type StoredNode = { id: string; document: Doc | null };
export type AccountQuote = { id: string; document: Doc | null; file: StoredNode | null; derivedFrom: StoredNode[] };
export type AccountEvidence = { id: string; document: Doc | null; publication: StoredNode | null; quotes: AccountQuote[] };
export type AccountClaim = { id: string; document: Doc | null; proposition: StoredNode | null; triple: Triple | null; evidence: AccountEvidence[] };
export type AccountDetail = {
  id: string; document: Doc; storedAt: string | null; timesSeen: number;
  question: StoredNode | null; activity: StoredNode | null; attributedTo: StoredNode[];
  claims: AccountClaim[]; deposits: DepositRef[]; edges: ObjectEdge[]; objectsByClass: ClassCount[];
  missing: string[]; resolverUrl: string;
};

// Registration (the Add collection flow).

export type RegistrationSources = {
  enabled: boolean; roots: string[];
  collections: { path: string; key: string | null; title: string | null; releases: { path: string; version: string | null }[] }[];
};

export type StepStatus = "ok" | "warning" | "error" | "skipped";
export type ReleaseState = "new-collection" | "new-version" | "already-published" | "conflict" | "unknown";

export type CheckResult = {
  ok: boolean;
  steps: { id: string; title: string; status: StepStatus; messages: string[] }[];
  collection: null | {
    key: string; title: string; description: string | null; methods: string[]; owners: string[]; dapperProfile: string | null;
    dimensions: unknown; entities: unknown; rowKinds: unknown; edgeKinds: unknown; fileRoles: unknown; metrics: unknown; tierRules: unknown;
    templates: { name: string; version: string; for: string; claims: string[] }[];
    queries: string[];
    sourceFiles: { kind: string; name: string; path: string; sha256: string; sizeBytes: number | null }[];
    mintingDigest: string | null;
  };
  git: null | { commit: string | null; dirty: boolean; codeVersion: string | null };
  release: null | { version: string; releaseId: string | null; state: ReleaseState; previousReleaseId: string | null; currentVersion: string | null };
  datasets: {
    index: number;
    dimensions: Record<string, { raw: string; value: string; label: string | null; resolved: boolean }>;
    datasetId: string | null; alreadyIngested: boolean;
    files: { role: string; path: string; exists: boolean; insideRoots: boolean; sizeBytes: number | null; sha256: string | null; location: string | null }[];
  }[];
  samples: { template: string; kind: string; dataset: number; subject: string; claims: { key: string; claimId: string; statement: string | null; name: string | null }[] }[];
  warnings: string[];
};

export type Job = {
  id: string; state: "running" | "succeeded" | "failed"; phase: string | null;
  collectionDir: string; releaseFile: string; requireClean: boolean; startedBy: string;
  startedAt: string; finishedAt: string | null; seconds: number;
  collection: string | null; version: string | null; releaseId: string | null;
  stats: Record<string, unknown> | null; warnings: string[]; error: string | null;
};

// Deposit keys (the Keys page). The list never carries a key or its hash; `key` exists only in the issue response.

export type DepositKey = {
  keyId: string; name: string; createdAt: string; createdBy: string | null;
  revokedAt: string | null; revokedBy: string | null; deposits: number; lastDepositAt: string | null;
  /** Collections this key may deposit into (open, fill and close their releases). */
  collections: string[];
};
export type KeyGrants = { keyId: string; collections: string[] };
export type DepositKeyList = { asOf: string; keys: DepositKey[] };
/** The 201 from POST keys: the only time the key leaves the service, which stores just its SHA-256. */
export type IssuedDepositKey = { keyId: string; name: string; key: string };
export type RevokedDepositKey = { keyId: string; revoked: true };

export type TableInfo = { name: string; available: boolean; rows?: number; countMs?: number; columns?: number; primaryKey?: string[]; dataBytes?: number | null; indexBytes?: number | null };
export type Tables = { asOf: string; backend: "sqlite" | "mysql"; tables: TableInfo[]; migrations: { version: string; appliedAt: string | null }[]; pendingMigrations: string[] };
export type Cell = string | number | boolean | null | { text: string; truncated: number };
export type TableRows = { table: string; columns: { name: string; type: string; pk: number }[]; orderBy: string[]; total: number; page: number; pageSize: number; rows: Record<string, Cell>[] };

export type RouteStats = { method: string; route: string; count: number; errors4xx: number; errors5xx: number; meanMs: number | null; p50Ms: number | null; p95Ms: number | null; samples: number; lastAt: string | null; lastStatus: number | null };
export type Activity = {
  asOf: string;
  telemetry: {
    startedAt: string; uptimeSeconds: number; sampleWindow: number; routes: RouteStats[];
    graphql: { requests: number; ok: number; failed: number; minted: number; reasserted: number; lastAt: string | null; rootFields: { field: string; count: number }[] };
  };
  recentAssertions: { claimId: string; timesAsserted: number; mintedAt: string | null; lastAssertedAt: string | null; triple: Triple | null }[];
  authEvents: { at: string; event: string; email: string | null; detail: string | null }[];
};

/** A CLI sign-in waiting for approval (GET device/{code}). Host and client are what the CLI reported. */
export type DeviceRequest = { userCode: string; client: string | null; host: string | null; ip: string | null; requestedAt: string; expiresAt: string };
export type DeviceDecision = DeviceRequest & { status: "approved" | "denied" };
/** A CLI session: a publisher token issued by an approved sign-in. Never the token itself. */
export type CliSession = { tokenId: string; email: string; host: string | null; createdAt: string; expiresAt: string;
  lastUsedAt: string | null; revokedAt: string | null; revokedBy: string | null; state: "active" | "expired" | "revoked" };
export type CliSessionList = { asOf: string; tokens: CliSession[] };

// DAPPER versions and migrations (GET dapper, dapper/migrations/{id}). These come back snake_case, as
// service/dapper_migration.py builds them. Run timestamps are ISO 8601 with Z.

export type DapperVersionRef = { version: string; commit: string | null };
export type DapperVersions = {
  current: DapperVersionRef; archived: DapperVersionRef[];
  /** For each archived version, the releases DAPPER's converter steps through to reach the current one. */
  chains: Record<string, string[]>; problems: string[];
};
export type MigrationState = "new" | "planning" | "planned" | "applying" | "applied" | "failed" | "cancelled";
export type MigrationTotals = {
  claims_migrated: number; claims_drift: number; claims_render_error: number; deposits_migrated: number;
  deposits_refused: number; ids_replaced: number; blocked_collections: number; successor_releases: number;
  uncovered: number | null;
};
export type ClaimCounts = { same: number; migrated: number; already: number; drift: number; render_error: number; skipped_blocked: number };
export type MigrationReport = {
  mode: "plan" | "apply"; migration_id: string; to_version: string; versions: DapperVersions;
  releases: { collection: string; version: string; kind: "results"; dapper_profile: string | null;
    outcome: "checked" | "republish" | "blocked"; problems: string[] }[];
  claims: ClaimCounts & {
    total: number;
    by_collection: Record<string, ClaimCounts & { from_versions: Record<string, number> }>;
    objects_replaced: Record<string, number>;
    samples: Record<string, Record<string, unknown>[]>;
  };
  deposits: {
    total: number; same: number; migrated: number; cascade: number; already: number; refused: number; skipped_blocked: number;
    from_versions: Record<string, number>; by_collection: Record<string, Record<string, number>>; objects_replaced: Record<string, number>;
    refusals: { deposit_id: string; collection: string | null; problems: string[] }[];
    notes: { deposit_id: string; collection: string | null; note: string }[]; notes_total: number;
  };
  object_releases: {
    collection: string; kind: "objects"; current: string | null; open_releases: string[];
    /** Planned only; null in an apply report. */
    open_members_replaced?: number | null;
    outcome: "unchanged" | "successor" | "blocked" | "no_closed_release";
    members?: number; members_replaced?: number; successor_version?: string | null; needs_version?: boolean; reason?: string;
  }[];
  scan: null | { objects: number; same: number; covered: number; replaced?: number; republish?: number; other_profile: number; uncovered: Record<string, number>; invalid: Record<string, number>; samples: string[] };
  aliases_written: number;
  blocked_collections: { collection: string; reason: string }[];
  // Set when the run finishes; a report saved by a run that failed or was cancelled stops before these.
  warnings?: string[]; blockers?: string[]; ready?: boolean; totals?: MigrationTotals;
  /** Object collections that need a successor release version at apply time (not a blocker). */
  needs_release_versions?: string[];
};
type MigrationRunBase = {
  migration_id: string; to_version: string; to_commit: string | null; state: MigrationState;
  /** False when this build vendors a different DAPPER than the run migrates to: it can no longer be planned or applied. */
  targets_vendored: boolean;
  /** Planning or applying, but no heartbeat for a few minutes: its process stopped (a redeploy, a crash). */
  stalled: boolean; phase: string | null;
  /** Where an apply resumes from (the run's cursor) and, while running, `counts` for the current phase (keys vary). */
  progress: Record<string, unknown> & { counts?: Record<string, unknown> };
  release_versions: Record<string, string>; created_by: string | null; created_at: string; started_at: string | null;
  finished_at: string | null; heartbeat_at: string | null; cancel_requested: boolean; error: string | null;
};
export type MigrationRun = MigrationRunBase & { plan: MigrationReport | null; apply: MigrationReport | null };
/** A report's headline numbers, as the run list carries them. */
export type MigrationReportSummary = { mode: "plan" | "apply"; ready: boolean | null; blockers: string[] | null; totals: MigrationTotals | null };
export type MigrationRunSummary = MigrationRunBase & { plan: MigrationReportSummary | null; apply: MigrationReportSummary | null };
export type DapperOverview = {
  versions: DapperVersions;
  objects_by_version: Record<string, number>;
  aliases: number;
  deposits_by_version: Record<string, number>;
  collections: { collection_key: string; version: string; dapper_version: string; outcome: string; successor_version: string | null;
    migration_id: string; detail: string | null; recorded_at: string }[];
  runs: MigrationRunSummary[];
};
