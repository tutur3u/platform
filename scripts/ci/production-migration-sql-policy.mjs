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
  'OBJECT_MATVIEW',
  'OBJECT_PROCEDURE',
  'OBJECT_ROUTINE',
  'OBJECT_TSCONFIGURATION',
  'OBJECT_TYPE',
  'OBJECT_VIEW',
]);
export const DROP_ANY = new Set([
  'OBJECT_INDEX',
  'OBJECT_POLICY',
  'OBJECT_PUBLICATION',
  'OBJECT_RULE',
  'OBJECT_TRIGGER',
]);
export const DROP_DESTRUCTIVE = {
  OBJECT_EXTENSION: 'drop-extension',
  OBJECT_FOREIGN_TABLE: 'drop-table',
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

// Functions that delete or overwrite stored large-object data.
export const DATA_REMOVERS = new Set([
  'lo_put',
  'lo_truncate',
  'lo_truncate64',
  'lo_unlink',
  'lowrite',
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
