// What a review admits that the production migration guard refuses. Every
// entry holds the sha256 of exact text, so it stops applying once that text
// changes.

// Pending migration files a reviewer who did not write them has read and
// admitted: { path, sha256, context, refusals, reason }. `sha256` is of the
// file's bytes, `context` of the path and bytes of every other migration,
// applied or pending, and `refusals` are the exact refusals the reviewer found
// safe, for `reason`. The guard prints all but `reason` when it refuses the
// file. What a migration does depends on the others: a foreign key one adds
// extends a DELETE, a new definition replaces a routine, and a later INSERT
// fires a rule or default this one stores. So any change to them voids the
// entry, also a new one, and the file needs another review, together with
// every other pending file. An entry is added in the same pull request as the
// migration, and may go once production has applied it. It does not admit the
// refusals of other files, such as one that calls a routine this one defines.
// A file the guard cannot read, or one edited, deleted or renamed, has no
// exception.
export const REVIEWED_EXCEPTIONS = Object.freeze([
  {
    path: 'apps/database/supabase/migrations/20261222100000_refuse_merge_with_unmoved_data.sql',
    sha256: '93b40a0ecac0746e66eac13d028ff15f5eca1dd7b87a802188ee5cff262c7460',
    context: '2ab720c6bd1da65dde50cc9b70c790409af3fb89c3571886f493ba3edabdfb97',
    refusals: [
      'apps/database/supabase/migrations/20261222100000_refuse_merge_with_unmoved_data.sql:123: unknown (EXECUTE of a computed string)',
    ],
    reason:
      'The only EXECUTE in this file, in private.refuse_contact_merge_with_unmoved_data, runs a single SELECT EXISTS built with format(). The schema, table and column names come from the foreign keys in the PostgreSQL catalog and are quoted with %I, and the contact id is passed with USING. It only reads and changes no rows. The migration defines the routine and does not call it.',
  },
]);

// Definitions of applied routines that pending migrations may run although
// the guard refuses what they hold: { routine, sha256 }, where `sha256` is of
// one CREATE statement without the space around it. A later definition of the
// routine needs an entry of its own, as does each earlier one.
//
// The audit routines run CREATE TRIGGER and DROP TRIGGER statements they build
// with format() from a regclass, which quotes the table's name; those change
// no rows.
export const TRUSTED_ROUTINES = Object.freeze(
  [
    {
      routine: 'audit.disable_tracking',
      sha256:
        '974d63520b842084d550cd72ed3033913aaabb82d476dd2e369a0dd3076a3ff2',
    },
    {
      routine: 'audit.enable_tracking',
      sha256:
        'f33efd89a344a72f25d04c55bf7b81fbacff9e5ce5d176f6f8e2dcb594ee8480',
    },
    {
      routine: 'audit.disable_tracking',
      sha256:
        '005ae358505b7bfc8466130b4f6da59ee5c3db94cd94e9580ba946c385f5661f',
    },
    {
      routine: 'audit.disable_tracking',
      sha256:
        '9c3819088c6e5ce55e163a889a6cb35604cc589ef2e3cc9bf038f3045abb82cd',
    },
    {
      routine: 'audit.enable_tracking',
      sha256:
        'cea3063d47fcc37b8887518e02f316aefd34f5bcad598d2d5207723551e3ae74',
    },
    {
      routine: 'audit.enable_tracking',
      sha256:
        '30ca3737b2ecef89890b7528a0d60ff57bc445c2c3f3becf2eb4de609b818703',
    },
  ].map(Object.freeze)
);
