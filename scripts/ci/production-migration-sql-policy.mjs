// What the production migration guard admits, by parse-tree node kind
// (libpg_query JSON names). Any kind not listed here is unknown and refuses.
// Classification mechanics: production-migration-sql-classify.mjs.

// Statement kinds that add or change schema, privileges or rows without
// dropping stored data. Those with their own rule below are not listed.
export const ADMITTED = new Set([
  'AlterDefaultPrivilegesStmt',
  'AlterEnumStmt',
  'AlterFunctionStmt',
  'AlterOwnerStmt',
  'AlterPolicyStmt',
  'AlterPublicationStmt',
  'AlterRoleSetStmt',
  'AlterRoleStmt',
  'AlterSeqStmt',
  'AlterTSConfigurationStmt',
  'CallStmt',
  'CommentStmt',
  'CompositeTypeStmt',
  'DeallocateStmt',
  'CreateDomainStmt',
  'CreateEnumStmt',
  'CreatePolicyStmt',
  'CreatePublicationStmt',
  'CreateRoleStmt',
  'CreateSchemaStmt',
  'CreateSeqStmt',
  'CreateStatsStmt',
  'CreateStmt',
  'CreateTableAsStmt',
  'CreateTrigStmt',
  'ExecuteStmt',
  'GrantRoleStmt',
  'GrantStmt',
  'IndexStmt',
  'LockStmt',
  'NotifyStmt',
  'PrepareStmt',
  'ReindexStmt',
  'ReturnStmt',
  'SelectStmt',
  'TransactionStmt',
  'VariableShowStmt',
  'ViewStmt',
]);

// Extensions that install no function running SQL or jobs given as text.
export const ADMITTED_EXTENSIONS = new Set([
  'btree_gin',
  'btree_gist',
  'citext',
  'fuzzystrmatch',
  'hstore',
  'ltree',
  'pg_net',
  'pg_stat_statements',
  'pg_trgm',
  'pgcrypto',
  'pgjwt',
  'pgsodium',
  'unaccent',
  'uuid-ossp',
  'vector',
  'wrappers',
]);

// ALTER TABLE actions that keep stored data. AT_DropColumn and
// AT_AlterColumnType are destructive; any other action is unknown.
export const ADMITTED_ALTER_TABLE = new Set([
  'AT_AddColumn',
  'AT_AddConstraint',
  'AT_AddIdentity',
  'AT_AlterConstraint',
  'AT_AttachPartition',
  'AT_ChangeOwner',
  'AT_ColumnDefault',
  'AT_DisableRowSecurity',
  'AT_DisableTrig',
  'AT_DisableTrigUser',
  'AT_DropConstraint',
  'AT_DropExpression',
  'AT_DropIdentity',
  'AT_DropNotNull',
  'AT_EnableAlwaysTrig',
  'AT_EnableReplicaTrig',
  'AT_EnableRowSecurity',
  'AT_EnableTrig',
  'AT_EnableTrigUser',
  'AT_ForceRowSecurity',
  'AT_NoForceRowSecurity',
  'AT_ReplicaIdentity',
  'AT_ResetRelOptions',
  'AT_SetIdentity',
  'AT_SetNotNull',
  'AT_SetOptions',
  'AT_SetRelOptions',
  'AT_SetStatistics',
  'AT_SetStorage',
  'AT_ValidateConstraint',
]);

// Admitted ALTER TABLE actions that change no policy, trigger, default,
// column or owner a query of the table runs: any other one changes which
// rows a query that reads the table sees, or what it computes.
export const INERT_ALTER_TABLE = new Set([
  'AT_AddConstraint',
  'AT_AlterConstraint',
  'AT_DropConstraint',
  'AT_DropNotNull',
  'AT_ReplicaIdentity',
  'AT_ResetRelOptions',
  'AT_SetNotNull',
  'AT_SetOptions',
  'AT_SetRelOptions',
  'AT_SetStatistics',
  'AT_SetStorage',
  'AT_ValidateConstraint',
]);

// What other admitted ALTER TABLE actions change for a query of the table
// (see readFindings in production-migration-sql-reads.mjs): its policies
// or the roles they hold for, the rows a read returns, and (any other
// action) what a write returns or runs.
export const POLICY_ALTER_TABLE = new Set([
  'AT_ChangeOwner',
  'AT_DisableRowSecurity',
  'AT_EnableRowSecurity',
  'AT_ForceRowSecurity',
  'AT_NoForceRowSecurity',
]);
export const ROW_ALTER_TABLE = new Set(['AT_AddColumn', 'AT_AttachPartition']);

// DROP kinds that remove no stored data, dropped with RESTRICT: CASCADE also
// drops what depends on them, such as views and the columns typed with a
// routine's, type's or view's row type.
export const DROP_RESTRICT_ONLY = new Set([
  'OBJECT_AGGREGATE',
  'OBJECT_DOMAIN',
  'OBJECT_FUNCTION',
  'OBJECT_PROCEDURE',
  'OBJECT_ROUTINE',
  'OBJECT_TSCONFIGURATION',
  'OBJECT_TYPE',
  'OBJECT_VIEW',
]);
export const DROP_ANY = new Set([
  'OBJECT_INDEX',
  'OBJECT_POLICY',
  'OBJECT_RULE',
  'OBJECT_TRIGGER',
]);
// A materialized view holds rows, and a publication decides which changes
// reach subscribers and realtime clients.
export const DROP_DESTRUCTIVE = {
  OBJECT_EXTENSION: 'drop-extension',
  OBJECT_FOREIGN_TABLE: 'drop-table',
  OBJECT_MATVIEW: 'drop-materialized-view',
  OBJECT_PUBLICATION: 'drop-publication',
  OBJECT_SCHEMA: 'drop-schema',
  OBJECT_TABLE: 'drop-table',
};

// Settings that change no constant, operator, type or row a later DELETE
// reads, besides enable_* planner switches. Setting any other one, such as
// a date or float style, time zone or extension threshold, changes how a
// later DELETE condition reads.
export const SAFE_SETTINGS = new Set([
  'application_name',
  'check_function_bodies',
  'client_min_messages',
  'default_table_access_method',
  'default_tablespace',
  'default_toast_compression',
  'default_transaction_isolation',
  'default_transaction_read_only',
  'idle_in_transaction_session_timeout',
  'idle_session_timeout',
  'jit',
  'lock_timeout',
  'maintenance_work_mem',
  'max_parallel_maintenance_workers',
  'max_parallel_workers_per_gather',
  'plan_cache_mode',
  'row_security',
  'session characteristics',
  'statement_timeout',
  'synchronous_commit',
  'temp_buffers',
  'transaction',
  'transaction_isolation',
  'work_mem',
]);

// Settings that change how the server reads later SQL text.
export const LEXER_SETTINGS = new Set([
  'client_encoding',
  'standard_conforming_strings',
]);

// DefineStmt kinds that bind no functions. CREATE AGGREGATE, OPERATOR, TYPE
// and text search parsers or templates can call any function without naming
// it in a call.
export const ADMITTED_DEFINE = new Set([
  'OBJECT_COLLATION',
  'OBJECT_TSCONFIGURATION',
  'OBJECT_TSDICTIONARY',
]);

// Schemas whose objects run SQL or jobs; a search_path naming one lets an
// unqualified name reach them.
export const RUNNER_SCHEMAS = new Set([
  'cron',
  'graphql',
  'graphql_public',
  'pgtle',
]);

// Functions that run SQL passed to them as text, by name here and by schema
// in SQL_RUNNER_SCHEMAS. pgTAP's assertions run their arguments,
// and cmp_ok and _def_is splice theirs into the SQL they run. ts_rewrite
// runs its second argument when given two.
export const SQL_RUNNERS = new Set([
  '_def_is',
  '_do_ne',
  '_docomp',
  '_relcomp',
  '_runner',
  '_temptable',
  'bag_eq',
  'bag_has',
  'bag_hasnt',
  'bag_ne',
  'cmp_ok',
  'connectby',
  'crosstab',
  'crosstab2',
  'crosstab3',
  'crosstab4',
  'dblink',
  'dblink_exec',
  'dblink_open',
  'dblink_send_query',
  'do_tap',
  'is_empty',
  'isnt_empty',
  'lives_ok',
  'performs_ok',
  'performs_within',
  'pg_background_launch',
  'pg_background_launch_v2',
  'pg_background_submit',
  'pg_background_submit_v2',
  'query_to_xml',
  'query_to_xml_and_xmlschema',
  'query_to_xmlschema',
  'results_eq',
  'results_ne',
  'row_eq',
  'runtests',
  'set_eq',
  'set_has',
  'set_hasnt',
  'set_ne',
  'throws_ilike',
  'throws_imatching',
  'throws_like',
  'throws_matching',
  'throws_ok',
  'ts_rewrite',
  'ts_stat',
  'xpath_table',
]);
// Schemas of extensions whose functions run GraphQL or SQL text, or install
// code: every call into them refuses.
export const SQL_RUNNER_SCHEMAS = new Set([
  'graphql',
  'graphql_public',
  'pgtle',
]);

// Functions that delete or overwrite stored large-object data, drop a
// replication slot, which cannot be undone, or set a sequence back to values
// rows already hold, and what each does.
export const DATA_REMOVERS = new Map([
  ['lo_put', 'changes stored data'],
  ['lo_truncate', 'changes stored data'],
  ['lo_truncate64', 'changes stored data'],
  ['lo_unlink', 'changes stored data'],
  ['lowrite', 'changes stored data'],
  ['pg_drop_replication_slot', 'drops a replication slot'],
  ['setval', 'sets a sequence value'],
]);
// pg_cron functions and the position of their command argument.
export const CRON_COMMAND = {
  alter_job: () => 2,
  schedule: (args) => (args.length === 2 ? 1 : 2),
  schedule_in_database: () => 2,
};

// PL/pgSQL statements that run a query given as text, and its field.
export const DYNAMIC_SQL = {
  PLpgSQL_stmt_dynexecute: 'query',
  PLpgSQL_stmt_dynfors: 'query',
  PLpgSQL_stmt_open: 'dynquery',
  PLpgSQL_stmt_return_query: 'dynquery',
};

// Node kinds a plain DELETE condition holds (see plainDelete in production-migration-sql-rules.mjs).
export const PLAIN_NODES = new Set([
  'A_ArrayExpr',
  'A_Const',
  'A_Expr',
  'A_Star',
  'BitString',
  'BoolExpr',
  'Boolean',
  'BooleanTest',
  'CaseExpr',
  'CaseWhen',
  'CoalesceExpr',
  'ColumnRef',
  'Float',
  'Integer',
  'List',
  'MinMaxExpr',
  'NullTest',
  'RowExpr',
  'SQLValueFunction',
  'String',
  'TypeCast',
]);

// Built-in types whose input reads no relation, routine or catalog name.
export const PLAIN_TYPES = new Set([
  'bool',
  'bpchar',
  'date',
  'float4',
  'float8',
  'int2',
  'int4',
  'int8',
  'interval',
  'json',
  'jsonb',
  'numeric',
  'text',
  'time',
  'timestamp',
  'timestamptz',
  'timetz',
  'uuid',
  'varchar',
]);

// The current date and time, which no migration statement sets.
export const PLAIN_CLOCKS = new Set([
  'SVFOP_CURRENT_DATE',
  'SVFOP_CURRENT_TIME',
  'SVFOP_CURRENT_TIME_N',
  'SVFOP_CURRENT_TIMESTAMP',
  'SVFOP_CURRENT_TIMESTAMP_N',
  'SVFOP_LOCALTIME',
  'SVFOP_LOCALTIME_N',
  'SVFOP_LOCALTIMESTAMP',
  'SVFOP_LOCALTIMESTAMP_N',
]);

// Variables PL/pgSQL declares in trigger and event trigger routines, besides
// FOUND, NEW and OLD, which its parser lists.
export const TRIGGER_VARIABLES = [
  'tg_argv',
  'tg_event',
  'tg_level',
  'tg_name',
  'tg_nargs',
  'tg_op',
  'tg_relid',
  'tg_relname',
  'tg_table_name',
  'tg_table_schema',
  'tg_tag',
  'tg_when',
];

// Statement kinds another pending migration may run beside a DELETE without
// counting as changing how the DELETE's constants and operators read (see
// reshapingStatement in production-migration-sql-joint.mjs). SetOperationStmt
// and RawStmt are parts of statements.
export const REGULAR_STATEMENTS = new Set([
  'AlterDatabaseSetStmt',
  'AlterDefaultPrivilegesStmt',
  'AlterEnumStmt',
  'AlterFunctionStmt',
  'AlterObjectSchemaStmt',
  'AlterOwnerStmt',
  'AlterPolicyStmt',
  'AlterPublicationStmt',
  'AlterRoleSetStmt',
  'AlterRoleStmt',
  'AlterSeqStmt',
  'AlterTableStmt',
  'CallStmt',
  'CheckPointStmt',
  'ClosePortalStmt',
  'ClusterStmt',
  'CommentStmt',
  'CompositeTypeStmt',
  'ConstraintsSetStmt',
  'CopyStmt',
  'CreateDomainStmt',
  'CreateEnumStmt',
  'CreateFunctionStmt',
  'CreatePolicyStmt',
  'CreatePublicationStmt',
  'CreateRangeStmt',
  'CreateRoleStmt',
  'CreateSchemaStmt',
  'CreateSeqStmt',
  'CreateStmt',
  'CreateTableAsStmt',
  'CreateTrigStmt',
  'DeallocateStmt',
  'DeclareCursorStmt',
  'DeleteStmt',
  'DoStmt',
  'DropRoleStmt',
  'DropStmt',
  'ExecuteStmt',
  'ExplainStmt',
  'FetchStmt',
  'GrantRoleStmt',
  'GrantStmt',
  'IndexStmt',
  'InsertStmt',
  'ListenStmt',
  'LockStmt',
  'MergeStmt',
  'NotifyStmt',
  'PLAssignStmt',
  'PrepareStmt',
  'RawStmt',
  'RefreshMatViewStmt',
  'ReindexStmt',
  'RenameStmt',
  'ReturnStmt',
  'SelectStmt',
  'SetOperationStmt',
  'TransactionStmt',
  'TruncateStmt',
  'UnlistenStmt',
  'UpdateStmt',
  'VacuumStmt',
  'VariableSetStmt',
  'VariableShowStmt',
  'ViewStmt',
]);

// Object kinds such a migration may rename, drop or move to another schema
// (see REGULAR_STATEMENTS), outside pg_catalog and pg_temp.
export const REGULAR_OBJECTS = new Set([
  'OBJECT_COLUMN',
  'OBJECT_DOMAIN',
  'OBJECT_FUNCTION',
  'OBJECT_INDEX',
  'OBJECT_MATVIEW',
  'OBJECT_POLICY',
  'OBJECT_PROCEDURE',
  'OBJECT_ROUTINE',
  'OBJECT_SEQUENCE',
  'OBJECT_TABCONSTRAINT',
  'OBJECT_TABLE',
  'OBJECT_TRIGGER',
  'OBJECT_TYPE',
  'OBJECT_VIEW',
]);

// Relation kinds such a migration may ALTER (a composite type is not one).
export const REGULAR_RELATIONS = new Set([
  'OBJECT_INDEX',
  'OBJECT_MATVIEW',
  'OBJECT_SEQUENCE',
  'OBJECT_TABLE',
  'OBJECT_VIEW',
]);

// Statements whose SET clause is a routine's own.
export const ROUTINE_STATEMENTS = new Set([
  'AlterFunctionStmt',
  'CreateFunctionStmt',
]);

// Schemas whose routines PostgreSQL or Supabase installs, which no migration
// need define.
export const PROVIDED_SCHEMAS = new Set([
  'pg_catalog',
  'information_schema',
  'audit',
  'auth',
  'cron',
  'extensions',
  'net',
  'realtime',
  'storage',
  'vault',
]);

// Built-in and extension routines that migrations call without a schema. The
// guard prints a notice for a call of any other name no migration defines.
export const BUILT_IN_ROUTINES = new Set(
  `
  abs acldefault aclexplode age array_agg array_append array_cat
  array_length array_lower array_ndims array_position array_remove
  array_replace array_to_string array_upper ascii avg bit_and bit_or
  bool_and bool_or btrim cardinality ceil char_length chr clock_timestamp
  col_description concat_ws convert_to count crypt current_database
  current_setting currval date date_part date_trunc decode dense_rank digest
  encode enum_range family first_value floor format format_type
  gen_random_bytes gen_random_uuid gen_salt generate_series
  has_any_column_privilege has_column_privilege has_function_privilege
  has_schema_privilege has_table_privilege hashtext hashtextextended hmac
  inet_client_addr initcap isfinite json_agg json_build_array
  json_build_object jsonb_agg jsonb_array_elements jsonb_array_elements_text
  jsonb_array_length jsonb_build_array jsonb_build_object jsonb_each
  jsonb_each_text jsonb_insert jsonb_object_agg jsonb_object_keys
  jsonb_path_query_array jsonb_populate_record jsonb_pretty jsonb_set
  jsonb_strip_nulls jsonb_to_recordset jsonb_typeof justify_interval lag
  last_value lead left length lower lpad ltrim make_date make_interval
  make_timestamptz masklen max md5 min mod mode nextval now ntile
  num_nonnulls num_nulls obj_description octet_length percentile_cont
  percentile_disc pg_advisory_lock pg_advisory_unlock pg_advisory_xact_lock
  pg_advisory_xact_lock_shared pg_column_size pg_current_xact_id
  pg_function_is_visible pg_get_constraintdef pg_get_expr
  pg_get_function_identity_arguments pg_get_functiondef pg_get_indexdef
  pg_get_triggerdef pg_get_userbyid pg_get_viewdef pg_has_role
  pg_input_is_valid pg_notify pg_relation_size pg_sleep pg_table_is_visible
  pg_table_size pg_total_relation_size pg_trigger_depth
  pg_try_advisory_xact_lock pg_typeof phraseto_tsquery plainto_tsquery power
  quote_ident quote_literal quote_nullable random rank regexp_matches
  regexp_replace regexp_split_to_array regexp_split_to_table repeat replace
  reverse right round row_number row_to_json rpad rtrim set_config setval
  setweight sha256 sign similarity split_part sqrt starts_with
  statement_timestamp stddev string_agg string_to_array strpos substr
  substring sum timezone to_char to_date to_jsonb to_number to_regclass
  to_regnamespace to_regprocedure to_regrole to_timestamp to_tsquery
  to_tsvector trunc ts_rank tstzrange txid_current unaccent unnest upper
  uuid_generate_v4 variance version websearch_to_tsquery width_bucket
  word_similarity
`
    .trim()
    .split(/\s+/u)
);
