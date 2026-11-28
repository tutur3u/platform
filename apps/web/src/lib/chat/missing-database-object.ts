/**
 * True when the database lacks the called function or a table it reads
 * (PostgREST PGRST202, Postgres 42883 or 42P01), as before the migration that
 * adds it is applied.
 */
export function isMissingChatDatabaseObject(error: unknown) {
  const code = (error as { code?: string } | null)?.code;
  return code === 'PGRST202' || code === '42883' || code === '42P01';
}
