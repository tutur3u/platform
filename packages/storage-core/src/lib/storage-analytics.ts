import { posix } from 'node:path';
import { EMPTY_FOLDER_PLACEHOLDER_NAME } from '@tuturuuu/types/primitives/StorageObject';
import { sanitizePath } from '@tuturuuu/utils/storage-path';
import { isExcludedDrivePath } from './drive-path-policy';
import { readStorageUsageBytes } from './storage-quota';
import { HELD_UPLOAD_FOLDER } from './workspace-storage-roots';

const STORAGE_ANALYTICS_PAGE_SIZE = 1000;

type StorageListEntry = {
  id?: string | null;
  name?: string;
  created_at?: string | null;
  metadata?: {
    size?: number | null;
  } | null;
};

export interface WorkspaceStorageMetrics {
  fileCount: number;
  largestFile: {
    name: string;
    size: number;
    createdAt?: string | null;
  } | null;
  smallestFile: {
    name: string;
    size: number;
    createdAt?: string | null;
  } | null;
  totalSize: number;
}

function normalizeRelativePath(path?: string) {
  const normalizedPath = sanitizePath(path ?? '');
  if (normalizedPath === null) throw new Error('Invalid storage path');
  return normalizedPath;
}

function buildWorkspaceStoragePath(wsId: string, path?: string) {
  const normalizedPath = normalizeRelativePath(path);
  return normalizedPath ? posix.join(wsId, normalizedPath) : wsId;
}

function matchesSearch(entryName: string, search?: string) {
  const normalizedSearch = search?.trim().toLowerCase();
  if (!normalizedSearch) {
    return true;
  }

  return entryName.toLowerCase().includes(normalizedSearch);
}

async function walkWorkspaceStorage(
  supabase: any,
  workspacePath: string,
  onFile: (
    file: Required<Pick<StorageListEntry, 'name'>> & StorageListEntry,
    fullPath: string
  ) => void,
  firstPath?: string
) {
  // Taken from the end, so `firstPath` is read before anything else.
  const pendingPaths = firstPath ? [workspacePath, firstPath] : [workspacePath];

  while (pendingPaths.length > 0) {
    const currentPath = pendingPaths.pop();
    if (!currentPath) {
      continue;
    }

    let offset = 0;

    while (true) {
      const { data, error } = await supabase.storage
        .from('workspaces')
        .list(currentPath, {
          limit: STORAGE_ANALYTICS_PAGE_SIZE,
          offset,
          sortBy: {
            column: 'name',
            order: 'asc',
          },
        });

      if (error) {
        throw new Error(error.message || 'Failed to list storage objects');
      }

      const entries = data ?? [];

      for (const entry of entries) {
        if (!entry.name || entry.name === EMPTY_FOLDER_PLACEHOLDER_NAME) {
          continue;
        }

        const entryPath = posix.join(currentPath, entry.name);

        if (entry.id) {
          onFile({ ...entry, name: entry.name }, entryPath);
          continue;
        }

        if (entryPath !== firstPath) pendingPaths.push(entryPath);
      }

      if (entries.length < STORAGE_ANALYTICS_PAGE_SIZE) {
        break;
      }

      offset += entries.length;
    }
  }
}

export async function getWorkspaceStorageMetrics(
  supabase: any,
  wsId: string,
  includeReservedForQuota = false
): Promise<WorkspaceStorageMetrics> {
  let fileCount = 0;
  let largestFile: WorkspaceStorageMetrics['largestFile'] = null;
  let smallestFile: WorkspaceStorageMetrics['smallestFile'] = null;
  let totalSize = 0;
  // The walk is not one moment in time. A held upload moves into Drive and keeps
  // its id, so the holding folder is read first and an id seen there counts once:
  // that move can neither hide a file nor count it twice. A folder renamed during
  // the walk still can hide its files.
  const holdingPath = includeReservedForQuota
    ? buildWorkspaceStoragePath(wsId, HELD_UPLOAD_FOLDER)
    : undefined;
  const heldIds = new Set<string>();

  await walkWorkspaceStorage(
    supabase,
    buildWorkspaceStoragePath(wsId),
    (file, fullPath) => {
      if (file.id && heldIds.has(file.id)) return;
      if (file.id && holdingPath && fullPath.startsWith(`${holdingPath}/`))
        heldIds.add(file.id);

      const relativePath = fullPath.startsWith(`${wsId}/`)
        ? fullPath.slice(wsId.length + 1)
        : fullPath;

      if (!includeReservedForQuota && isExcludedDrivePath(wsId, relativePath)) {
        return;
      }

      const size = readStorageUsageBytes(file.metadata?.size);
      const record = {
        name: file.name,
        size,
        createdAt: file.created_at,
      };

      fileCount += 1;
      totalSize += size;

      if (!largestFile || size > largestFile.size) {
        largestFile = record;
      }

      if (!smallestFile || size < smallestFile.size) {
        smallestFile = record;
      }
    },
    holdingPath
  );

  return {
    fileCount,
    largestFile,
    smallestFile,
    totalSize,
  };
}

export async function countWorkspaceStorageObjects(
  supabase: any,
  wsId: string,
  options?: {
    path?: string;
    search?: string;
  }
) {
  let fileCount = 0;
  const workspacePath = buildWorkspaceStoragePath(wsId, options?.path);

  await walkWorkspaceStorage(supabase, workspacePath, (file, fullPath) => {
    const relativePath = fullPath.startsWith(`${wsId}/`)
      ? fullPath.slice(wsId.length + 1)
      : fullPath;

    if (isExcludedDrivePath(wsId, relativePath)) {
      return;
    }

    if (matchesSearch(file.name, options?.search)) {
      fileCount += 1;
    }
  });

  return fileCount;
}
