import type { StorageReport } from './storage-analyze';
import type { CwdLister, Hold } from './storage-holds';
import type { IdleLiveness, ProcessScan } from './storage-liveness';
import type { Measurer } from './storage-measure';
import type { PrivacyProof } from './storage-privacy';
import type { Exec } from './storage-prune';
import type { TreeIdentity } from './storage-safe-remove';
import type { StorageCategory } from './storage-targets';
import type { Git, PullRequestLookup } from './storage-worktrees';

export interface PruneStep {
  category: StorageCategory;
  path: string;
  bytes: number;
  /** Actual bytes reported by a measured apply step. */
  reclaimedBytes?: number;
  description: string;
  status: 'planned' | 'done' | 'skipped' | 'failed';
  reason?: string;
  /** Every path the step touches; holds and busy checks cover all of them. */
  fencePaths?: string[];
  /** Rule root for the private-tree proof (default: each path's parent). */
  root?: string;
  /** Runs the step after re-verifying its fences. */
  run?: () => StepResult;
}

/** A failure reason, null for success, or an outcome with measurement or detail. */
export type StepResult =
  | string
  | null
  | { note?: string; reclaimedBytes?: number; failure?: string };

export interface PruneOptions {
  report: StorageReport;
  apply: boolean;
  categories: StorageCategory[] | null;
  olderThanDays: number;
  maxRemoveBytes: number;
  paths: string[];
  names: string[];
  holds: () => Hold[];
  /** Strict cwd scan: throws unless every process could be inspected. */
  cwds: CwdLister;
  /** Open files under a path (lsof +D); see storage-liveness. */
  openFiles: IdleLiveness['openFiles'];
  /**
   * Process scan that may report hidden foreign processes (macOS, non-root);
   * each path then needs a private-tree proof from `privacy`.
   */
  scan?: () => ProcessScan;
  privacy?: (path: string, root: string) => PrivacyProof;
  git?: Git;
  prs: PullRequestLookup;
  exec?: Exec;
  /** Removes a tree whose identity was captured before the checks ran. */
  removeTree?: (identity: TreeIdentity) => void;
  measure?: Measurer;
  now?: number;
  env?: NodeJS.ProcessEnv;
  /** Whether a path is an existing unix socket (local Docker check). */
  isSocket?: (path: string) => boolean;
}
