/**
 * Reads one app's keys from a copy of the Android 12+ keystore database. Its
 * row numbers are random 64-bit integers, which JavaScript numbers cannot
 * hold, so every number leaves SQLite as text.
 */
export async function readKeystore(file, uid) {
  // Loaded here because the module is still experimental in Node 24.
  const { DatabaseSync } = await import('node:sqlite');
  const database = new DatabaseSync(file);
  try {
    const live = database
      .prepare(
        `SELECT CAST(id AS TEXT) AS id, CAST(alias AS BLOB) AS alias
         FROM keyentry
         WHERE domain = 0 AND namespace = CAST(? AS INTEGER) AND state = 1
         ORDER BY keyentry.id`
      )
      .all(String(uid));
    const blobs = database.prepare(
      `SELECT CAST(subcomponent_type AS TEXT) AS part, blob
       FROM blobentry WHERE keyentryid = CAST(? AS INTEGER)
       ORDER BY subcomponent_type, id`
    );
    return live.map(({ id, alias }) => ({
      id,
      alias: Buffer.from(alias).toString('utf8'),
      parts: blobs.all(id),
    }));
  } finally {
    database.close();
  }
}

/** The part of an entry that holds its public certificate. */
export const isCertificate = ({ part }) => part === '1';
