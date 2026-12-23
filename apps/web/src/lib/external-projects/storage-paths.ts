import { posix } from 'node:path';
import { sanitizePath } from '@tuturuuu/utils/storage-path';

export function toScopedPath(prefix: string, relativePath = '') {
  return relativePath ? posix.join(prefix, relativePath) : prefix;
}

export function toRelativePath(prefix: string, scopedPath: string) {
  if (scopedPath === prefix) {
    return '';
  }

  const prefixWithSlash = `${prefix}/`;
  return scopedPath.startsWith(prefixWithSlash)
    ? scopedPath.slice(prefixWithSlash.length)
    : scopedPath;
}

export function sanitizeRelativePath(path: string) {
  return sanitizePath(path);
}

export function splitRelativeEntryPath(path: string) {
  const sanitizedPath = sanitizeRelativePath(path);

  if (!sanitizedPath) {
    return null;
  }

  const name = posix.basename(sanitizedPath);
  const parentPath = posix.dirname(sanitizedPath);

  if (!name || name === '.' || name === '..') {
    return null;
  }

  return {
    name,
    parentPath: parentPath === '.' ? '' : parentPath,
    path: sanitizedPath,
  };
}
