export class ResearchStorageUnavailable extends Error {
  constructor() {
    super('Research storage is unavailable');
  }
}

export function isMissingSchema(error: unknown): boolean {
  return (
    error instanceof Error && /\bno such (table|column)\b/.test(error.message)
  );
}

export async function withSchema<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (isMissingSchema(error)) throw new ResearchStorageUnavailable();
    throw error;
  }
}
