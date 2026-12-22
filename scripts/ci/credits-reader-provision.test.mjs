// Behavior of scripts/ci/credits-reader-provision.mjs and the static contract
// of .github/workflows/credits-reader-provision.yaml. Fetch and psql are
// injected; no request leaves the process.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  adminConnection,
  assertConfig,
  buildReaderSql,
  CA_FILE,
  CA_NAME,
  CA_SHA256,
  certificateDigest,
  CONFIG_NAME,
  PROOF_SQL,
  provision,
  readCa,
} from './credits-reader-provision.mjs';
import {
  buildScramSha256Verifier,
  PRODUCTION_PROJECT_REF,
} from './sync-ai-provider-login-passwords.mjs';

const { readWorkflow } = createRequire(import.meta.url)(
  './workflow-yaml-test-helper'
);
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = 'scripts/ci/credits-reader-provision.mjs';
const WORKFLOW = '.github/workflows/credits-reader-provision.yaml';
const HOST = 'aws-0-ap-southeast-1.pooler.supabase.com';
const USER = `credits_reader.${PRODUCTION_PROJECT_REF}`;
// A fixture that meets the login password policy; no system uses it.
const PASSWORD = Buffer.from('fixture reader login 0, used nowhere').toString(
  'base64url'
);
const ADMIN = 'Prod_Db-Adm1n_8c3e5a9f2d7b4106f8c2a4e6b9d13075';
const TOKEN = 'provision-token-value';
const CA_ID = '11111111-2222-4333-8444-555555555555';
const HYPERDRIVE = '0123456789abcdef0123456789abcdef';
const pem = readFileSync(join(repoRoot, CA_FILE), 'utf8');
const env = {
  PATH: '/usr/bin',
  PRODUCTION_PROJECT_ID: PRODUCTION_PROJECT_REF,
  SUPABASE_DB_PASSWORD: ADMIN,
  CREDITS_HYPERDRIVE_API_TOKEN: TOKEN,
  PGOPTIONS: '-c search_path=evil',
  PGSSLMODE: 'disable',
};
const linked = (host = HOST) => ({
  readFileSync: (path) =>
    path.endsWith(`${sep}project-ref`)
      ? PRODUCTION_PROJECT_REF
      : `postgresql://postgres.${PRODUCTION_PROJECT_REF}@${host}:6543/postgres`,
});

/** A fake Cloudflare account and psql that record every request in order. */
function world({
  configs = [],
  certificates = [],
  bindStatus = ['active'],
  psql = {},
  editConfig = () => {},
  listTotal,
} = {}) {
  const calls = [];
  const logs = [];
  const statuses = [...bindStatus];
  const proofs = [...(psql.proof ?? [{ stdout: 'credits_reader_proved\n' }])];
  const fetchImpl = async (url, init) => {
    const { pathname } = new URL(url);
    assert.ok(url.startsWith('https://api.cloudflare.com/client/v4/accounts/'));
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.authorization, `Bearer ${TOKEN}`);
    const path = pathname.split('/').slice(5).join('/');
    const body = init.body && JSON.parse(init.body);
    calls.push({ step: `${init.method} ${path}`, body });
    const reply = (result, info) =>
      Response.json({
        success: true,
        result,
        ...(info && { result_info: info }),
      });
    if (path === 'hyperdrive/configs' && init.method === 'GET')
      return reply(
        configs,
        listTotal === undefined ? undefined : { total_count: listTotal }
      );
    if (path === 'hyperdrive/configs') {
      const { password: _password, ...origin } = body.origin;
      const config = { ...body, id: HYPERDRIVE, origin };
      configs.push(config);
      return reply(structuredClone(config));
    }
    if (path === `hyperdrive/configs/${HYPERDRIVE}`) {
      const config = structuredClone(configs.at(-1));
      editConfig(config);
      return reply(config);
    }
    if (path === 'mtls_certificates' && init.method === 'GET')
      return reply(certificates);
    if (path === 'mtls_certificates') return reply({ ...body, id: CA_ID });
    if (path === 'hyperdrive/mtls/bind')
      return reply({
        mtls_certificate_id: body.mtls_certificate_id,
        binding_status: statuses.shift(),
      });
    throw new Error(`unexpected request ${path}`);
  };
  const spawn = (command, args, options) => {
    const proof = options.input === PROOF_SQL;
    calls.push({ step: proof ? 'psql proof' : 'psql set', args, options });
    assert.equal(command, 'psql');
    const result = proof ? proofs.shift() : psql.set;
    return { status: 0, stdout: '', stderr: '', ...result };
  };
  const run = (overrides = {}) =>
    provision({
      env,
      root: repoRoot,
      io: linked(),
      fetchImpl,
      spawn,
      log: (line) => logs.push(line),
      generatePassword: () => PASSWORD,
      delayMs: 0,
      ...overrides,
    });
  return { calls, logs, run, steps: () => calls.map(({ step }) => step) };
}

const WRITES = ['psql set', 'POST hyperdrive/configs'];
const wrote = ({ steps }) => steps().filter((step) => WRITES.includes(step));

test('the committed CA is the pinned Supabase root and nothing else', () => {
  assert.equal(certificateDigest(pem), CA_SHA256);
  assert.equal(readCa(repoRoot), pem);
  assert.throws(
    () => readCa(repoRoot, Date.parse('2031-05-01T00:00:00Z')),
    /not a currently valid CA/u
  );
  for (const value of [undefined, '', 'text', pem + pem])
    assert.equal(certificateDigest(value), undefined);
  const root = mkdtempSync(join(tmpdir(), 'credits-ca-'));
  mkdirSync(join(root, dirname(CA_FILE)), { recursive: true });
  writeFileSync(join(root, CA_FILE), pem + pem);
  assert.throws(() => readCa(root), /differs from its pinned digest/u);
});

test('the admin connection is the session pooler with verify-full', () => {
  const connection = adminConnection({ env, root: repoRoot, io: linked() });
  assert.deepEqual(connection, {
    PGHOST: HOST,
    PGPORT: '5432',
    PGUSER: `postgres.${PRODUCTION_PROJECT_REF}`,
    PGDATABASE: 'postgres',
    PGPASSWORD: ADMIN,
    PGCONNECT_TIMEOUT: '15',
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: join(repoRoot, CA_FILE),
  });
  assert.throws(
    () =>
      adminConnection({
        env,
        root: repoRoot,
        io: linked('evil.pooler.supabase.com'),
      }),
    /not the production pooler/u
  );
});

test('one run sets a verifier, proves the login and creates a verified, uncached configuration', async () => {
  const state = world({ bindStatus: ['active'] });
  assert.equal(await state.run(), HYPERDRIVE);
  assert.deepEqual(state.steps(), [
    'GET hyperdrive/configs',
    'GET mtls_certificates',
    'POST mtls_certificates',
    'POST hyperdrive/mtls/bind',
    'psql set',
    'psql proof',
    'GET hyperdrive/configs',
    'POST hyperdrive/configs',
    `GET hyperdrive/configs/${HYPERDRIVE}`,
  ]);
  const find = (step) => state.calls.find((call) => call.step === step);
  assert.deepEqual(find('POST mtls_certificates').body, {
    name: CA_NAME,
    certificates: pem,
    ca: true,
  });
  assert.deepEqual(find('POST hyperdrive/configs').body, {
    name: CONFIG_NAME,
    origin: {
      scheme: 'postgres',
      host: HOST,
      port: 5432,
      database: 'postgres',
      user: USER,
      password: PASSWORD,
    },
    caching: { disabled: true },
    mtls: { ca_certificate_id: CA_ID, sslmode: 'verify-full' },
    origin_connection_limit: 5,
  });
  const proof = find('psql proof').options.env;
  assert.equal(proof.PGUSER, USER);
  assert.equal(proof.PGPASSWORD, PASSWORD);
  for (const step of ['psql set', 'psql proof']) {
    const { options } = find(step);
    assert.equal(options.env.PGSSLMODE, 'verify-full');
    assert.equal(options.env.PGOPTIONS, undefined);
    assert.equal(options.env.CREDITS_HYPERDRIVE_API_TOKEN, undefined);
  }
});

test('the password reaches only the login proof and the create body', async () => {
  const state = world();
  await state.run();
  for (const { step, body, args, options } of state.calls) {
    if (step !== 'POST hyperdrive/configs')
      assert.ok(!JSON.stringify(body ?? {}).includes(PASSWORD), step);
    assert.ok(!JSON.stringify(args ?? []).includes(PASSWORD), step);
    assert.ok(!(options?.input ?? '').includes(PASSWORD), step);
    if (step !== 'psql proof')
      assert.ok(!JSON.stringify(options?.env ?? {}).includes(PASSWORD), step);
  }
  const output = state.logs.join('\n');
  for (const secret of [PASSWORD, ADMIN, TOKEN, 'SCRAM-SHA-256'])
    assert.ok(!output.includes(secret));
  assert.ok(output.includes(HYPERDRIVE));
});

test('generated passwords are random', async () => {
  const seen = new Set();
  for (let run = 0; run < 2; run += 1) {
    const state = world();
    await state.run({ generatePassword: undefined });
    const { password } = state.calls.find(
      ({ step }) => step === 'POST hyperdrive/configs'
    ).body.origin;
    assert.match(password, /^[A-Za-z0-9_-]{43}$/u);
    seen.add(password);
  }
  assert.equal(seen.size, 2);
});

test('a second run stops before any write', async () => {
  for (const config of [
    { name: CONFIG_NAME },
    { name: 'renamed', origin: { user: USER } },
  ]) {
    const state = world({ configs: [config] });
    await assert.rejects(state.run(), /already exists; this job runs once/u);
    assert.deepEqual(state.steps(), ['GET hyperdrive/configs']);
  }
  const partial = world({ listTotal: 3 });
  await assert.rejects(partial.run(), /unavailable or incomplete/u);
  assert.deepEqual(wrote(partial), []);
});

test('missing credentials or another project stop before any request', async () => {
  for (const change of [
    { CREDITS_HYPERDRIVE_API_TOKEN: undefined },
    { SUPABASE_DB_PASSWORD: '' },
    { PRODUCTION_PROJECT_ID: 'fxefojytwimjiqxseqag' },
  ]) {
    const state = world();
    await assert.rejects(state.run({ env: { ...env, ...change } }));
    assert.deepEqual(state.steps(), []);
  }
});

test('an uploaded copy of the CA is reused and a foreign one refused', async () => {
  const entry = { id: CA_ID, name: 'any', ca: true, certificates: pem };
  const reused = world({ certificates: [entry] });
  await reused.run();
  assert.ok(!reused.steps().includes('POST mtls_certificates'));
  for (const certificates of [
    [{ ...entry, name: CA_NAME, certificates: 'not a certificate' }],
    [{ ...entry, name: CA_NAME, ca: false }],
  ]) {
    const state = world({ certificates });
    await assert.rejects(state.run(), /is not the pinned CA/u);
    assert.deepEqual(wrote(state), []);
  }
});

test('an undeployed CA stops the run before the password changes', async () => {
  const state = world({ bindStatus: ['inactive'] });
  await assert.rejects(state.run(), /was not enabled for Hyperdrive/u);
  assert.deepEqual(wrote(state), []);
});

test('a refused role or login never creates a configuration', async () => {
  const marker = 'credits_reader_role_preflight_failed';
  const role = world({
    psql: { set: { status: 3, stderr: `ERROR: ${marker} ${ADMIN}` } },
  });
  await assert.rejects(role.run(), (error) => {
    assert.equal(error.message, `credits_reader password failed (${marker})`);
    return true;
  });
  const failed = { status: 2, stderr: `password ${PASSWORD}` };
  const login = world({ psql: { proof: Array(5).fill(failed) } });
  await assert.rejects(login.run(), (error) => {
    assert.match(
      error.message,
      /login proof failed \(psql_execution_failed\)/u
    );
    assert.ok(!error.message.includes(PASSWORD));
    return true;
  });
  const access = world({
    psql: { proof: [{ stdout: 'credits_reader_refused' }] },
  });
  await assert.rejects(access.run(), /unexpected access/u);
  for (const state of [role, login, access])
    assert.ok(!state.steps().includes('POST hyperdrive/configs'));
  const late = world({
    psql: { proof: [failed, { stdout: 'credits_reader_proved' }] },
  });
  await late.run();
});

test('the readback refuses caching, weaker TLS and another origin', async () => {
  for (const edit of [
    (config) => (config.caching = { disabled: false }),
    (config) => delete config.caching,
    (config) => (config.mtls.sslmode = 'require'),
    (config) => (config.mtls.sslmode = 'verify-ca'),
    (config) => delete config.mtls,
    (config) => (config.mtls.ca_certificate_id = 'other'),
    (config) => (config.mtls.mtls_certificate_id = CA_ID),
    (config) => (config.origin.host = 'example.com'),
    (config) => (config.origin.port = 6543),
    (config) => (config.origin.user = `postgres.${PRODUCTION_PROJECT_REF}`),
    (config) => (config.origin_connection_limit = 60),
    (config) => (config.id = 'f'.repeat(32)),
  ])
    await assert.rejects(world({ editConfig: edit }).run(), /Hyperdrive/u);
  assert.throws(() => assertConfig(undefined, {}), /identity differs/u);
});

test('the role SQL checks the role and takes only a verifier', () => {
  const verifier = buildScramSha256Verifier(PASSWORD);
  const sql = buildReaderSql(verifier);
  assert.ok(sql.startsWith('BEGIN;\n') && sql.endsWith('COMMIT;\n'));
  assert.ok(
    sql.indexOf('$preflight$;') <
      sql.indexOf(`ALTER ROLE credits_reader WITH PASSWORD '${verifier}';`)
  );
  assert.equal(sql.match(/ALTER ROLE/gu).length, 1);
  for (const attribute of [
    'AND NOT rolinherit',
    'AND NOT rolsuper',
    'AND NOT rolbypassrls',
    'AND rolconnlimit = 8',
  ])
    assert.ok(sql.includes(attribute));
  for (const value of [PASSWORD, `${verifier}'; DROP ROLE x; --`, undefined])
    assert.throws(() => buildReaderSql(value), /invalid SCRAM/u);
});

test('the workflow is a main-only, single-attempt dispatch of one named commit', () => {
  const workflow = readWorkflow('credits-reader-provision.yaml', { raw: true });
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.deepEqual(Object.keys(workflow.on.workflow_dispatch.inputs), [
    'expected_sha',
  ]);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.deepEqual(workflow.concurrency, {
    group: 'supabase-production-migration',
    'cancel-in-progress': false,
    queue: 'max',
  });
  assert.deepEqual(Object.keys(workflow.jobs), ['provision']);
  const { provision: job } = workflow.jobs;
  for (const guard of [
    "github.repository == 'tutur3u/platform'",
    "github.ref == 'refs/heads/main'",
    'github.run_attempt == 1',
  ])
    assert.ok(job.if.includes(guard), guard);
  assert.equal(job.environment, 'supabase-production-migrations');
  assert.equal(job['runs-on'], 'ubuntu-24.04');
  assert.equal(job.permissions, undefined);
  assert.equal(job.env, undefined);
  assert.equal(workflow.env, undefined);
  for (const { uses } of job.steps.filter((step) => step.uses))
    assert.match(uses, /^(?:\.\/|[\w.-]+\/[\w.-]+@[0-9a-f]{40}$)/u);
  const checkout = job.steps.find(({ uses }) => /checkout/u.test(uses ?? ''));
  assert.equal(checkout.with['persist-credentials'], false);
  assert.equal(checkout.with.ref, '${{ github.sha }}');
  const holders = job.steps.filter((step) =>
    JSON.stringify(step).includes('secrets.CREDITS_HYPERDRIVE_API_TOKEN')
  );
  assert.equal(holders.length, 1);
  assert.match(holders[0].run, /set \+x\nnode scripts\/ci\/credits-reader-/u);
  // Inputs reach the shell through the environment only.
  for (const step of job.steps) assert.doesNotMatch(step.run ?? '', /\$\{\{/u);
});

test('neither the job nor its script can weaken TLS or keep the password', () => {
  for (const file of [SCRIPT, WORKFLOW]) {
    const source = readFileSync(join(repoRoot, file), 'utf8');
    assert.doesNotMatch(
      source,
      /rejectUnauthorized|NODE_TLS|--insecure|sslmode[=:] ?'?(?:require|disable|prefer|allow|verify-ca)/u,
      file
    );
    assert.doesNotMatch(
      source,
      /upload-artifact|GITHUB_OUTPUT|GITHUB_ENV|writeFileSync|gh secret/u,
      file
    );
  }
});
