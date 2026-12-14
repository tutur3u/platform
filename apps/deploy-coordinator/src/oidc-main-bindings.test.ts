// Main-branch OIDC bindings: the serving Workers' main dispatch (Track 2) and
// the database, web-vinext and discord workflow_run rules. Each is bound to an
// exact workflow, event, ref and GitHub environment; the mutants below prove
// the tests fail when a check is dropped.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { authorizeForEnvironment, type GithubClaims } from './oidc';
import { findProject, PROJECTS } from './projects';
import { REPOSITORY_ID } from './test-support';

const ROOT = 'tutur3u/platform/.github/workflows';
const claims = (overrides: Partial<GithubClaims>): GithubClaims => ({
  repository: 'tutur3u/platform',
  repository_id: REPOSITORY_ID,
  ref: 'refs/heads/main',
  sha: 'a'.repeat(40),
  run_id: '1',
  run_attempt: '1',
  event_name: 'workflow_dispatch',
  job_workflow_ref: '',
  workflow_ref: '',
  actor: 'bot',
  ...overrides,
});

type Authorize = typeof authorizeForEnvironment;

const SERVING = ['learn', 'nova', 'teach', 'tools', 'roadmap', 'lms'] as const;
const serving = (overrides: Partial<GithubClaims> = {}) =>
  claims({
    job_workflow_ref: `${ROOT}/serving-worker-publish.yaml@refs/heads/main`,
    workflow_ref: `${ROOT}/serving-workers-production.yaml@refs/heads/main`,
    environment: 'cloudflare-release-production',
    ...overrides,
  });

const database = (overrides: Partial<GithubClaims> = {}) =>
  claims({
    event_name: 'workflow_run',
    job_workflow_ref: `${ROOT}/supabase-production.yaml@refs/heads/main`,
    workflow_ref: `${ROOT}/supabase-production.yaml@refs/heads/main`,
    environment: 'supabase-production-migrations',
    ...overrides,
  });

// The assertions each mutant must break.
function servingContract(authorize: Authorize) {
  for (const id of SERVING) {
    const project = findProject(id)!;
    const check = (c: GithubClaims) => authorize(c, project, 'production');
    expect(check(serving()), `${id} main dispatch`).toBeNull();
    expect(check(serving({ environment: undefined })), `${id} no env`).toBe(
      'BAD_WORKFLOW'
    );
    expect(
      check(serving({ environment: 'tasks-production' })),
      `${id} wrong env`
    ).toBe('BAD_WORKFLOW');
    expect(check(serving({ event_name: 'push' })), `${id} push`).toBe(
      'BAD_REF'
    );
    expect(
      check(serving({ event_name: 'pull_request' })),
      `${id} pull_request`
    ).toBe('BAD_REF');
    expect(
      check(
        serving({
          workflow_ref: `${ROOT}/meet-cloudflare.yaml@refs/heads/main`,
        })
      ),
      `${id} other caller`
    ).toBe('BAD_WORKFLOW');
    expect(
      check(
        serving({
          job_workflow_ref: `${ROOT}/wave1-native-production.yaml@refs/heads/main`,
        })
      ),
      `${id} other publisher`
    ).toBe('BAD_WORKFLOW');
    const production = serving({
      ref: 'refs/heads/production',
      job_workflow_ref: `${ROOT}/serving-worker-publish.yaml@refs/heads/production`,
      workflow_ref: `${ROOT}/serving-workers-production.yaml@refs/heads/production`,
      event_name: 'push',
      environment: undefined,
    });
    expect(check(production), `${id} production branch`).toBeNull();
  }
}

function databaseContract(authorize: Authorize) {
  const project = findProject('database')!;
  const check = (c: GithubClaims, environment = 'production' as const) =>
    authorize(c, project, environment);
  expect(check(database())).toBeNull();
  expect(check(database({ environment: undefined }))).toBe('BAD_WORKFLOW');
  expect(
    check(database({ environment: 'cloudflare-release-production' }))
  ).toBe('BAD_WORKFLOW');
  // The main dispatch of the production workflow itself never reports.
  expect(check(database({ event_name: 'workflow_dispatch' }))).toBe(
    'BAD_WORKFLOW'
  );
  expect(check(database({ event_name: 'push' }))).toBe('BAD_REF');
  expect(check(database({ event_name: 'pull_request' }))).toBe('BAD_REF');
  expect(
    check(
      database({ workflow_ref: `${ROOT}/web-opennext.yaml@refs/heads/main` })
    )
  ).toBe('BAD_WORKFLOW');
  expect(
    check(
      database({
        job_workflow_ref: `${ROOT}/web-opennext.yaml@refs/heads/main`,
      })
    )
  ).toBe('BAD_WORKFLOW');
  // A workflow_run never runs on the production branch.
  expect(
    check(
      database({
        ref: 'refs/heads/production',
        job_workflow_ref: `${ROOT}/supabase-production.yaml@refs/heads/production`,
        workflow_ref: `${ROOT}/supabase-production.yaml@refs/heads/production`,
      })
    )
  ).toBe('BAD_EVENT');
  expect(check(database(), 'staging' as never)).toBe('BAD_EVENT');
  // The production dispatch path is unchanged.
  const dispatch = database({
    ref: 'refs/heads/production',
    event_name: 'workflow_dispatch',
    job_workflow_ref: `${ROOT}/supabase-production.yaml@refs/heads/production`,
    workflow_ref: `${ROOT}/supabase-production.yaml@refs/heads/production`,
    environment: undefined,
  });
  expect(check(dispatch)).toBeNull();
  // The one-shot migration-only workflow reports from a main dispatch only.
  const only = (overrides: Partial<GithubClaims> = {}) =>
    database({
      event_name: 'workflow_dispatch',
      job_workflow_ref: `${ROOT}/supabase-production-migration-only.yaml@refs/heads/main`,
      workflow_ref: `${ROOT}/supabase-production-migration-only.yaml@refs/heads/main`,
      ...overrides,
    });
  expect(check(only())).toBeNull();
  expect(check(only({ environment: undefined }))).toBe('BAD_WORKFLOW');
  expect(check(only({ environment: 'tasks-production' }))).toBe('BAD_WORKFLOW');
  expect(check(only({ event_name: 'workflow_run' }))).toBe('BAD_WORKFLOW');
  expect(check(only({ event_name: 'push' }))).toBe('BAD_REF');
  expect(
    authorize(only(), findProject('apps')!, 'production'),
    'another project'
  ).toBe('BAD_WORKFLOW');
}

// workflow_run authorizes only the catalog rules that opt in; staging rules
// keep rejecting the event.
function otherProjectsContract(authorize: Authorize) {
  const optedIn = PROJECTS.filter((project) =>
    project.workflows.production.some(
      (rule) => typeof rule !== 'string' && rule.workflowRun
    )
  ).map((project) => project.id);
  expect(optedIn.sort()).toEqual(['database', 'discord', 'web-vinext']);
  for (const project of PROJECTS) {
    if (optedIn.includes(project.id)) continue;
    const result = authorize(database(), project, 'production');
    expect(result, `${project.id} workflow_run`).not.toBeNull();
  }
  const calendar = findProject('calendar')!;
  const staging = claims({
    event_name: 'workflow_run',
    job_workflow_ref: `${ROOT}/wave1-native-publish.yaml@refs/heads/main`,
    workflow_ref: `${ROOT}/calendar-cloudflare.yaml@refs/heads/main`,
  });
  expect(authorize(staging, calendar, 'staging')).toBe('BAD_EVENT');
  expect(
    authorize({ ...staging, event_name: 'push' }, calendar, 'staging')
  ).toBeNull();
}

describe('serving Workers main dispatch (roadmap, lms and the planner set)', () => {
  it('accepts exactly the serving-workers-production main dispatch', () => {
    servingContract(authorizeForEnvironment);
  });

  it('gives roadmap and lms the learn and nova rules', () => {
    const rules = (id: string) => findProject(id)!.workflows.production;
    expect(rules('roadmap')).toEqual(rules('learn'));
    expect(rules('lms')).toEqual(rules('nova'));
  });
});

// meet-cloudflare.yaml's main dispatch reports for meet-worker from either
// protected Meet environment, and from no other workflow or event.
function meetWorkerContract(authorize: Authorize) {
  const project = findProject('meet-worker')!;
  const meet = (overrides: Partial<GithubClaims> = {}) =>
    claims({
      job_workflow_ref: `${ROOT}/meet-cloudflare.yaml@refs/heads/main`,
      workflow_ref: `${ROOT}/meet-cloudflare.yaml@refs/heads/main`,
      environment: 'meet-production',
      ...overrides,
    });
  const check = (c: GithubClaims) => authorize(c, project, 'production');
  expect(check(meet())).toBeNull();
  expect(check(meet({ environment: 'meet-cloudflare-production' }))).toBeNull();
  expect(check(meet({ environment: undefined }))).toBe('BAD_WORKFLOW');
  expect(check(meet({ environment: 'tasks-production' }))).toBe('BAD_WORKFLOW');
  expect(check(meet({ event_name: 'push' }))).toBe('BAD_REF');
  expect(check(meet({ event_name: 'workflow_run' }))).toBe('BAD_EVENT');
  expect(
    check(
      meet({
        workflow_ref: `${ROOT}/meet-realtime-cloudflare.yaml@refs/heads/main`,
      })
    )
  ).toBe('BAD_WORKFLOW');
  expect(
    authorize(meet(), findProject('meet-realtime')!, 'production'),
    'another project'
  ).toBe('BAD_WORKFLOW');
  const production = meet({
    ref: 'refs/heads/production',
    event_name: 'push',
    environment: undefined,
    job_workflow_ref: `${ROOT}/meet-cloudflare.yaml@refs/heads/production`,
    workflow_ref: `${ROOT}/meet-cloudflare.yaml@refs/heads/production`,
  });
  expect(check(production)).toBeNull();
}

// web-vinext-families-publish.yaml reports from a main dispatch or from the
// workflow_run after the sealed build, in its publish environment only.
function webVinextContract(authorize: Authorize) {
  const project = findProject('web-vinext')!;
  const vinext = (overrides: Partial<GithubClaims> = {}) =>
    claims({
      job_workflow_ref: `${ROOT}/web-vinext-families-publish.yaml@refs/heads/main`,
      workflow_ref: `${ROOT}/web-vinext-families-publish.yaml@refs/heads/main`,
      environment: 'web-vinext-production-publish',
      ...overrides,
    });
  const check = (c: GithubClaims) => authorize(c, project, 'production');
  expect(check(vinext())).toBeNull();
  expect(check(vinext({ event_name: 'workflow_run' }))).toBeNull();
  for (const event_name of ['workflow_dispatch', 'workflow_run']) {
    expect(check(vinext({ event_name, environment: undefined }))).toBe(
      'BAD_WORKFLOW'
    );
    expect(check(vinext({ event_name, environment: 'meet-production' }))).toBe(
      'BAD_WORKFLOW'
    );
    expect(
      check(
        vinext({
          event_name,
          workflow_ref: `${ROOT}/web-opennext.yaml@refs/heads/main`,
        })
      )
    ).toBe('BAD_WORKFLOW');
  }
  expect(check(vinext({ event_name: 'push' }))).toBe('BAD_REF');
  expect(check(vinext({ event_name: 'pull_request' }))).toBe('BAD_REF');
  expect(
    check(
      vinext({
        event_name: 'workflow_run',
        ref: 'refs/heads/production',
        job_workflow_ref: `${ROOT}/web-vinext-families-publish.yaml@refs/heads/production`,
        workflow_ref: `${ROOT}/web-vinext-families-publish.yaml@refs/heads/production`,
      })
    )
  ).toBe('BAD_EVENT');
  expect(
    authorize(vinext(), findProject('web-public-docs')!, 'production')
  ).toBe('BAD_REF');
}

// discord-modal-deploy.yml reports from a main dispatch or from the
// workflow_run after Discord Python CI, in discord-production only.
function discordContract(authorize: Authorize) {
  const project = findProject('discord')!;
  const discord = (overrides: Partial<GithubClaims> = {}) =>
    claims({
      job_workflow_ref: `${ROOT}/discord-modal-deploy.yml@refs/heads/main`,
      workflow_ref: `${ROOT}/discord-modal-deploy.yml@refs/heads/main`,
      environment: 'discord-production',
      ...overrides,
    });
  const check = (c: GithubClaims) => authorize(c, project, 'production');
  expect(check(discord())).toBeNull();
  expect(check(discord({ event_name: 'workflow_run' }))).toBeNull();
  for (const event_name of ['workflow_dispatch', 'workflow_run']) {
    expect(check(discord({ event_name, environment: undefined }))).toBe(
      'BAD_WORKFLOW'
    );
    expect(
      check(
        discord({ event_name, environment: 'web-vinext-production-publish' })
      )
    ).toBe('BAD_WORKFLOW');
    expect(
      check(
        discord({
          event_name,
          workflow_ref: `${ROOT}/discord-python-ci.yml@refs/heads/main`,
        })
      )
    ).toBe('BAD_WORKFLOW');
  }
  expect(check(discord({ event_name: 'push' }))).toBe('BAD_REF');
  expect(check(discord({ event_name: 'pull_request' }))).toBe('BAD_REF');
  expect(authorize(discord(), findProject('desktop-beta')!, 'production')).toBe(
    'BAD_REF'
  );
}

// desktop-beta.yaml publishes from the production branch only; its main runs
// are verification and never report.
function desktopBetaContract(authorize: Authorize) {
  const project = findProject('desktop-beta')!;
  const beta = (overrides: Partial<GithubClaims> = {}) =>
    claims({
      ref: 'refs/heads/production',
      event_name: 'push',
      job_workflow_ref: `${ROOT}/desktop-beta.yaml@refs/heads/production`,
      workflow_ref: `${ROOT}/desktop-beta.yaml@refs/heads/production`,
      environment: 'desktop-beta',
      ...overrides,
    });
  const check = (c: GithubClaims) => authorize(c, project, 'production');
  expect(check(beta())).toBeNull();
  expect(check(beta({ event_name: 'workflow_dispatch' }))).toBeNull();
  expect(
    check(
      beta({
        ref: 'refs/heads/main',
        job_workflow_ref: `${ROOT}/desktop-beta.yaml@refs/heads/main`,
        workflow_ref: `${ROOT}/desktop-beta.yaml@refs/heads/main`,
      })
    )
  ).toBe('BAD_REF');
  expect(check(beta({ event_name: 'workflow_run' }))).toBe('BAD_EVENT');
  expect(
    check(
      beta({
        job_workflow_ref: `${ROOT}/mobile-deploy-stores.yaml@refs/heads/production`,
      })
    )
  ).toBe('BAD_WORKFLOW');
  expect(
    authorize(beta(), findProject('mobile-ios')!, 'production'),
    'another project'
  ).toBe('BAD_WORKFLOW');
}

describe('workflow_run bindings', () => {
  it('binds database to its exact workflow, event, ref and environment', () => {
    databaseContract(authorizeForEnvironment);
  });

  it('rejects workflow_run for every other project and for staging', () => {
    otherProjectsContract(authorizeForEnvironment);
  });
});

describe('web-vinext publisher', () => {
  it('accepts exactly the vinext publisher dispatch and workflow_run', () => {
    webVinextContract(authorizeForEnvironment);
  });
});

describe('discord Modal deploy', () => {
  it('accepts exactly the discord deploy dispatch and workflow_run', () => {
    discordContract(authorizeForEnvironment);
  });
});

describe('desktop-beta publisher', () => {
  it('accepts exactly the production-branch desktop-beta workflow', () => {
    desktopBetaContract(authorizeForEnvironment);
  });
});

describe('meet-worker main dispatch', () => {
  it('accepts exactly the meet-cloudflare main dispatch', () => {
    meetWorkerContract(authorizeForEnvironment);
  });
});

describe('mutants', () => {
  const source = fileURLToPath(new URL('./oidc.ts', import.meta.url));
  const mutate = async (from: string, to: string, suffix: string) => {
    const text = readFileSync(source, 'utf8');
    expect(text.split(from).length, `mutation target: ${from}`).toBe(2);
    const copy = fileURLToPath(
      new URL(`./oidc-mutant-${suffix}.ts`, import.meta.url)
    );
    writeFileSync(copy, text.replace(from, to));
    try {
      return (await import(/* @vite-ignore */ copy)) as {
        authorizeForEnvironment: Authorize;
      };
    } finally {
      rmSync(copy, { force: true });
    }
  };

  it.each([
    [
      'drops the deploymentEnvironment check',
      'claims.environment === rule.deploymentEnvironment',
      'true',
      [
        servingContract,
        databaseContract,
        meetWorkerContract,
        webVinextContract,
        discordContract,
      ],
    ],
    [
      'allows workflow_run for any rule',
      "if (claims.event_name === 'workflow_run' && (!mainRun || !mainRules.length))",
      'if (false)',
      [otherProjectsContract],
    ],
    [
      'ignores the workflowRun opt-in',
      '(mainRun ? rule.workflowRun : rule.allowMainDispatch)',
      'rule.allowMainDispatch',
      [databaseContract],
    ],
  ] as const)(
    'is detected when a mutant %s',
    async (_name, from, to, contracts) => {
      const suffix = String(Math.abs(hash(from)));
      const mutant = await mutate(from, to, suffix);
      for (const contract of contracts) {
        expect(() => contract(mutant.authorizeForEnvironment)).toThrow();
      }
    }
  );
});

function hash(value: string) {
  let h = 0;
  for (const char of value) h = (Math.imul(31, h) + char.charCodeAt(0)) | 0;
  return h;
}
