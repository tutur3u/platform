// What a review admits that the production migration guard refuses. Every
// entry holds the sha256 of exact text, so it stops applying once that text
// changes.

// Pending migration files a reviewer who did not write them has read and
// admitted: { path, sha256, reason }, where `sha256` is of the file's bytes
// (the guard prints it when it refuses the file) and `reason` says why what
// the guard refuses is safe. An entry is added in the same pull request as
// the migration, and may go once production has applied it. It admits what
// the guard refuses in the file read alone: what another pending file adds to
// that still refuses, as does a file that runs a routine this one defines. A
// file the guard cannot read, or one edited, deleted or renamed, has no
// exception.
export const REVIEWED_EXCEPTIONS = Object.freeze([]);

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
