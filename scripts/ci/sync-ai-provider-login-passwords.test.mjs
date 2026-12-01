import assert from 'node:assert/strict';
import { createHash, createHmac, pbkdf2Sync } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import {
  buildSanitizedPsqlEnv,
  buildScramSha256Verifier,
  buildSyncSql,
  LOGIN_ROLE_SPECS,
  parseLinkedConnection,
  PRODUCTION_PROJECT_REF,
  resolveProductionConnection,
  SCRAM_VERIFIER_PATTERN,
  syncAiProviderLoginPasswords,
  validateLoginPassword,
  validateLoginPasswords,
} from './sync-ai-provider-login-passwords.mjs';

const require = createRequire(import.meta.url);
const {
  readAllWorkflows,
  readWorkflow,
} = require('./workflow-yaml-test-helper');

const STRONG_ADMIN = 'Adm1n_Key-9f3a7c2e8b4d6015a9c7e3f2b8d40619';
const STRONG_VERIFY = 'Ver1fy-Key_4e8c1a7b3d9f2056c8a4e2f1b7d93058';
const STRONG_RUNTIME = 'Runt1me_Key-7b2d9e4f1a6c8305e9b7d1f4a2c68039';
const STRONG_DB_PASS = 'Prod_Db-Adm1n_8c3e5a9f2d7b4106f8c2a4e6b9d13075';

function makeValidEnv(overrides = {}) {
  return {
    PATH: '/usr/bin:/bin',
    HOME: '/tmp/runner',
    PRODUCTION_PROJECT_ID: PRODUCTION_PROJECT_REF,
    ALLOW_CLOUDFLARE_VERIFICATION_FAILURES: 'false',
    EXPECTED_PROJECT_REF: '',
    SUPABASE_DB_PASSWORD: STRONG_DB_PASS,
    SUPABASE_ACCESS_TOKEN: 'sbp_should_not_leak_to_psql',
    PGHOST: 'evil.example.com',
    PGOPTIONS: '-c search_path=evil',
    AI_PROVIDER_ADMIN_LOGIN_PASSWORD: STRONG_ADMIN,
    AI_PROVIDER_VERIFY_LOGIN_PASSWORD: STRONG_VERIFY,
    AI_PROVIDER_RUNTIME_LOGIN_PASSWORD: STRONG_RUNTIME,
    ...overrides,
  };
}

function makeMockIo({
  projectRef = PRODUCTION_PROJECT_REF,
  poolerUrl = `postgresql://postgres.${PRODUCTION_PROJECT_REF}@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require`,
  missingPooler = false,
} = {}) {
  return {
    readFileSync(filePath) {
      if (filePath.endsWith(`${path.sep}project-ref`)) return `${projectRef}\n`;
      if (filePath.endsWith(`${path.sep}pooler-url`)) {
        if (missingPooler) throw new Error('ENOENT');
        return `${poolerUrl}\n`;
      }
      throw new Error(`Unexpected read: ${filePath}`);
    },
  };
}

test('validateLoginPassword enforces length, ASCII format, entropy, diversity, and no secret echo', () => {
  validateLoginPassword(STRONG_ADMIN, 'AI_PROVIDER_ADMIN_LOGIN_PASSWORD');
  validateLoginPassword(
    '9f3a7c2e8b4d6015a9c7e3f2b8d40619',
    'AI_PROVIDER_ADMIN_LOGIN_PASSWORD'
  );

  const rejected = [
    ['', /Missing required secret/],
    ['Short1!AbcDef2@', /length out of policy bounds/],
    [`${STRONG_ADMIN}${'x'.repeat(230)}`, /length out of policy bounds/],
    [`${STRONG_ADMIN} `, /printable non-whitespace ASCII/],
    [`${STRONG_ADMIN}\n`, /printable non-whitespace ASCII/],
    [`${STRONG_ADMIN}é`, /printable non-whitespace ASCII/],
    ['Abc123!@aaaaaaDef456#$Ghi789%^Jk', /repeated character run/],
    ['abcdefghijklmnopqrstuvwxyzabcdef', /character class diversity/],
    ['01234567890123456789012345678901', /character class diversity/],
    ['a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4', /distinct characters/],
    ['a1a1a1a1a1a1a1a1a1a1a1b2c3d4e5f6', /estimated entropy/],
  ];

  for (const [candidate, pattern] of rejected) {
    assert.throws(
      () =>
        validateLoginPassword(candidate, 'AI_PROVIDER_ADMIN_LOGIN_PASSWORD'),
      (error) => {
        assert.match(error.message, pattern);
        if (candidate.length >= 6) {
          assert.ok(
            !error.message.includes(candidate.slice(0, 6)),
            'error message must not echo password characters'
          );
        }
        return true;
      }
    );
  }
});

test('validateLoginPasswords requires distinct passwords and refuses DB admin password reuse', () => {
  const valid = validateLoginPasswords(makeValidEnv());
  assert.equal(valid.length, 3);

  assert.throws(
    () =>
      validateLoginPasswords(
        makeValidEnv({ AI_PROVIDER_VERIFY_LOGIN_PASSWORD: STRONG_ADMIN })
      ),
    /must be distinct/
  );

  assert.throws(
    () =>
      validateLoginPasswords(
        makeValidEnv({ AI_PROVIDER_RUNTIME_LOGIN_PASSWORD: STRONG_DB_PASS })
      ),
    /must differ from database admin password/
  );
});

test('buildScramSha256Verifier matches RFC 7677 / PostgreSQL SCRAM-SHA-256 derivation', () => {
  // Deterministic 16-byte salt + PostgreSQL default 4096 iterations.
  const salt = Buffer.from('W22ZaJ0SNY7soEsUEjb6gQ==', 'base64');
  const verifier = buildScramSha256Verifier('pencil', {
    iterations: 4096,
    salt,
  });

  // Independently compute expected StoredKey and ServerKey per RFC 5802 / 7677.
  const salted = pbkdf2Sync(
    Buffer.from('pencil', 'utf8'),
    salt,
    4096,
    32,
    'sha256'
  );
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  const expected = `SCRAM-SHA-256$4096:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;

  assert.equal(verifier, expected);
  assert.match(verifier, SCRAM_VERIFIER_PATTERN);

  const first = buildScramSha256Verifier(STRONG_ADMIN);
  const second = buildScramSha256Verifier(STRONG_ADMIN);
  assert.notEqual(
    first,
    second,
    'random salts must produce distinct verifiers'
  );
  assert.ok(!first.includes(STRONG_ADMIN));
});

test('buildSyncSql emits fixed-role transactional SQL and rejects non-verifier strings', () => {
  const verifiers = {
    tuturuuu_ai_provider_admin_login: buildScramSha256Verifier(STRONG_ADMIN),
    tuturuuu_ai_provider_verify_login: buildScramSha256Verifier(STRONG_VERIFY),
    tuturuuu_ai_provider_runtime_login:
      buildScramSha256Verifier(STRONG_RUNTIME),
  };
  const sql = buildSyncSql(verifiers);

  assert.ok(sql.startsWith('BEGIN;\n'));
  assert.ok(sql.endsWith('\nCOMMIT;\n'));
  assert.match(sql, /ai_provider_login_role_preflight_failed/);
  assert.match(sql, /ai_provider_login_role_membership_preflight_failed/);
  for (const spec of LOGIN_ROLE_SPECS) {
    assert.ok(
      sql.includes(
        `ALTER ROLE ${spec.role} WITH PASSWORD '${verifiers[spec.role]}';`
      )
    );
  }
  assert.ok(!sql.includes(STRONG_ADMIN));
  assert.ok(!sql.includes(STRONG_VERIFY));
  assert.ok(!sql.includes(STRONG_RUNTIME));

  assert.throws(
    () =>
      buildSyncSql({
        ...verifiers,
        tuturuuu_ai_provider_admin_login: "'; DROP ROLE postgres; --",
      }),
    /Invalid SCRAM-SHA-256 verifier/
  );
});

test('parseLinkedConnection and resolveProductionConnection fail closed on unapproved targets', () => {
  const pooled = parseLinkedConnection(
    `postgresql://postgres.${PRODUCTION_PROJECT_REF}@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?sslmode=verify-full`
  );
  assert.deepEqual(pooled, {
    PGHOST: 'aws-0-ap-southeast-1.pooler.supabase.com',
    PGPORT: '6543',
    PGUSER: `postgres.${PRODUCTION_PROJECT_REF}`,
    PGDATABASE: 'postgres',
    PGSSLMODE: 'verify-full',
  });

  const direct = parseLinkedConnection(
    `postgres://postgres@db.${PRODUCTION_PROJECT_REF}.supabase.co:5432/postgres`
  );
  assert.equal(direct.PGHOST, `db.${PRODUCTION_PROJECT_REF}.supabase.co`);
  assert.equal(direct.PGSSLMODE, 'require');

  for (const badDsn of [
    `postgresql://postgres.${PRODUCTION_PROJECT_REF}:embedded@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
    `postgresql://postgres.otherproject@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
    `postgresql://postgres.${PRODUCTION_PROJECT_REF}@evil.example.com:5432/postgres`,
    `postgresql://postgres.${PRODUCTION_PROJECT_REF}@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=disable`,
    `postgresql://postgres.${PRODUCTION_PROJECT_REF}@aws-0-ap-southeast-1.pooler.supabase.com:5432/otherdb`,
  ]) {
    assert.throws(() => parseLinkedConnection(badDsn));
  }

  assert.throws(
    () =>
      resolveProductionConnection({
        env: makeValidEnv({ PRODUCTION_PROJECT_ID: 'wrongref' }),
        io: makeMockIo(),
      }),
    /PRODUCTION_PROJECT_ID/
  );

  assert.throws(
    () =>
      resolveProductionConnection({
        env: makeValidEnv({
          ALLOW_CLOUDFLARE_VERIFICATION_FAILURES: 'true',
          EXPECTED_PROJECT_REF: '',
        }),
        io: makeMockIo(),
      }),
    /recovery production project binding/
  );

  assert.throws(
    () =>
      resolveProductionConnection({
        env: makeValidEnv(),
        io: makeMockIo({ projectRef: 'otherref' }),
      }),
    /Linked Supabase project ref mismatch/
  );

  assert.throws(
    () =>
      resolveProductionConnection({
        env: makeValidEnv(),
        io: makeMockIo({ missingPooler: true }),
      }),
    /connection metadata unavailable/
  );
});

test('syncAiProviderLoginPasswords sends verifiers via psql stdin, strips secrets from env/argv, and suppresses driver output', () => {
  let captured = null;
  const logs = [];

  syncAiProviderLoginPasswords({
    env: makeValidEnv(),
    io: makeMockIo(),
    root: '/repo',
    log: (msg) => logs.push(msg),
    spawn(cmd, args, options) {
      captured = { cmd, args, options };
      return {
        status: 0,
        signal: null,
        error: null,
        stdout: 'ALTER ROLE\nSENSITIVE_DRIVER_STDOUT',
        stderr: 'NOTICE: SENSITIVE_DRIVER_STDERR',
      };
    },
  });

  assert.equal(captured.cmd, 'psql');
  assert.deepEqual(captured.args, [
    '-X',
    '-q',
    '--no-psqlrc',
    '-v',
    'ON_ERROR_STOP=1',
  ]);
  const argvJoined = captured.args.join(' ');
  assert.ok(!argvJoined.includes('SCRAM-SHA-256'));
  assert.ok(!argvJoined.includes(STRONG_ADMIN));
  assert.ok(!argvJoined.includes(STRONG_DB_PASS));

  assert.equal(typeof captured.options.input, 'string');
  assert.ok(captured.options.input.includes('SCRAM-SHA-256$4096:'));
  assert.ok(!captured.options.input.includes(STRONG_ADMIN));
  assert.ok(!captured.options.input.includes(STRONG_VERIFY));
  assert.ok(!captured.options.input.includes(STRONG_RUNTIME));

  assert.equal(
    captured.options.env.PGHOST,
    'aws-0-ap-southeast-1.pooler.supabase.com'
  );
  assert.equal(captured.options.env.PGPASSWORD, STRONG_DB_PASS);
  assert.equal(captured.options.env.PGOPTIONS, undefined);
  assert.equal(captured.options.env.SUPABASE_ACCESS_TOKEN, undefined);
  assert.equal(
    captured.options.env.AI_PROVIDER_ADMIN_LOGIN_PASSWORD,
    undefined
  );
  assert.equal(
    captured.options.env.AI_PROVIDER_VERIFY_LOGIN_PASSWORD,
    undefined
  );
  assert.equal(
    captured.options.env.AI_PROVIDER_RUNTIME_LOGIN_PASSWORD,
    undefined
  );

  assert.deepEqual(logs, [
    'Synced SCRAM-SHA-256 verifiers for 3 AI provider login roles.',
  ]);
  assert.ok(!logs.join('\n').includes('SENSITIVE_DRIVER'));
});

test('execute failure suppresses raw psql output and maps known preflight markers only', () => {
  const leakedDetail = 'DETAIL: SCRAM-SHA-256$4096:leaked_salt$key:key';
  assert.throws(
    () =>
      syncAiProviderLoginPasswords({
        env: makeValidEnv(),
        io: makeMockIo(),
        root: '/repo',
        spawn() {
          return {
            status: 3,
            signal: null,
            error: null,
            stdout: leakedDetail,
            stderr: `ERROR: ai_provider_login_role_membership_preflight_failed\n${leakedDetail}`,
          };
        },
      }),
    (error) => {
      assert.match(
        error.message,
        /reason=ai_provider_login_role_membership_preflight_failed, status=3/
      );
      assert.ok(!error.message.includes('leaked_salt'));
      assert.ok(!error.message.includes('DETAIL:'));
      return true;
    }
  );
});

test('buildSanitizedPsqlEnv drops caller PG overrides and secret env vars', () => {
  const env = buildSanitizedPsqlEnv(makeValidEnv(), {
    PGHOST: 'db.nzamlzqfdwaaxdefwraj.supabase.co',
    PGPORT: '5432',
    PGUSER: 'postgres',
    PGDATABASE: 'postgres',
    PGSSLMODE: 'require',
    PGPASSWORD: STRONG_DB_PASS,
  });
  assert.equal(env.PGHOST, 'db.nzamlzqfdwaaxdefwraj.supabase.co');
  assert.equal(env.PGOPTIONS, undefined);
  assert.equal(env.AI_PROVIDER_ADMIN_LOGIN_PASSWORD, undefined);
  assert.equal(env.SUPABASE_ACCESS_TOKEN, undefined);
});

test('supabase-production.yaml keeps password sync default-disabled, post-migration, and environment-scoped', () => {
  const workflows = readAllWorkflows(undefined, { raw: true });
  const secretNames = LOGIN_ROLE_SPECS.map((spec) => spec.envKey);

  for (const [file, parsed] of Object.entries(workflows)) {
    for (const secret of secretNames) {
      const pattern = new RegExp(`secrets\\.${secret}\\b`);
      assert.doesNotMatch(
        JSON.stringify(parsed.env ?? {}),
        pattern,
        `${file} must not expose ${secret} at workflow level`
      );
      for (const [jobName, job] of Object.entries(parsed.jobs ?? {})) {
        if (!pattern.test(JSON.stringify(job))) continue;
        assert.equal(file, 'supabase-production.yaml');
        assert.equal(jobName, 'deploy');
        assert.equal(job.environment, 'supabase-production-migrations');
      }
    }
  }

  const prodWorkflow = readWorkflow('supabase-production.yaml', { raw: true });
  const input =
    prodWorkflow.on.workflow_dispatch.inputs.sync_ai_provider_login_passwords;
  assert.equal(input.type, 'boolean');
  assert.equal(input.default, false);

  const steps = prodWorkflow.jobs.deploy.steps;
  const pushIndex = steps.findIndex(
    (step) => step.name === 'Deploy migrations to production'
  );
  const syncIndex = steps.findIndex(
    (step) => step.name === 'Sync AI provider login role passwords'
  );
  const markerIndex = steps.findIndex(
    (step) => step.name === 'Record successful production migration marker'
  );
  assert.ok(pushIndex >= 0 && syncIndex > pushIndex && markerIndex > syncIndex);

  const syncStep = steps[syncIndex];
  assert.equal(
    syncStep.if,
    "success() && steps.coordinator.outputs.publish != 'false' && inputs.sync_ai_provider_login_passwords == true"
  );
  assert.equal(
    syncStep.run,
    'node scripts/ci/sync-ai-provider-login-passwords.mjs'
  );
  for (const secret of secretNames) {
    assert.equal(syncStep.env[secret], `\${{ secrets.${secret} }}`);
  }
});
