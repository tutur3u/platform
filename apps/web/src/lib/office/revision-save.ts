interface OfficeRevisionWrite<T> {
  readonly content: T;
  readonly content_schema_version: number;
  readonly base_revision: number;
  readonly checkpoint: true;
}

interface OfficeRevisionTransport<T> {
  write(
    input: OfficeRevisionWrite<T>,
    signal?: AbortSignal
  ): Promise<{ readonly revision: number }>;
}

export function createOfficeRevisionSaver<T>({
  revision: initialRevision,
  schemaVersion,
  transport,
}: {
  readonly revision: number;
  readonly schemaVersion: number;
  readonly transport: OfficeRevisionTransport<T>;
}) {
  if (
    !isPositiveInteger(initialRevision) ||
    !isPositiveInteger(schemaVersion)
  ) {
    throw new RangeError('Invalid Office revision or schema version');
  }
  let revision = initialRevision;
  let saving = false;

  return async (content: T, signal?: AbortSignal): Promise<void> => {
    signal?.throwIfAborted();
    if (saving) throw new Error('An Office save is already in flight');

    saving = true;
    try {
      const next = await transport.write(
        {
          content,
          content_schema_version: schemaVersion,
          base_revision: revision,
          checkpoint: true,
        },
        signal
      );
      if (!isPositiveInteger(next.revision) || next.revision <= revision) {
        throw new Error('Office save returned an invalid revision');
      }
      revision = next.revision;
    } finally {
      saving = false;
    }
  };
}

function isPositiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}
