import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MESSAGE, TAG, TRIGGER } from './wave1-native-candidate.mjs';
import { oldId, setup, sha } from './wave1-native-production-test-helper.mjs';

export const activeSha = 'e'.repeat(40);
export const priorSha = 'f'.repeat(40);
export const digestHex = 'c'.repeat(64);
export const orphanId = 'd3333333-3333-3333-3333-333333333333';
export const foreignId = 'f4444444-4444-4444-4444-444444444444';

export function baseResources() {
  return {
    bindings: [
      { name: 'ASSETS', type: 'assets' },
      {
        name: 'TUTURUUU_SERVICE_NAME',
        type: 'plain_text',
        text: 'tuturuuu-mail',
      },
      {
        name: 'ABUSE_GUARD',
        type: 'service',
        service: 'tuturuuu-abuse-guard',
        entrypoint: 'AbuseGuardEntrypoint',
      },
      { name: 'SUPABASE_SECRET_KEY', type: 'secret_text' },
    ],
    script: {
      etag: 'etag-active',
      handlers: ['fetch'],
      last_deployed_from: 'api',
    },
    script_runtime: {
      compatibility_date: '2026-10-19',
      compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
      usage_model: 'standard',
      limits: {},
    },
  };
}

export function mailConfigFixture() {
  return {
    assets: { binding: 'ASSETS' },
    compatibility_date: '2026-10-19',
    compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
    services: [
      {
        binding: 'ABUSE_GUARD',
        service: 'tuturuuu-abuse-guard',
        entrypoint: 'AbuseGuardEntrypoint',
      },
    ],
    secrets: {
      required: [
        'NEXT_PUBLIC_SUPABASE_URL',
        'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
        'SUPABASE_SECRET_KEY',
        'TUTURUUU_APP_COORDINATION_SECRET',
        'MAIL_CONNECTED_ACCOUNTS_KEY',
        'MAIL_R2_ACCOUNT_ID',
        'MAIL_R2_ACCESS_KEY_ID',
        'MAIL_R2_SECRET_ACCESS_KEY',
        'MAIL_CLOUDFLARE_ACCOUNT_ID',
        'MAIL_CLOUDFLARE_API_TOKEN',
        'MAIL_CLOUDFLARE_INGEST_SECRET',
      ],
    },
    vars: {
      ABUSE_GUARD_FAMILIES: 'proxy',
      TUTURUUU_SERVICE_NAME: 'tuturuuu-mail',
      NEXT_PUBLIC_APP_URL: 'https://mail.tuturuuu.com',
      NEXT_PUBLIC_MAIL_APP_URL: 'https://mail.tuturuuu.com',
      NEXT_PUBLIC_WEB_APP_URL: 'https://tuturuuu.com',
      MAIL_R2_BUCKET_NAME: 'tuturuuu-mail',
      TTR_ONE_ORIGIN_MAIL: 'shadow',
      TTR_ONE_ORIGIN_MAIL_REDIRECT_STATUS: '301',
      TUTURUUU_NOINDEX: '0',
    },
  };
}

export function mailPreAbuseGuardResources() {
  const cfg = mailConfigFixture();
  const legacyVars = Object.entries(cfg.vars)
    .filter(
      ([name]) =>
        name !== 'ABUSE_GUARD_FAMILIES' && name !== 'TUTURUUU_SERVICE_NAME'
    )
    .map(([name, text]) => ({ name, type: 'plain_text', text }));
  const secrets = [...cfg.secrets.required, 'AWS_ACCESS_KEY_ID'].map(
    (name) => ({ name, type: 'secret_text' })
  );
  return {
    bindings: [{ name: 'ASSETS', type: 'assets' }, ...legacyVars, ...secrets],
    script: {
      etag: 'etag-active-4fdf',
      handlers: ['fetch'],
      last_deployed_from: 'api',
    },
    script_runtime: {
      compatibility_date: '2026-10-19',
      compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
      usage_model: 'standard',
      limits: {},
    },
  };
}

export function mailPostAbuseGuardResources({ serviceEnvironment } = {}) {
  const resources = structuredClone(mailPreAbuseGuardResources());
  resources.bindings.push(
    { name: 'ABUSE_GUARD_FAMILIES', type: 'plain_text', text: 'proxy' },
    {
      name: 'TUTURUUU_SERVICE_NAME',
      type: 'plain_text',
      text: 'tuturuuu-mail',
    },
    {
      name: 'ABUSE_GUARD',
      type: 'service',
      service: 'tuturuuu-abuse-guard',
      entrypoint: 'AbuseGuardEntrypoint',
      ...(serviceEnvironment !== undefined
        ? { environment: serviceEnvironment }
        : {}),
    }
  );
  resources.script.etag = 'etag-candidate-804f';
  resources.script.last_deployed_from = 'cli';
  return resources;
}

export function makeActiveVersion(overrides = {}) {
  return {
    id: oldId,
    number: 10,
    annotations: { [MESSAGE]: activeSha },
    resources: baseResources(),
    ...overrides,
  };
}

export function makeCandidateVersion(overrides = {}) {
  const resources = structuredClone(baseResources());
  resources.script.etag = 'etag-candidate';
  resources.script.last_deployed_from = 'cli';
  return {
    id: orphanId,
    number: 11,
    annotations: {
      [MESSAGE]: sha,
      [TAG]: digestHex,
      [TRIGGER]: 'version_upload',
    },
    resources,
    ...overrides,
  };
}

export function makeRestoredReceipt(overrides = {}) {
  return {
    schema: 1,
    app: 'mail',
    worker: 'tuturuuu-mail',
    sha,
    digest: digestHex,
    versionId: orphanId,
    state: 'rolled-back',
    runId: '123',
    runAttempt: '1',
    servingSha: activeSha,
    rollback: {
      id: 'a0000000-0000-0000-0000-000000000001',
      versions: [{ version_id: oldId, percentage: 100 }],
    },
    moduleCompare: {
      uploaded: 94,
      expected: 94,
      onlySealed: [],
      onlyUploaded: [],
      duplicates: [],
      state: 'match',
    },
    ...overrides,
  };
}

export function zipReceipt(app, receipt) {
  return execFileSync('python3', [
    '-I',
    '-c',
    `import io,sys,zipfile
b=io.BytesIO()
with zipfile.ZipFile(b,'w') as z:z.writestr(${JSON.stringify(`${app}-production-publication.json`)},${JSON.stringify(JSON.stringify(receipt))})
sys.stdout.buffer.write(b.getvalue())`,
  ]);
}

export function safeCandidateInput(overrides = {}) {
  return {
    deployments: [{ versions: [{ version_id: oldId, percentage: 100 }] }],
    observedVersions: [makeCandidateVersion(), makeActiveVersion()],
    matches: [orphanId],
    sha,
    digest: digestHex,
    app: 'mail',
    worker: 'tuturuuu-mail',
    rollback: { versions: [{ version_id: oldId, percentage: 100 }] },
    restoredContext: {
      receipt: makeRestoredReceipt(),
      run: { id: 123, head_sha: sha },
      job: { run_attempt: 1 },
    },
    activeSha,
    ...overrides,
  };
}

export function setupWithRolledBackCandidate(
  t,
  {
    app = 'mail',
    sameSha = true,
    activeResources: activeOverride,
    candidateResources: candidateOverride,
    mutateCandidate,
    mutateReceipt,
    projectReceipt = (record) => record,
  } = {}
) {
  const p = setup(t, { app });
  const sealed = JSON.parse(
    readFileSync(join(p.appRoot, 'wave1-artifact.json'), 'utf8')
  );
  const candidateSha = sameSha ? sha : priorSha;
  const candidateDigest = sameSha ? p.digest : 'd'.repeat(64);
  const receiptObj = makeRestoredReceipt({
    app,
    worker: sealed.profile.name,
    sha: candidateSha,
    digest: candidateDigest,
    versionId: orphanId,
    runId: sameSha ? '123' : '122',
    runAttempt: '1',
  });
  if (mutateReceipt) mutateReceipt(receiptObj);
  const archive = zipReceipt(app, projectReceipt(receiptObj));
  const activeResources = activeOverride
    ? structuredClone(activeOverride)
    : baseResources();
  const candidateResources = candidateOverride
    ? structuredClone(candidateOverride)
    : structuredClone(activeResources);
  candidateResources.script.etag = 'etag-orphan';
  const candidateObj = {
    id: orphanId,
    number: 11,
    annotations: {
      [MESSAGE]: candidateSha,
      [TAG]: candidateDigest,
      [TRIGGER]: 'version_upload',
    },
    resources: candidateResources,
  };
  if (mutateCandidate) mutateCandidate(candidateObj);
  p.state.ids = [orphanId, oldId];
  p.state.active = oldId;
  p.env.GITHUB_RUN_ATTEMPT = sameSha ? '2' : '1';
  if (!sameSha) p.state.prior = true;
  const origFetcher = p.fetcher;
  const customFetcher = async (url, options) => {
    if (url.startsWith('https://api.github.com/')) {
      if (url.includes('/artifacts?')) {
        const expectedName = `wave1-${app}-production-publication-${candidateSha}-${receiptObj.runId}-${receiptObj.runAttempt}`;
        return Response.json({
          total_count: 1,
          artifacts: [{ id: 77, name: expectedName, expired: false }],
        });
      }
      if (url.endsWith('/artifacts/77/zip')) {
        return new Response(null, {
          status: 302,
          headers: {
            location: 'https://fixture.blob.core.windows.net/receipt.zip',
          },
        });
      }
      if (!sameSha && url.includes('/runs?')) {
        return Response.json({
          total_count: 2,
          workflow_runs: [
            {
              id: 123,
              head_sha: sha,
              head_branch: 'production',
              run_attempt: 1,
            },
            {
              id: 122,
              head_sha: priorSha,
              head_branch: 'production',
              run_attempt: 1,
            },
          ],
        });
      }
    }
    if (url === 'https://fixture.blob.core.windows.net/receipt.zip') {
      return new Response(archive, { status: 200 });
    }
    if (url.endsWith(`/versions/${orphanId}`)) {
      return Response.json({ success: true, result: candidateObj });
    }
    if (url.endsWith(`/versions/${oldId}`)) {
      return Response.json({
        success: true,
        result: {
          id: oldId,
          number: 10,
          annotations: { [MESSAGE]: activeSha },
          resources: activeResources,
        },
      });
    }
    return origFetcher(url, options);
  };
  return { p, customFetcher };
}
