import { realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';

/** The real path of `path`, or of its nearest existing ancestor joined with the rest. */
async function realLocation(path: string): Promise<string> {
  const rest: string[] = [];
  let current = path;
  for (;;) {
    try {
      return join(await realpath(current), ...rest.reverse());
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(current);
      if (parent === current) throw error;
      rest.push(basename(current));
      current = parent;
    }
  }
}

function isInside(path: string, directory: string): boolean {
  const rel = relative(directory, path);
  return rel === '' || (!isAbsolute(rel) && rel.split(sep)[0] !== '..');
}

export interface RunDirectories {
  /** The dataset or input path (`--data`, or the ingest path), resolved against the caller's directory. */
  data: string;
  /** The output directory (`--out`), already resolved; it may not exist yet. */
  out: string;
}

/**
 * A models config (`bench run --config`, `ingest --models`) decides which hosts
 * receive document text and which `RESEARCH_*` variables become request
 * headers, so it must come from the operator, never from dataset, ingested or
 * generated content. A path inside the dataset/input or output location is
 * refused, whether it lies there by name or through a symlink, and the file is
 * then read through its real path.
 */
export async function operatorConfigPath(
  configPath: string,
  directories: RunDirectories,
  flagName: '--config' | '--models' = '--config'
): Promise<string> {
  const real = await realpath(configPath);
  const roots = await Promise.all(
    [directories.data, directories.out].flatMap((directory) => [
      Promise.resolve(directory),
      realLocation(directory),
    ])
  );
  for (const candidate of [configPath, real])
    for (const root of roots)
      if (isInside(candidate, root))
        throw new TypeError(
          `${flagName} must be an operator file outside the dataset or input and the output (--out) directories`
        );
  return real;
}
