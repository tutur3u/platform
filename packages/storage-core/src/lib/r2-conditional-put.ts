/** Atomic create for an R2 PutObject. `*` refuses to overwrite an existing key. */
export function r2PutIfAbsent(upsert: boolean | undefined) {
  return upsert ? {} : { IfNoneMatch: '*' as const };
}

export function isR2Precondition(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as {
    name?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    candidate.name === 'PreconditionFailed' ||
    candidate.$metadata?.httpStatusCode === 412
  );
}
