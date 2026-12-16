// What the production migration guard admits, by parse-tree node kind
// (libpg_query JSON names). Any kind not listed here is unknown and refuses.
// Classification mechanics: production-migration-sql-classify.mjs.

// Statement kinds that add or change schema, privileges or rows without
// dropping stored data. Those with their own rule below are not listed.
export const ADMITTED = new Set([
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
  'AlterTSConfigurationStmt',
  'CallStmt',
  'CommentStmt',
  'CompositeTypeStmt',
  'DeallocateStmt',
  'CreateDomainStmt',
  'CreateEnumStmt',
  'CreateExtensionStmt',
  'CreatePolicyStmt',
  'CreatePublicationStmt',
  'CreateRoleStmt',
  'CreateSchemaStmt',
  'CreateSeqStmt',
  'CreateStmt',
  'CreateTableAsStmt',
  'CreateTrigStmt',
  'DefineStmt',
  'ExecuteStmt',
  'GrantRoleStmt',
  'GrantStmt',
  'IndexStmt',
  'LockStmt',
  'NotifyStmt',
  'PrepareStmt',
  'RefreshMatViewStmt',
  'RenameStmt',
  'ReturnStmt',
  'SelectStmt',
  'TransactionStmt',
  'VariableShowStmt',
  'ViewStmt',
]);

// ALTER TABLE actions that keep stored data. AT_DropColumn and
// AT_AlterColumnType are destructive; any other action is unknown.
export const ADMITTED_ALTER_TABLE = new Set([
  'AT_AddColumn',
  'AT_AddConstraint',
  'AT_AddIdentity',
  'AT_AttachPartition',
  'AT_ChangeOwner',
  'AT_ColumnDefault',
  'AT_DisableRowSecurity',
  'AT_DisableTrig',
  'AT_DropConstraint',
  'AT_DropExpression',
  'AT_DropIdentity',
  'AT_DropNotNull',
  'AT_EnableAlwaysTrig',
  'AT_EnableReplicaTrig',
  'AT_EnableRowSecurity',
  'AT_EnableTrig',
  'AT_ForceRowSecurity',
  'AT_NoForceRowSecurity',
  'AT_ReplicaIdentity',
  'AT_SetIdentity',
  'AT_SetNotNull',
  'AT_SetOptions',
  'AT_SetRelOptions',
  'AT_SetStatistics',
  'AT_ValidateConstraint',
]);

// DROP kinds that remove no stored data. Routines, types and domains may be
// dropped only with RESTRICT: CASCADE also drops the columns that depend on
// them (typed and generated columns).
export const DROP_RESTRICT_ONLY = new Set([
  'OBJECT_AGGREGATE',
  'OBJECT_DOMAIN',
  'OBJECT_FUNCTION',
  'OBJECT_PROCEDURE',
  'OBJECT_ROUTINE',
  'OBJECT_TSCONFIGURATION',
  'OBJECT_TYPE',
]);
export const DROP_ANY = new Set([
  'OBJECT_INDEX',
  'OBJECT_MATVIEW',
  'OBJECT_POLICY',
  'OBJECT_PUBLICATION',
  'OBJECT_RULE',
  'OBJECT_TRIGGER',
  'OBJECT_VIEW',
]);
export const DROP_DESTRUCTIVE = {
  OBJECT_EXTENSION: 'drop-extension',
  OBJECT_FOREIGN_TABLE: 'drop-table',
  OBJECT_SCHEMA: 'drop-schema',
  OBJECT_TABLE: 'drop-table',
};

// Settings that change how the server reads later SQL text.
export const LEXER_SETTINGS = new Set([
  'client_encoding',
  'standard_conforming_strings',
]);

// Functions that run SQL passed to them as text.
export const SQL_RUNNERS = new Set([
  'dblink',
  'dblink_exec',
  'dblink_open',
  'dblink_send_query',
  'query_to_xml',
  'query_to_xml_and_xmlschema',
  'query_to_xmlschema',
  'ts_stat',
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
