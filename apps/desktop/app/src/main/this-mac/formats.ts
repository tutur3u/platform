/**
 * Every format this app can open. It stands alone, so that a build can say what
 * it knows without loading the database.
 *
 * What is released stays as it is:
 * - A number, and the name of a table, a kind or a column, never gets another
 *   meaning and is never used again.
 * - Any change to a table that exists, to what a content may hold or to the
 *   limits of the store takes a new number, above every number given so far.
 *   A file says only its highest number and the names of its tables, so an
 *   older app notices nothing else. The time zone of an event was loosened once
 *   without one: the names it was checked against came with Electron, so what
 *   was allowed already differed between apps with the same number.
 * - What counts as the same entry in an import never changes, because the IDs
 *   of copies come from it.
 */
export const FORMATS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
