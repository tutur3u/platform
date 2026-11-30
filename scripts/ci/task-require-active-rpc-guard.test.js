const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  HELPER,
  findViolations,
  inScope,
} = require('./task-require-active-rpc-guard');

function fixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'require-active-guard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, source] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), source);
  }
  return findViolations({ root, files: Object.keys(files) });
}

const directCall = `await sbAdmin
  .rpc('update_task_fields_with_actor', {
    p_task_id: taskId,
    p_actor_user_id: user.id,
    p_require_active: true,
  })
  .maybeSingle();`;

test('the repository names p_require_active only in the fallback helper', () => {
  assert.deepEqual(
    findViolations({ root: path.resolve(__dirname, '../..') }),
    []
  );
});

test('a direct RPC call with the flag fails, whatever RPC it targets', (t) => {
  assert.deepEqual(
    fixture(t, {
      'apps/tasks/src/app/api/move/route.ts': directCall,
      'packages/users-core/src/employees.ts':
        "await client.rpc('employee_access_preflight', { p_require_active: true });",
    }),
    [
      'apps/tasks/src/app/api/move/route.ts',
      'packages/users-core/src/employees.ts',
    ]
  );
});

test('computed keys, constants and split literals fail', (t) => {
  assert.deepEqual(
    fixture(t, {
      'packages/a/src/computed.ts':
        "const args = { ['p_require_active']: true };",
      'packages/a/src/constant.ts': "export const FLAG = 'p_require_active';",
      'packages/a/src/joined.ts': "const key = 'p_require' + '_active';",
      'packages/a/src/joined-tail.ts': "const key = 'p_' + 'require_active';",
      'packages/a/src/template.ts': 'const key = `p_require${suffix}`;',
      'packages/a/src/template-part.ts': "const key = `${'p_require'}_active`;",
    }),
    [
      'packages/a/src/computed.ts',
      'packages/a/src/constant.ts',
      'packages/a/src/joined-tail.ts',
      'packages/a/src/joined.ts',
      'packages/a/src/template-part.ts',
      'packages/a/src/template.ts',
    ]
  );
});

test('the helper, generated types, tests and unrelated names pass', (t) => {
  assert.deepEqual(
    fixture(t, {
      [HELPER]: directCall,
      'packages/types/src/supabase.ts': directCall,
      'apps/tasks/src/app/api/move/route-integrity.test.ts': directCall,
      'packages/tasks-api/src/server/tasks/bulk/member-edit.test-fixture.ts':
        directCall,
      'apps/tasks/src/app/api/plans.ts':
        "await sbAdmin.rpc('can_access_task_plan', { p_required_permission: 'view' });",
      'apps/tasks/src/app/api/move/route.ts':
        "await runTaskUpdateRpc(args, true, (rpcArgs) => sbAdmin.rpc('update_task_fields_with_actor', rpcArgs));",
    }),
    []
  );
});

test('only authored apps and packages source is in scope', () => {
  assert.equal(inScope('apps/tasks/src/route.ts'), true);
  assert.equal(inScope('packages/x/src/a.mjs'), true);
  assert.equal(inScope('apps/database/supabase/migrations/a.sql'), false);
  assert.equal(inScope('scripts/ci/a.js'), false);
  assert.equal(inScope('packages/x/src/__tests__/a.ts'), false);
});
