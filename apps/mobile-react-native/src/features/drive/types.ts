import { type Locale } from '../../l10n';

export type DriveViewMode = 'list' | 'grid';
export type DriveSortOption = 'nameAsc' | 'nameDesc' | 'updated' | 'size';

export interface DriveEntry {
  name: string;
  isFolder: boolean;
  size?: number | null;
  updatedAtLabel?: string | null;
  contentType?: string | null;
  pendingSync?: boolean;
}

export interface DriveAnalytics {
  totalSize: number;
  storageLimit: number;
  usagePercentage: number;
  fileCount: number;
}

export type DriveMoveStatus =
  | 'moved'
  | 'conflict'
  | 'missing'
  | 'uncertain'
  | 'skipped';

export interface DriveMoveItemResult {
  name: string;
  status: DriveMoveStatus;
  movedFiles?: number;
  totalFiles?: number;
  reason?: string | null;
}

export interface DriveExportLink {
  relativePath: string;
  url: string;
}

export const MAX_DRIVE_MOVE_ENTRIES = 20;

const BYTE_SUFFIXES = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

export function formatDriveBytes(bytes: number, locale: Locale = 'en'): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < BYTE_SUFFIXES.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const suffix = BYTE_SUFFIXES[idx] ?? 'TB';
  const digits = idx === 0 ? 0 : 1;
  try {
    const formatted = new Intl.NumberFormat(locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
    return `${formatted} ${suffix}`;
  } catch {
    return `${value.toFixed(digits)} ${suffix}`;
  }
}

export function formatDriveCount(count: number, locale: Locale = 'en'): string {
  try {
    return new Intl.NumberFormat(locale).format(count);
  } catch {
    return String(count);
  }
}

export function driveChildPath(parentPath: string, name: string): string {
  const cleanParent = parentPath.replace(/^\/+|\/+$/g, '');
  const cleanName = name.replace(/^\/+|\/+$/g, '');
  if (!cleanParent) return cleanName;
  if (!cleanName) return cleanParent;
  return `${cleanParent}/${cleanName}`;
}

export function driveParentPath(currentPath: string): string {
  const clean = currentPath.replace(/^\/+|\/+$/g, '');
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}

export function driveFolderBasename(currentPath: string): string {
  const clean = currentPath.replace(/^\/+|\/+$/g, '');
  if (!clean) return '';
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? clean : clean.slice(idx + 1);
}

export function buildDriveCopyPath(
  workspaceId: string,
  currentPath: string,
  entryName: string
): string {
  const fullPath = driveChildPath(currentPath, entryName);
  return `${workspaceId}/${fullPath}`;
}

/**
 * Excludes any folder being moved and all of its descendants so a folder
 * cannot be moved into itself.
 */
export function isExcludedMoveDestination(
  candidatePath: string,
  foldersBeingMoved: readonly string[]
): boolean {
  const normalizedCandidate = candidatePath.replace(/^\/+|\/+$/g, '');
  return foldersBeingMoved.some((moved) => {
    const clean = moved.replace(/^\/+|\/+$/g, '');
    return (
      clean.length > 0 &&
      (normalizedCandidate === clean ||
        normalizedCandidate.startsWith(`${clean}/`))
    );
  });
}

export type DriveMoveErrorMessageKey =
  | 'driveMoveProvider'
  | 'driveMoveConflict'
  | 'driveMoveSizeUnknown'
  | 'drivePermissionDenied'
  | 'driveMoveMissing'
  | 'driveMoveTooLarge'
  | 'driveMoveUncertain'
  | 'commonSomethingWentWrong';

export function mapDriveMoveErrorKey(
  code: string | null | undefined,
  statusCode: number
): DriveMoveErrorMessageKey {
  if (code === 'DRIVE_MOVE_PROVIDER') return 'driveMoveProvider';
  if (code === 'DRIVE_MOVE_CONFLICT') return 'driveMoveConflict';
  if (code === 'DRIVE_MOVE_SIZE') return 'driveMoveSizeUnknown';
  if (statusCode === 403) return 'drivePermissionDenied';
  if (statusCode === 404) return 'driveMoveMissing';
  if (statusCode === 413) return 'driveMoveTooLarge';
  if (statusCode === 0 || statusCode >= 500) return 'driveMoveUncertain';
  return 'commonSomethingWentWrong';
}
