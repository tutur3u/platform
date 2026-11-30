#!/usr/bin/env node
// Task update RPC callers must tolerate the schema before migration
// 20261201030100_task_rpc_require_active applies, because apps deploy before
// the production migration job. Only runTaskUpdateRpc in
// packages/tasks-api/src/server/tasks/require-active-rpc.ts sends
// p_require_active, with a fallback for PGRST202.
//
// Scope: tracked, non-test JavaScript and TypeScript under apps/ and packages/.
// Apart from that helper and the generated database types, no such file may
// contain the token `require_active` (which covers `p_require_active` in keys,
// computed keys, string constants and `'p_' + 'require_active'`) or a
// `p_require` fragment joined to another string (`'p_require' + ...` or
// `${'p_require'}...`). Names built from other fragments are out of scope.
// There is no TypeScript caller of private.employee_access_preflight, the other
// RPC with a p_require_active parameter; a caller needs an exemption here.
// Run `node scripts/ci/task-require-active-rpc-guard.js` for a report.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const HELPER = 'packages/tasks-api/src/server/tasks/require-active-rpc.ts';
const EXEMPT = new Set([HELPER, 'packages/types/src/supabase.ts']);
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEST = /(?:\.(?:test|spec)\.[^/]+$|\.test-fixture\.[^/]+$|\/__tests__\/)/;
const FLAG_PATTERNS = [
  /require_active/,
  /p_require['"`]\s*\+/,
  /p_require['"`]\s*\}/,
  /p_require\$\{/,
];

function inScope(file) {
  return (
    /^(?:apps|packages)\//.test(file) &&
    SOURCE.test(file) &&
    !TEST.test(file) &&
    !EXEMPT.has(file)
  );
}

function trackedCandidates(root) {
  try {
    return execFileSync(
      'git',
      [
        'grep',
        '-l',
        '-z',
        '-E',
        'require_active|p_require',
        '--',
        'apps',
        'packages',
      ],
      { cwd: root, encoding: 'utf8' }
    )
      .split('\0')
      .filter(Boolean);
  } catch (error) {
    // git grep exits 1 when nothing matches.
    if (error.status === 1) return [];
    throw error;
  }
}

function findViolations({ root, files = trackedCandidates(root) }) {
  return files
    .map((file) => file.split(path.sep).join('/'))
    .filter(inScope)
    .filter((file) => {
      const source = fs.readFileSync(path.join(root, file), 'utf8');
      return FLAG_PATTERNS.some((pattern) => pattern.test(source));
    })
    .sort();
}

module.exports = { HELPER, findViolations, inScope };

if (require.main === module) {
  const violations = findViolations({ root: path.resolve(__dirname, '../..') });
  for (const file of violations) {
    console.error(
      `${file}: names p_require_active outside ${HELPER}; call runTaskUpdateRpc instead.`
    );
  }
  process.exitCode = violations.length ? 1 : 0;
}
