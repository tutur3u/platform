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
  {
    path: 'apps/database/supabase/migrations/20261228090000_parent_portal_by_class.sql',
    sha256: 'd774c97df5915a00db245cd002f18c1ce558b6d847b7cdf774c2d51a69e1a156',
    context: 'b36995ad57948ef7318edcfb696f24cc39727513bff5d582dece9f7babff161f',
    refusals: [
      'apps/database/supabase/migrations/20261228090000_parent_portal_by_class.sql:658: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261228090000_parent_portal_by_class.sql:695: delete-cascade (DELETE where a cascading foreign key is added to a table)',
    ],
    reason:
      'Both DELETE statements are in private.parent_portal_publish_reviewed, which the migration defines but does not call. Each removes the saved copy of the one release being published, by primary key, and writes the new copy in the same transaction when details are included. No table references these copies. The applied version of the publish function contains the same statements.',
  },
  {
    path: 'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql',
    sha256: 'b0f016cd4e076540887511f96adc8b40c5b2ce9c2881f9b2e5b537ad7cf02e65',
    context: '13a575642557a2633ef517c28645690f30322a5edc7b063a803f4bd5e4d2faca',
    refusals: [
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:63: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:95: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:95: delete-all (DELETE through a view a pending migration makes)',
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:95: delete-all (DELETE filtered by a relation a pending migration makes)',
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:95: delete-all (DELETE beside other pending migrations reads more than its columns and constants)',
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:187: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:193: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:193: delete-all (DELETE through a view a pending migration makes)',
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:239: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:266: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:283: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:448: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261228100000_teach_mark_feedback.sql:95: stored-delete (DELETE in a routine or prepared statement these migrations run)',
    ],
    reason:
      'One DELETE runs during the migration: it removes a draft comment only after the same statement has inserted its text into the new feedback table, and leaves every other comment in place. The text is kept; the earlier editor and edit time are not. The other DELETE statements are in functions the migration does not call. They clear single rows by key, take one archived column back on restore, remove one column after archiving it with its marks, feedback and categories in the same transaction, or drop archives older than 30 days.',
  },
  {
    path: 'apps/database/supabase/migrations/20261228110000_parent_portal_message_drafts.sql',
    sha256: '15e422bb27b159d66129ceb9d5d051185aee7b4d4871a3587cb6b9b0e87b51fa',
    context: '5bc4ee0433a4ab24c1f57ee443a321a297552d2972ee73bba6e32e50d8f5d14c',
    refusals: [
      'apps/database/supabase/migrations/20261228110000_parent_portal_message_drafts.sql:322: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261228110000_parent_portal_message_drafts.sql:384: delete-cascade (DELETE where a cascading foreign key is added to a table)',
    ],
    reason:
      'Both DELETE statements are in functions the migration defines but does not call. One removes a single draft at the revision the user saw. The other removes the draft of a message after that message has been stored in the same transaction. The drafts table is new and no table references it.',
  },
  {
    path: 'apps/database/supabase/migrations/20261229090200_parent_portal_send_from_reports.sql',
    sha256: 'ddb6d4d13b46b10078dce79534a62c03867cd7875daced5478648633223e1432',
    context: 'fa9c0a43fd6c4ee962e62db6a20aa77bd13898c3e9e2de10d37e0b7ce8c1f918',
    refusals: [
      'apps/database/supabase/migrations/20261229090200_parent_portal_send_from_reports.sql:1151: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261229090200_parent_portal_send_from_reports.sql:1196: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261229090200_parent_portal_send_from_reports.sql:1306: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261229090200_parent_portal_send_from_reports.sql:1306: delete-all (DELETE after a statement of its file changes how its constants and operators read)',
      'apps/database/supabase/migrations/20261229090200_parent_portal_send_from_reports.sql:1385: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261229090200_parent_portal_send_from_reports.sql:1391: delete-cascade (DELETE where a cascading foreign key is added to a table)',
      'apps/database/supabase/migrations/20261229090200_parent_portal_send_from_reports.sql:1391: delete-all (DELETE through a view a pending migration makes)',
      'apps/database/supabase/migrations/20261229090200_parent_portal_send_from_reports.sql:1453: delete-cascade (DELETE where a cascading foreign key is added to a table)',
    ],
    reason:
      'No DELETE runs during the migration. They are in functions that remove single rows by key: the saved copy that is being replaced or withdrawn, a comment staff clear or stop sharing, and notices of one family that no longer contain any item, where the new notice is written in the same transaction. Apart from the comment functions that follow the renamed tables, the statements match the applied versions.',
  },
  {
    path: 'apps/database/supabase/migrations/20261229100040_task_notification_names.sql',
    sha256: '3645b9482f5d4681a97add2630faf9ad5974fe97ff8009628495dd63ce14e9b2',
    context: '80fee6a4d8fe057a14b7f927b30cdef9ec981cbfcdaa937b0e9c09046aca7509',
    refusals: [
      'apps/database/supabase/migrations/20261229100040_task_notification_names.sql:99: unknown (EXECUTE of a computed string)',
      'apps/database/supabase/migrations/20261229100040_task_notification_names.sql:125: unknown (EXECUTE of a computed string)',
    ],
    reason:
      'Each EXECUTE replaces one of five named functions with its own definition from the catalog after fixed substitutions. The migration stops unless every substitution matches exactly as often as expected. No statement changes rows during the migration.',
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
