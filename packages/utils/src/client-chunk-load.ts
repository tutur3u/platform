const CHUNK_LOAD_FAILURE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError|Loading (?:CSS )?chunk [\w-]+ failed/iu;

export function isClientChunkLoadError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'ChunkLoadError' || CHUNK_LOAD_FAILURE.test(error.message))
  );
}

/** Give interrupted imports one more attempt before the caller offers a reload. */
export async function retryClientChunkLoad<T>(
  load: () => Promise<T>
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (!isClientChunkLoadError(error)) throw error;
    return load();
  }
}
