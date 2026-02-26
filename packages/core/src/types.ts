export interface VisualRegConfig {
  /** Directory where screenshots and reports are stored. Default: '.visual-reg' */
  snapshotDir: string;
  /** Pixel diff ratio threshold (0–1). Diffs below this are considered passing. Default: 0.01 */
  threshold: number;
  /** Azure Blob Storage container name. */
  azureContainer?: string;
  /**
   * Project identifier used as a prefix for all blobs — "orgname/reponame".
   * Allows multiple projects to share the same container.
   * Auto-resolved from GITHUB_REPOSITORY env var in CI if not set.
   */
  project?: string;
  /** GitHub App configuration for CI approve flow */
  githubApp?: {
    approveEndpoint: string;
  };
}

export interface SnapshotMeta {
  name: string;
  /** Relative path from snapshotDir */
  path: string;
  timestamp: string;
  viewport?: { width: number; height: number };
}

export interface Manifest {
  snapshots: SnapshotMeta[];
}

export type SnapshotStatus = 'new' | 'changed' | 'passed';

export interface CompareResult {
  name: string;
  status: SnapshotStatus;
  /** Fraction of pixels that differ (0–1) */
  diffRatio: number;
  currentPath: string;
  baselinePath: string | null;
  diffPath: string | null;
}

export interface CompareAllResult {
  results: CompareResult[];
  passed: number;
  changed: number;
  newSnapshots: number;
  failed: boolean;
}

export interface CIContext {
  checkRunId: string;
  repoOwner: string;
  repoName: string;
  sha: string;
  approveEndpoint: string;
  /** HMAC token signed at CI time, expires after TTL */
  approveToken: string;
}
