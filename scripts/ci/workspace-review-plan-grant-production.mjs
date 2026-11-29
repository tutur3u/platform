import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SUPABASE_PROJECT_REF } from './shared-secret-targets.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ackId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const utc = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?Z$/;
const productionUrl = `https://${SUPABASE_PROJECT_REF}.supabase.co`;

class GrantError extends Error {}

function requireMatch(value, pattern, field) {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new GrantError(`Invalid ${field}.`);
  }
  return value;
}

function utcTimestamp(value) {
  const match = typeof value === 'string' && utc.exec(value);
  if (!match) return null;
  const [, seconds, fraction = ''] = match;
  const date = new Date(`${seconds}Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 19) !== seconds
  ) {
    return null;
  }
  return `${seconds}.${fraction.padEnd(6, '0')}Z`;
}

export function validate(inputs, dryRun, now = new Date()) {
  const payload = {
    p_actor_id: requireMatch(inputs.actor_id, uuid, 'actor_id').toLowerCase(),
    p_ws_id: requireMatch(inputs.ws_id, uuid, 'ws_id').toLowerCase(),
    p_grant_id: requireMatch(inputs.grant_id, uuid, 'grant_id').toLowerCase(),
    p_tier: inputs.tier,
    p_reason: typeof inputs.reason === 'string' ? inputs.reason.trim() : '',
    p_expires_at: utcTimestamp(inputs.expires_at),
  };
  if (!['PLUS', 'PRO'].includes(payload.p_tier))
    throw new GrantError('Invalid tier.');
  if (
    !payload.p_reason ||
    payload.p_reason.includes('\0') ||
    [...payload.p_reason].length > 500
  ) {
    throw new GrantError('Invalid reason.');
  }
  if (
    !payload.p_expires_at ||
    payload.p_expires_at <= utcTimestamp(now.toISOString())
  ) {
    throw new GrantError('Expiry must be a future ISO-8601 UTC timestamp.');
  }
  if (dryRun !== 'true' && dryRun !== 'false')
    throw new GrantError('Invalid dry_run.');
  return {
    payload,
    dryRun: dryRun === 'true',
    irisAck: requireMatch(inputs.iris_ack_id, ackId, 'iris_ack_id'),
    securityAck: requireMatch(
      inputs.security_desk_ack_id,
      ackId,
      'security_desk_ack_id'
    ),
  };
}

export function runGrant({ payload, dryRun }, request) {
  const { p_grant_id, p_ws_id, p_actor_id, p_tier, p_reason, p_expires_at } =
    payload;
  // Use database time for the active predicate and check grant IDs across all workspaces.
  const query = new URLSearchParams({
    select: 'id,ws_id,created_by,tier,reason,expires_at,revoked_at',
    or: `(id.eq.${p_grant_id},and(ws_id.eq.${p_ws_id},revoked_at.is.null,expires_at.gt.now))`,
    limit: '2',
  });
  const rows = request(`/workspace_review_plan_grants?${query}`, 'private');
  if (!Array.isArray(rows))
    throw new GrantError('Unexpected grant preflight response.');
  const [row] = rows;
  const exactMatch =
    rows.length === 1 &&
    row?.id === p_grant_id &&
    row.ws_id === p_ws_id &&
    row.created_by === p_actor_id &&
    row.tier === p_tier &&
    row.reason === p_reason &&
    row.revoked_at === null &&
    typeof row.expires_at === 'string' &&
    utcTimestamp(row.expires_at.replace(/\+00:00$/, 'Z')) === p_expires_at;
  if (rows.length && !exactMatch) {
    throw new GrantError(
      'Conflicting active workspace grant or reused grant ID.'
    );
  }
  if (dryRun)
    return exactMatch
      ? 'Dry run: matching grant exists'
      : 'Dry run: grant ID and workspace clear';

  try {
    const id = request(
      '/rpc/create_workspace_review_plan_grant',
      'public',
      payload
    );
    if (id !== p_grant_id) throw new Error();
    const tier = request('/rpc/_resolve_workspace_tier', 'public', { p_ws_id });
    if (tier !== p_tier) throw new Error();
  } catch {
    throw new GrantError(
      'Grant or tier verification unconfirmed. Reconcile this grant ID before retrying.'
    );
  }
  return exactMatch
    ? 'Existing grant and effective tier verified'
    : 'Grant created and effective tier verified';
}

function requestWithCurl(config, path, profile, payload) {
  const response = spawnSync(
    'curl',
    [
      '--disable',
      '--config',
      config,
      '--silent',
      '--globoff',
      '--proto',
      '=https',
      '--connect-timeout',
      '5',
      '--max-time',
      '20',
      '--max-filesize',
      '65536',
      '--write-out',
      '\n%{http_code}',
      '--header',
      `Accept-Profile: ${profile}`,
      ...(payload
        ? [
            '--request',
            'POST',
            '--header',
            'Content-Profile: public',
            '--header',
            'Content-Type: application/json',
            '--header',
            'Accept: application/json',
            '--data-binary',
            '@-',
          ]
        : []),
      '--url',
      `${productionUrl}/rest/v1${path}`,
    ],
    {
      encoding: 'utf8',
      input: payload && JSON.stringify(payload),
      maxBuffer: 65_536,
    }
  );
  if (response.status !== 0 || !response.stdout.endsWith('\n200')) {
    throw new GrantError('Supabase request failed.');
  }
  try {
    return JSON.parse(response.stdout.slice(0, -4));
  } catch {
    throw new GrantError('Unexpected Supabase response.');
  }
}

function main(env) {
  const { inputs } = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const dispatch = validate(inputs, env.DRY_RUN);
  if (env.PRODUCTION_SUPABASE_URL?.replace(/\/$/, '') !== productionUrl) {
    throw new GrantError('Production Supabase origin does not match.');
  }
  const key = env.PRODUCTION_SUPABASE_SECRET_KEY;
  // Restrict the config value to opaque secret keys and legacy service JWT syntax.
  const legacy = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
  if (!key || !(/^sb_secret_[A-Za-z0-9_-]+$/.test(key) || legacy.test(key))) {
    throw new GrantError('Missing or invalid Supabase secret key.');
  }
  console.log(`::add-mask::${key}`);
  delete env.PRODUCTION_SUPABASE_SECRET_KEY;
  process.umask(0o077);
  const dir = mkdtempSync(join(tmpdir(), 'workspace-review-plan-grant-'));
  const config = join(dir, 'curl.conf');
  try {
    const bearer = legacy.test(key)
      ? `header = "Authorization: Bearer ${key}"\n`
      : '';
    writeFileSync(config, `header = "apikey: ${key}"\n${bearer}`, {
      mode: 0o600,
    });
    const { payload, irisAck, securityAck } = dispatch;
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      [
        '### Production workspace review plan grant',
        `- Workspace: \`${payload.p_ws_id}\``,
        `- Grant: \`${payload.p_grant_id}\``,
        `- Root administrator: \`${payload.p_actor_id}\``,
        `- Requested tier and expiry: ${payload.p_tier} until ${payload.p_expires_at}`,
        `- Iris approval record: \`${irisAck}\``,
        `- Security Desk approval record: \`${securityAck}\``,
        `- Mode: ${dispatch.dryRun ? 'Dry run' : 'Apply'}`,
        '',
      ].join('\n')
    );
    const result = runGrant(dispatch, (path, profile, payload) =>
      requestWithCurl(config, path, profile, payload)
    );
    appendFileSync(env.GITHUB_STEP_SUMMARY, `- Result: ${result}\n`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main(process.env);
  } catch (error) {
    // Only deliberately sanitized messages may reach workflow logs.
    console.error(
      error instanceof GrantError
        ? error.message
        : 'Grant workflow failed. Inspect the dispatch and reconcile before retrying.'
    );
    process.exitCode = 1;
  }
}
