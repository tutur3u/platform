import { beforeAll, describe, expect, it } from 'vitest';
import {
  authorizeForEnvironment,
  type GithubClaims,
  githubKeySource,
  verifyGithubToken,
} from './oidc';
import { findProject } from './projects';
import { AUDIENCE, githubSigner, REPOSITORY_ID } from './test-support';

let signer: Awaited<ReturnType<typeof githubSigner>>;
beforeAll(async () => {
  signer = await githubSigner();
});

const verify = (token: string) =>
  verifyGithubToken(token, {
    audience: AUDIENCE,
    repositoryId: REPOSITORY_ID,
    keys: async (kid) => (kid === signer.jwk.kid ? signer.jwk : null),
    nowSeconds: Math.floor(Date.now() / 1000),
  });

describe('GitHub OIDC verification', () => {
  it('accepts a correctly signed token', async () => {
    const result = await verify(await signer.sign());
    expect(result).toMatchObject({
      ok: true,
      claims: { run_id: '1000', ref: 'refs/heads/production' },
    });
  });

  it.each([
    ['BAD_AUDIENCE', { aud: 'sts.amazonaws.com' }],
    ['BAD_ISSUER', { iss: 'https://example.com' }],
    ['EXPIRED', { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ['NOT_YET_VALID', { nbf: Math.floor(Date.now() / 1000) + 3600 }],
    ['BAD_REPOSITORY', { repository_id: '1' }],
    ['BAD_EVENT', { event_name: 'pull_request' }],
    ['BAD_EVENT', { event_name: 'pull_request_target' }],
    ['MALFORMED', { run_id: 'not-a-number' }],
  ])('rejects %s', async (reason, claims) => {
    expect(await verify(await signer.sign(claims))).toEqual({
      ok: false,
      reason,
    });
  });

  it('rejects unsigned, re-signed and tampered tokens', async () => {
    const token = await signer.sign();
    const [header, payload, signature] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload!, 'base64url').toString()),
        ref: 'refs/heads/attacker',
      })
    ).toString('base64url');
    expect(await verify(`${header}.${forged}.${signature}`)).toEqual({
      ok: false,
      reason: 'BAD_SIGNATURE',
    });
    expect(
      await verify(await signer.sign({}, { alg: 'none', kid: 'test-key' }))
    ).toEqual({ ok: false, reason: 'UNSUPPORTED_ALG' });
    const other = await githubSigner('other-key');
    expect(
      await verify(await other.sign({}, { alg: 'RS256', kid: 'other-key' }))
    ).toEqual({ ok: false, reason: 'UNKNOWN_KEY' });
    expect(await verify('not.a.jwt.at.all')).toEqual({
      ok: false,
      reason: 'MALFORMED',
    });
  });

  it('refetches signing keys at most once a minute', async () => {
    let now = 0;
    let fetches = 0;
    const keys = githubKeySource(
      async () => {
        fetches += 1;
        return { keys: [signer.jwk] };
      },
      () => now
    );
    expect(await keys('test-key')).toEqual(signer.jwk);
    expect(await keys('forged-1')).toBeNull();
    expect(await keys('forged-2')).toBeNull();
    expect(fetches).toBe(1);
    now = 61_000;
    expect(await keys('forged-3')).toBeNull();
    expect(fetches).toBe(2);
  });

  it('keeps cached keys when a refetch fails', async () => {
    let now = 0;
    let fail = false;
    const keys = githubKeySource(
      async () => {
        if (fail) throw new Error('offline');
        return { keys: [signer.jwk] };
      },
      () => now
    );
    await keys('test-key');
    fail = true;
    now = 11 * 60_000;
    expect(await keys('test-key')).toEqual(signer.jwk);
  });
});

describe('environment authorization', () => {
  const calendar = findProject('calendar')!;
  const meet = findProject('meet')!;
  const base: GithubClaims = {
    repository: 'tutur3u/platform',
    repository_id: REPOSITORY_ID,
    ref: 'refs/heads/production',
    sha: 'a'.repeat(40),
    run_id: '1',
    run_attempt: '1',
    event_name: 'push',
    job_workflow_ref:
      'tutur3u/platform/.github/workflows/meet-cloudflare.yaml@refs/heads/production',
    workflow_ref:
      'tutur3u/platform/.github/workflows/meet-cloudflare.yaml@refs/heads/production',
    actor: 'bot',
  };

  it('admits the database only from its first manual main dispatch', () => {
    const database = findProject('database')!;
    const workflow =
      'tutur3u/platform/.github/workflows/supabase-production.yaml@refs/heads/main';
    const claims = {
      ...base,
      ref: 'refs/heads/main',
      event_name: 'workflow_dispatch',
      environment: 'supabase-production-migrations',
      workflow_ref: workflow,
      job_workflow_ref: workflow,
    };
    const authorize = (changes: Partial<GithubClaims>) =>
      authorizeForEnvironment(
        { ...claims, ...changes },
        database,
        'production'
      );
    expect(authorize({})).toBeNull();
    const tag = 'tags/release/database/aaaaaaaaaaaa';
    const production = workflow.replace('heads/main', 'heads/production');
    for (const change of [
      { event_name: 'workflow_run' },
      { run_attempt: '2' },
      { sha: 'a'.repeat(39) },
      {
        ref: 'refs/tags/release/database/aaaaaaaaaaaa',
        workflow_ref: workflow.replace('heads/main', tag),
        job_workflow_ref: workflow.replace('heads/main', tag),
      },
      { event_name: 'push' },
      { environment: '' },
      { environment: undefined },
      { environment: 'supabase-staging-migrations' },
      { workflow_ref: '' },
      { job_workflow_ref: '' },
      {
        workflow_ref:
          'tutur3u/platform/.github/workflows/supabase-staging.yaml@refs/heads/main',
      },
      { ref: 'refs/heads/production' },
      {
        ref: 'refs/heads/production',
        event_name: 'push',
        workflow_ref: production,
        job_workflow_ref: production,
      },
      { repository: 'other/platform' },
    ])
      expect(authorize(change), JSON.stringify(change)).not.toBeNull();
    for (const other of ['preview', 'staging'] as const)
      expect(authorizeForEnvironment(claims, database, other)).not.toBeNull();
  });

  it('binds Discord Modal to its protected main producer', () => {
    const workflow =
      'tutur3u/platform/.github/workflows/discord-modal-deploy.yml@refs/heads/main';
    const claims = {
      ...base,
      ref: 'refs/heads/main',
      event_name: 'workflow_run',
      environment: 'discord-production',
      workflow_ref: workflow,
      job_workflow_ref: workflow,
    };
    const authorize = (changes: Partial<GithubClaims>) =>
      authorizeForEnvironment(
        { ...claims, ...changes },
        findProject('discord-modal')!,
        'production'
      );
    expect(authorize({})).toBeNull();
    expect(authorize({ event_name: 'workflow_dispatch' })).toBeNull();
    for (const change of [
      { environment: '' },
      { workflow_ref: '' },
      { job_workflow_ref: '' },
      { ref: 'refs/heads/production' },
      { event_name: 'push' },
      { repository: 'other/platform' },
    ])
      expect(authorize(change)).not.toBeNull();
    expect(
      authorizeForEnvironment(
        claims,
        findProject('desktop-beta')!,
        'production'
      )
    ).not.toBeNull();
  });

  it('admits store releases only from a main dispatch in mobile-store-beta', () => {
    const workflow =
      'tutur3u/platform/.github/workflows/mobile-deploy-stores.yaml@refs/heads/main';
    const claims = {
      ...base,
      ref: 'refs/heads/main',
      event_name: 'workflow_dispatch',
      environment: 'mobile-store-beta',
      workflow_ref: workflow,
      job_workflow_ref: workflow,
    };
    for (const id of ['mobile-android', 'mobile-ios', 'mobile-macos']) {
      const store = findProject(id)!;
      const authorize = (changes: Partial<GithubClaims>) =>
        authorizeForEnvironment({ ...claims, ...changes }, store, 'production');
      expect(authorize({})).toBeNull();
      const production = workflow.replace('heads/main', 'heads/production');
      expect(
        authorize({
          ref: 'refs/heads/production',
          workflow_ref: production,
          job_workflow_ref: production,
        })
      ).toBe('BAD_REF');
      for (const event_name of ['push', 'schedule'])
        expect(authorize({ event_name })).toBe('BAD_REF');
      for (const environment of ['production', undefined])
        expect(authorize({ environment })).toBe('BAD_WORKFLOW');
      expect(authorize({ repository: 'other/platform' })).toBe(
        'BAD_REPOSITORY'
      );
    }
  });

  it('requires both desktop refs on a protected main dispatch', () => {
    const desktop = findProject('desktop-beta')!;
    const workflow =
      'tutur3u/platform/.github/workflows/desktop-beta.yaml@refs/heads/main';
    const claims = {
      ...base,
      ref: 'refs/heads/main',
      event_name: 'workflow_dispatch',
      environment: 'desktop-beta',
      workflow_ref: workflow,
      job_workflow_ref: workflow,
    };
    const authorize = (changes: Partial<GithubClaims>) =>
      authorizeForEnvironment({ ...claims, ...changes }, desktop, 'production');
    expect(authorize({})).toBeNull();
    expect(authorize({ repository: 'other/platform' })).toBe('BAD_REPOSITORY');
    const production = workflow.replace('heads/main', 'heads/production');
    expect(
      authorize({
        ref: 'refs/heads/production',
        workflow_ref: production,
        job_workflow_ref: production,
      })
    ).toBe('BAD_REF');
    for (const event_name of ['push', 'schedule'])
      expect(authorize({ event_name })).toBe('BAD_REF');
    for (const change of [
      { environment: 'mobile-store-beta' },
      { environment: undefined },
      { workflow_ref: base.workflow_ref },
      { job_workflow_ref: base.job_workflow_ref },
      { job_workflow_ref: '' },
    ])
      expect(authorize(change)).toBe('BAD_WORKFLOW');
    for (const other of ['preview', 'staging'] as const)
      expect(authorizeForEnvironment(claims, desktop, other)).toBe('BAD_REF');
  });

  it('requires the catalog workflow at the protected ref', () => {
    expect(authorizeForEnvironment(base, meet, 'production')).toBeNull();
    expect(authorizeForEnvironment(base, meet, 'staging')).toBe('BAD_REF');
    expect(authorizeForEnvironment(base, calendar, 'production')).toBe(
      'BAD_WORKFLOW'
    );
    expect(
      authorizeForEnvironment(
        {
          ...base,
          job_workflow_ref:
            'tutur3u/platform/.github/workflows/meet-cloudflare.yaml@refs/heads/feature',
        },
        meet,
        'production'
      )
    ).toBe('BAD_WORKFLOW');
  });

  it('admits Worlds releases only from a main dispatch in worlds-production', () => {
    const worlds = findProject('worlds')!;
    const workflow =
      'tutur3u/platform/.github/workflows/worlds-cloudflare.yaml@refs/heads/main';
    const claims = {
      ...base,
      ref: 'refs/heads/main',
      event_name: 'workflow_dispatch',
      environment: 'worlds-production',
      workflow_ref: workflow,
      job_workflow_ref: workflow,
    };
    const authorize = (changes: Partial<GithubClaims>) =>
      authorizeForEnvironment({ ...claims, ...changes }, worlds, 'production');
    expect(authorize({})).toBeNull();
    const production = workflow.replace('heads/main', 'heads/production');
    expect(
      authorize({
        ref: 'refs/heads/production',
        workflow_ref: production,
        job_workflow_ref: production,
      })
    ).toBe('BAD_REF');
    for (const event_name of ['push', 'schedule'])
      expect(authorize({ event_name })).toBe('BAD_REF');
    for (const environment of ['production', 'colab-production', undefined])
      expect(authorize({ environment })).toBe('BAD_WORKFLOW');
    const other = workflow.replace('worlds-cloudflare', 'vercel-production');
    expect(authorize({ workflow_ref: other, job_workflow_ref: other })).toBe(
      'BAD_WORKFLOW'
    );
    expect(authorize({ repository: 'other/platform' })).toBe('BAD_REPOSITORY');
  });

  it('rejects previews: no workflow reports one', () => {
    const preview = {
      ...base,
      ref: 'refs/heads/main',
      event_name: 'workflow_dispatch',
      job_workflow_ref:
        'tutur3u/platform/.github/workflows/vercel-preview-calendar.yaml@refs/heads/main',
    };
    expect(authorizeForEnvironment(preview, calendar, 'preview')).toBe(
      'BAD_WORKFLOW'
    );
    expect(authorizeForEnvironment(preview, calendar, 'staging')).toBe(
      'BAD_WORKFLOW'
    );
  });

  it('binds the shared staging publisher to its calling app workflow', () => {
    const staging = (caller: string) => ({
      ...base,
      ref: 'refs/heads/main',
      job_workflow_ref:
        'tutur3u/platform/.github/workflows/wave1-native-publish.yaml@refs/heads/main',
      workflow_ref: `tutur3u/platform/.github/workflows/${caller}@refs/heads/main`,
    });
    expect(
      authorizeForEnvironment(
        staging('calendar-cloudflare.yaml'),
        calendar,
        'staging'
      )
    ).toBeNull();
    // A publisher run started for another app cannot report for calendar.
    expect(
      authorizeForEnvironment(
        staging('mail-cloudflare.yaml'),
        calendar,
        'staging'
      )
    ).toBe('BAD_WORKFLOW');
    expect(
      authorizeForEnvironment(
        staging('calendar-cloudflare.yaml'),
        findProject('mail')!,
        'staging'
      )
    ).toBe('BAD_WORKFLOW');
  });
});

it('admits Mastermind and Web OpenNext main releases only in their environment', async () => {
  for (const [id, file, environment] of [
    ['mastermind', 'mastermind-cloudflare.yaml', 'mastermind-production'],
    ['gateway', 'web-opennext.yaml', 'colab-production'],
    ['web-public-docs', 'web-opennext.yaml', 'colab-production'],
    ['web-api-auth', 'web-opennext.yaml', 'colab-production'],
  ] as const) {
    const project = findProject(id);
    if (!project) throw new Error(`missing project ${id}`);
    const workflow = `tutur3u/platform/.github/workflows/${file}@refs/heads/main`;
    const result = await verify(
      await signer.sign({
        ref: 'refs/heads/main',
        job_workflow_ref: workflow,
        workflow_ref: workflow,
        event_name: 'workflow_dispatch',
        environment,
      })
    );
    if (!result.ok) throw new Error(result.reason);
    const { claims } = result;
    expect(
      authorizeForEnvironment(claims, project, 'production'),
      id
    ).toBeNull();
    expect(
      authorizeForEnvironment(
        { ...claims, environment: 'tasks-production' },
        project,
        'production'
      ),
      id
    ).toBe('BAD_WORKFLOW');
    expect(
      authorizeForEnvironment(
        { ...claims, environment: undefined },
        project,
        'production'
      ),
      id
    ).toBe('BAD_WORKFLOW');
    expect(
      authorizeForEnvironment(
        { ...claims, event_name: 'push' },
        project,
        'production'
      ),
      id
    ).toBe('BAD_REF');
    expect(authorizeForEnvironment(claims, project, 'staging'), id).toBe(
      'BAD_WORKFLOW'
    );
    // Another workflow can run in the same environment, as Colab does in
    // colab-production, so both workflow claims have to match as well.
    const other = workflow.replace(file, 'colab-cloudflare.yaml');
    for (const refs of [
      { job_workflow_ref: other, workflow_ref: other },
      { workflow_ref: other },
      { job_workflow_ref: other },
    ]) {
      expect(
        authorizeForEnvironment({ ...claims, ...refs }, project, 'production'),
        `${id} ${Object.keys(refs).join(' ')}`
      ).toBe('BAD_WORKFLOW');
    }
  }
});

it('binds the satellite lease to the dispatch and app environment', async () => {
  const workflow =
    'tutur3u/platform/.github/workflows/satellite-workers-production.yaml@refs/heads/production';
  const result = await verify(
    await signer.sign({
      job_workflow_ref: workflow,
      workflow_ref: workflow,
      event_name: 'workflow_dispatch',
      environment: 'satellite-chat-production',
    })
  );
  if (!result.ok) throw new Error(result.reason);
  const { claims } = result;
  const mainWorkflow = workflow.replace(/production$/u, 'main');
  const mainClaims = {
    ...claims,
    ref: 'refs/heads/main',
    job_workflow_ref: mainWorkflow,
    workflow_ref: mainWorkflow,
  };
  expect(
    authorizeForEnvironment(mainClaims, findProject('chat')!, 'production')
  ).toBeNull();
  expect(
    authorizeForEnvironment(mainClaims, findProject('pay')!, 'production')
  ).toBe('BAD_WORKFLOW');
  expect(
    authorizeForEnvironment(
      { ...mainClaims, event_name: 'push' },
      findProject('chat')!,
      'production'
    )
  ).toBe('BAD_REF');
  expect(
    authorizeForEnvironment(claims, findProject('chat')!, 'production')
  ).toBeNull();
  expect(
    authorizeForEnvironment(claims, findProject('pay')!, 'production')
  ).toBe('BAD_WORKFLOW');
  expect(
    authorizeForEnvironment(
      { ...claims, environment: undefined },
      findProject('chat')!,
      'production'
    )
  ).toBe('BAD_WORKFLOW');
  expect(
    authorizeForEnvironment(
      { ...claims, event_name: 'push' },
      findProject('chat')!,
      'production'
    )
  ).toBe('BAD_WORKFLOW');
});

it('binds a Wave 1 main dispatch lease to its protected app environment', async () => {
  const workflow =
    'tutur3u/platform/.github/workflows/wave1-native-production.yaml@refs/heads/main';
  const result = await verify(
    await signer.sign({
      ref: 'refs/heads/main',
      job_workflow_ref: workflow,
      workflow_ref: workflow,
      event_name: 'workflow_dispatch',
      environment: 'wave1-calendar-production',
    })
  );
  if (!result.ok) throw new Error(result.reason);
  expect(
    authorizeForEnvironment(
      result.claims,
      findProject('calendar')!,
      'production'
    )
  ).toBeNull();
  expect(
    authorizeForEnvironment(result.claims, findProject('mail')!, 'production')
  ).toBe('BAD_WORKFLOW');
  expect(
    authorizeForEnvironment(
      { ...result.claims, environment: undefined },
      findProject('calendar')!,
      'production'
    )
  ).toBe('BAD_WORKFLOW');
});

it('admits wave-1 production only from the main release dispatch', async () => {
  const at = (ref: string) =>
    `tutur3u/platform/.github/workflows/wave1-native-production.yaml@${ref}`;
  const claimsFor = async (fields: Record<string, unknown>) => {
    const result = await verify(await signer.sign(fields));
    if (!result.ok) throw new Error(result.reason);
    return result.claims;
  };
  for (const app of ['apps', 'calendar', 'mail', 'finance', 'drive']) {
    const project = findProject(app)!;
    const dispatch = await claimsFor({
      ref: 'refs/heads/main',
      job_workflow_ref: at('refs/heads/main'),
      workflow_ref: at('refs/heads/main'),
      event_name: 'workflow_dispatch',
      environment: `wave1-${app}-production`,
    });
    expect(authorizeForEnvironment(dispatch, project, 'production')).toBeNull();
    expect(
      authorizeForEnvironment(
        { ...dispatch, environment: undefined },
        project,
        'production'
      )
    ).toBe('BAD_WORKFLOW');
    // The planner caller on the production branch reports for no wave-1 app.
    const planner = await claimsFor({
      ref: 'refs/heads/production',
      job_workflow_ref: at('refs/heads/production'),
      workflow_ref:
        'tutur3u/platform/.github/workflows/vercel-production.yaml@refs/heads/production',
      event_name: 'push',
      environment: `wave1-${app}-production`,
    });
    expect(authorizeForEnvironment(planner, project, 'production')).toBe(
      project.mainDispatchOnly ? 'BAD_REF' : 'BAD_WORKFLOW'
    );
  }
  expect(findProject('finance')!.mainDispatchOnly).toBe(true);
  expect(findProject('drive')!.mainDispatchOnly).toBe(true);
});

it('accepts refs/tags/release/<app>/<sha12> only for that exact project and sha prefix (N8)', async () => {
  const sha = 'a'.repeat(40);
  const sha12 = sha.slice(0, 12);
  // 1) mainDispatchOnly project (desktop-beta) accepts its own tag, refuses another app's tag or wrong sha12.
  const desktop = findProject('desktop-beta')!;
  const desktopTag = `refs/tags/release/desktop-beta/${sha12}`;
  const desktopWf = `tutur3u/platform/.github/workflows/desktop-beta.yaml@${desktopTag}`;
  const desktopOk = await verify(
    await signer.sign({
      sha,
      ref: desktopTag,
      job_workflow_ref: desktopWf,
      workflow_ref: desktopWf,
      event_name: 'workflow_dispatch',
      environment: 'desktop-beta',
    })
  );
  if (!desktopOk.ok) throw new Error(desktopOk.reason);
  expect(
    authorizeForEnvironment(desktopOk.claims, desktop, 'production')
  ).toBeNull();
  // Cross-project tag must fail closed with BAD_REF.
  const wrongScopeTag = `refs/tags/release/tools/${sha12}`;
  expect(
    authorizeForEnvironment(
      {
        ...desktopOk.claims,
        ref: wrongScopeTag,
        job_workflow_ref: `tutur3u/platform/.github/workflows/desktop-beta.yaml@${wrongScopeTag}`,
        workflow_ref: `tutur3u/platform/.github/workflows/desktop-beta.yaml@${wrongScopeTag}`,
      },
      desktop,
      'production'
    )
  ).toBe('BAD_REF');
  // Mismatched sha12 prefix must fail closed with BAD_REF.
  const wrongShaTag = `refs/tags/release/desktop-beta/${'b'.repeat(12)}`;
  expect(
    authorizeForEnvironment(
      {
        ...desktopOk.claims,
        ref: wrongShaTag,
        job_workflow_ref: `tutur3u/platform/.github/workflows/desktop-beta.yaml@${wrongShaTag}`,
        workflow_ref: `tutur3u/platform/.github/workflows/desktop-beta.yaml@${wrongShaTag}`,
      },
      desktop,
      'production'
    )
  ).toBe('BAD_REF');

  // 2) Serving / Satellite / Wave-1 / Tasks / Mastermind allowMainDispatch projects accept only their own app tag.
  const toolsTag = `refs/tags/release/tools/${sha12}`;
  const toolsOk = await verify(
    await signer.sign({
      sha,
      ref: toolsTag,
      job_workflow_ref: `tutur3u/platform/.github/workflows/serving-worker-publish.yaml@${toolsTag}`,
      workflow_ref: `tutur3u/platform/.github/workflows/serving-workers-production.yaml@${toolsTag}`,
      event_name: 'workflow_dispatch',
      environment: 'cloudflare-release-production',
    })
  );
  if (!toolsOk.ok) throw new Error(toolsOk.reason);
  expect(
    authorizeForEnvironment(toolsOk.claims, findProject('tools')!, 'production')
  ).toBeNull();
  expect(
    authorizeForEnvironment(toolsOk.claims, findProject('nova')!, 'production')
  ).toBe('BAD_REF');
  // Arbitrary tag (v1.0.0) or non-dispatch event (push) must fail closed.
  expect(
    authorizeForEnvironment(
      {
        ...toolsOk.claims,
        ref: 'refs/tags/v1.0.0',
        job_workflow_ref:
          'tutur3u/platform/.github/workflows/serving-worker-publish.yaml@refs/tags/v1.0.0',
        workflow_ref:
          'tutur3u/platform/.github/workflows/serving-workers-production.yaml@refs/tags/v1.0.0',
      },
      findProject('tools')!,
      'production'
    )
  ).toBe('BAD_REF');
  expect(
    authorizeForEnvironment(
      { ...toolsOk.claims, event_name: 'push' },
      findProject('tools')!,
      'production'
    )
  ).toBe('BAD_REF');
});
