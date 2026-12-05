/** One path segment: no separators, and never `.` or `..`. */
export const localProjectPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * The `--project` value for a local run. The name becomes a directory under
 * the output directory, so traversal (`..`), absolute paths and separators
 * are refused before anything is read or written.
 */
export function projectFlag(value: string | undefined): string {
  const projectId = value ?? 'local';
  if (!localProjectPattern.test(projectId))
    throw new TypeError(
      `--project must be a plain name (letters, digits, '.', '_' or '-', starting with a letter or digit), not a path: ${projectId}`
    );
  return projectId;
}
