import { sanitizePath } from '@tuturuuu/utils/storage-path';
import {
  filterReservedMobileDeploymentDriveEntries,
  isReservedMobileDeploymentDrivePath,
} from './mobile-deployment/storage-policy';
import {
  isServiceOnlyWorkspaceStorageRoot,
  normalizeWorkspaceStorageRoot,
  type WorkspaceStorageServiceListingRoot,
} from './workspace-storage-roots';

export function readDriveStorageNamespace(path: string) {
  const sanitized = sanitizePath(path);
  if (sanitized === null) return null;
  // Match encoded aliases conservatively; transport encoding must not select
  // a different authorization policy from the literal storage namespace.
  let namespace = sanitized.split('/').slice(0, 2).join('/');
  for (let pass = 0; pass < 5; pass += 1) {
    const decoded = namespace.replace(
      /%([\da-f]{2})/gi,
      (_match, byte: string) => String.fromCharCode(Number.parseInt(byte, 16))
    );
    if (decoded === namespace) break;
    namespace = decoded;
  }
  const [root = '', child] = namespace.split('/');
  return { root, child };
}

/** Private resources require their owning application API, never Drive permissions. */
function isPrivateAppStoragePath(path: string): boolean {
  const namespace = readDriveStorageNamespace(path);
  if (!namespace) return true;
  const { root, child } = namespace;
  const normalizedRoot = normalizeWorkspaceStorageRoot(root);
  return (
    normalizedRoot === 'chat' ||
    normalizedRoot === 'chats' ||
    isServiceOnlyWorkspaceStorageRoot(root, child)
  );
}

export function isExcludedDrivePath(wsId: string, path: string): boolean {
  return (
    isPrivateAppStoragePath(path) ||
    isReservedMobileDeploymentDrivePath(wsId, path)
  );
}

export function filterDriveEntries<T extends { name?: string | null }>(
  wsId: string,
  path: string,
  entries: T[]
): T[] {
  return filterReservedMobileDeploymentDriveEntries(wsId, path, entries).filter(
    (entry) =>
      !entry.name ||
      !isPrivateAppStoragePath(path ? `${path}/${entry.name}` : entry.name)
  );
}

/**
 * Whether `path` lies inside `serviceRoot`, a service-only root that its
 * owning application API lists after authorizing the actor itself. The root
 * segment must match literally, so encoded or case aliases never qualify.
 */
function isOwnedServiceRootPath(
  path: string,
  serviceRoot: WorkspaceStorageServiceListingRoot
) {
  return (
    isServiceOnlyWorkspaceStorageRoot(serviceRoot) &&
    sanitizePath(path)?.split('/')[0] === serviceRoot
  );
}

/**
 * Listing boundary: Drive listings exclude private roots; an owning API that
 * passes `serviceRoot` may list only inside that root.
 */
export function isExcludedDriveListingPath(
  wsId: string,
  path: string,
  serviceRoot?: WorkspaceStorageServiceListingRoot
): boolean {
  return serviceRoot === undefined
    ? isExcludedDrivePath(wsId, path)
    : !isOwnedServiceRootPath(path, serviceRoot);
}

export function filterDriveListingEntries<T extends { name?: string | null }>(
  wsId: string,
  path: string,
  entries: T[],
  serviceRoot?: WorkspaceStorageServiceListingRoot
): T[] {
  return serviceRoot !== undefined && isOwnedServiceRootPath(path, serviceRoot)
    ? entries
    : filterDriveEntries(wsId, path, entries);
}
