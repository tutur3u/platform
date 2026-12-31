const nativeDialogs = require('./check-native-dialogs/scope.js');
const retiredAiModels = require('./check-retired-ai-models.js');

/**
 * Static server runtime, auth and data-exposure guards. `bun check` runs them;
 * `check:changed` runs them when app or package source changes. The public
 * schema guard also runs for migration, allowlist and type changes.
 */
const {
  isWorkspaceManifest,
  sourceRoot: uiSourceRoot,
  uiSourceMatcher,
} = require('./check-ui-emoji/scope.js');

const AUTH_GUARDS = [
  {
    name: 'server-console',
    script: 'scripts/check-server-console.js',
    summary: 'Server logs use native console methods',
  },
  {
    name: 'fetch-receiver',
    script: 'scripts/check-fetch-receiver.js',
    summary: 'Worker route and SDK fetch dependencies keep their receiver',
  },
  {
    name: 'crypto-update-encoding',
    script: 'scripts/check-crypto-update-encoding.js',
    summary: 'Cipher input is a Buffer or names its encoding for workerd',
  },
  {
    name: 'internal-app-auth',
    script: 'scripts/check-internal-app-auth.js',
    summary: 'Registered app auth surfaces use app sessions',
  },
  {
    name: 'partial-update-schemas',
    script: 'scripts/check-partial-update-schemas.js',
    summary: 'Edits leave out the defaults of fields the request omits',
  },
  {
    name: 'satellite-cookie-auth',
    script: 'scripts/check-satellite-cookie-auth.js',
    summary: 'Satellites authorize with app-session-aware clients',
  },
  {
    name: 'browser-session-surface',
    script: 'scripts/check-browser-session-surface.js',
    summary: 'Browser session surfaces stay within the allowlist',
  },
  {
    name: 'public-schema',
    script: 'scripts/check-public-schema-objects.js',
    summary: 'No new public relations; client access stays off moved tables',
  },
  {
    name: 'mounted-client-api',
    script: 'scripts/check-mounted-client-api.js',
    summary:
      'Mounted satellite client /api calls use the app base, except verified Web passthroughs',
  },
  {
    name: 'csv-export-safety',
    script: 'scripts/check-csv-export-safety.js',
    summary: 'CSV and XLSX exports escape formulas with the shared helper',
  },
  {
    name: 'route-segment-config',
    script: 'scripts/check-route-segment-config.js',
    inputs: ['scripts/check-changed/committed-tree.js'],
    committedTree: true,
    summary: 'No route segment configs that cacheComponents rejects',
  },
  {
    name: 'native-dialogs',
    script: nativeDialogs.SCRIPT,
    scanFile: nativeDialogs.isScannedFile,
    inputs: nativeDialogs.INPUTS,
    committedTree: true,
    useBase: true,
    summary: 'UI uses shared dialogs, not native alert/confirm/prompt',
  },
  {
    name: 'ui-emoji',
    script: 'scripts/check-ui-emoji.js',
    inputs: [
      'scripts/check-ui-emoji-baseline.json',
      'scripts/check-ui-emoji/extract.js',
      'scripts/check-ui-emoji/scope.js',
      'scripts/check-ui-emoji/text-variation-17.json',
      'scripts/check-changed/committed-tree.js',
    ],
    scanFile: uiSourceRoot,
    scanScope: uiSourceMatcher,
    scopeInput: isWorkspaceManifest,
    committedTree: true,
    useBase: true,
    summary: 'No new emoji literals in UI source',
  },
  {
    name: 'satellite-api-catchall',
    script: 'scripts/check-satellite-api-catchall.js',
    inputs: [
      'scripts/check-changed/committed-tree.js',
      'scripts/check-satellite-api-catchall/native.js',
      'scripts/check-satellite-api-catchall/next-config.js',
      'scripts/check-satellite-api-catchall/exceptions.js',
      'scripts/check-satellite-api-catchall/exceptions.json',
      'scripts/check-satellite-api-catchall/cli.js',
      'scripts/check-satellite-api-catchall/route-matches.js',
      'packages/utils/src/next-config.ts',
      'packages/utils/src/web-workspace-api-paths.ts',
      'packages/start-bridge/src/start/handler.ts',
    ],
    committedTree: true,
    summary: 'Satellite API dispatch precedes matching dynamic pages',
  },
  {
    name: 'retired-ai-models',
    script: retiredAiModels.SCRIPT,
    scanFile: retiredAiModels.isScannedFile,
    inputs: [retiredAiModels.LIST_PATH],
    summary: 'No request goes to an AI model that is switched off',
  },
];

const authGuardChecks = AUTH_GUARDS.map(({ name, script, summary }) => ({
  name,
  command: 'node',
  args: [script],
  parseOutput: () => summary,
}));

module.exports = { AUTH_GUARDS, authGuardChecks };
