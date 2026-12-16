// Per-domain source-bound findings, kept out of the main registry so it stays
// under the source-size ceiling. Add a domain module here.
module.exports = [
  ...require('./sql-grant-guard-verified-findings-meet'),
  ...require('./sql-grant-guard-verified-findings-qa'),
  ...require('./sql-grant-guard-verified-findings-push'),
  ...require('./sql-grant-guard-verified-findings-people'),
  ...require('./sql-grant-guard-verified-findings-fleet'),
  ...require('./sql-grant-guard-verified-findings-vault'),
  ...require('./sql-grant-guard-verified-findings-storage'),
  ...require('./sql-grant-guard-verified-findings-feedback'),
  ...require('./sql-grant-guard-verified-findings-workspace-secrets'),
  ...require('./sql-grant-guard-verified-findings-provider-credentials'),
  ...require('./sql-grant-guard-verified-findings-ai-credits'),
  ...require('./sql-grant-guard-verified-findings-admin-access'),
];
