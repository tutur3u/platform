import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CI_OBJECT } from './ci-registry';
import {
  CI_REGISTRATION_WORKFLOW,
  ENVIRONMENTS,
  findProject,
  PROJECTS,
  WEB_FAMILIES,
  workflowFiles,
} from './projects';

const workflows = fileURLToPath(
  new URL('../../../.github/workflows/', import.meta.url)
);
const read = (file: string) => readFileSync(`${workflows}${file}`, 'utf8');

// Every `if:` condition under `jobs:` (job, step or `- if:` list-item step)
// with its folded continuation lines, blank lines included, and the job it
// belongs to, plus each job's source block.
const workflowJobs = (source: string) => {
  const lines = source.split('\n');
  const conditions: { job: string; jobLevel: boolean; text: string }[] = [];
  const blocks = new Map<string, string[]>();
  let inJobs = false;
  let job: string | undefined;
  lines.forEach((line, index) => {
    if (/^\S/.test(line)) {
      inJobs = /^jobs:\s*$/.test(line);
      job = undefined;
      return;
    }
    if (!inJobs) return;
    const jobMatch = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (jobMatch) {
      job = jobMatch[1];
      blocks.set(job, []);
      return;
    }
    if (!job) return;
    blocks.get(job)!.push(line);
    if (!/^\s*(?:-\s+)?if:/.test(line)) return;
    const indent = line.indexOf('if:');
    let text = line;
    for (const next of lines.slice(index + 1)) {
      if (!next.trim()) continue;
      if (/^\s*/.exec(next)![0].length <= indent) break;
      text += ` ${next.trim()}`;
    }
    conditions.push({ job, jobLevel: /^ {4}if:/.test(line), text });
  });
  return {
    conditions,
    blocks: new Map(
      [...blocks].map(([name, block]) => [name, block.join('\n')])
    ),
  };
};

describe('project catalog', () => {
  // The cost ceiling in the deployment coordinator design scales with this
  // count; growing the catalog is a reviewed change to that figure.
  it('pins the catalog size and unique ids', () => {
    expect(PROJECTS).toHaveLength(65);
    expect(new Set(PROJECTS.map((project) => project.id)).size).toBe(65);
  });

  it('keeps the CI registry apart from every project environment', () => {
    const names = PROJECTS.flatMap((project) =>
      ENVIRONMENTS.map((environment) => `${project.id}:${environment}`)
    );
    expect(names).not.toContain(CI_OBJECT);
    expect(findProject(CI_OBJECT.split(':')[0]!)).toBeUndefined();
  });

  it('binds CI registration to a main push workflow that registers', () => {
    const source = read(CI_REGISTRATION_WORKFLOW);
    expect(source).toMatch(/^ {2}push:\n {4}branches: \[main\]$/m);
    expect(source).toMatch(/^ {6}id-token: write$/m);
    expect(source).toContain('node scripts/ci/ci-register.mjs');
  });

  it('allowlists only local workflow files that exist', () => {
    for (const project of PROJECTS.filter((entry) => !entry.externalRepository))
      for (const environment of ENVIRONMENTS)
        for (const rule of project.workflows[environment])
          for (const workflow of workflowFiles(rule))
            expect(existsSync(`${workflows}${workflow}`), workflow).toBe(true);
  });

  it('binds the shared staging publisher to a caller that runs it for the app', () => {
    let bound = 0;
    for (const project of PROJECTS)
      for (const rule of project.workflows.staging) {
        // Staging reports only from the shared publisher, so the token's sha
        // is the pushed main commit it publishes.
        expect(typeof rule, project.id).toBe('object');
        if (typeof rule === 'string') continue;
        expect(rule.reusable).toBe('wave1-native-publish.yaml');
        expect(read(rule.caller), project.id).toMatch(
          new RegExp(
            `uses: \\./\\.github/workflows/wave1-native-publish\\.yaml\\s+with:\\s+app: ${project.id}\\s+profile: staging`
          )
        );
        bound += 1;
      }
    expect(bound).toBe(3);
  });

  it('lists local production publishers only, and each one reports', () => {
    for (const project of PROJECTS.filter((entry) => !entry.externalRepository))
      for (const rule of project.workflows.production) {
        const file = typeof rule === 'string' ? rule : rule.reusable;
        const source = read(file);
        if (project.mainWorkflowRun) {
          expect(project.id).toBe('discord-modal');
          expect(source).toContain('workflow_run:');
          expect(source).toContain("github.ref == 'refs/heads/main'");
          expect(source).toContain('mode: enforce');
        } else if (
          project.mainDispatchOnly ||
          // Wave-1 publisher projects release only from a main dispatch.
          project.workflows.production.every(
            (entry) =>
              typeof entry !== 'string' &&
              entry.allowMainDispatch &&
              entry.reusable === 'wave1-native-production.yaml'
          )
        ) {
          if (project.mainDispatchOnly)
            expect([
              'coordination',
              'cron-control',
              'database',
              'desktop-beta',
              'devbox-control',
              'drive',
              'finance',
              'mobile-android',
              'mobile-ios',
              'mobile-macos',
              'worlds',
            ]).toContain(project.id);
          const { conditions, blocks } = workflowJobs(source);
          // Every job that registers a release with the coordinator runs
          // only on a main dispatch, by its own job-level condition.
          const registering = [...blocks]
            .filter(([, block]) =>
              /uses: \.\/\.github\/actions\/deploy-coordinator\s+with:\s+phase: begin/.test(
                block
              )
            )
            .map(([job]) => job);
          expect(registering.length, file).toBeGreaterThan(0);
          for (const job of registering) {
            const condition = conditions.find(
              (entry) => entry.job === job && entry.jobLevel
            )?.text;
            expect(condition, `${file} ${job}`).toContain(
              "github.event_name == 'workflow_dispatch'"
            );
            expect(condition, `${file} ${job}`).toContain(
              "github.ref == 'refs/heads/main'"
            );
          }
          // No job or step runs on the production branch; a concurrency
          // group may still name it.
          expect(
            conditions
              .filter((entry) => entry.text.includes('refs/heads/production'))
              .map((entry) => `${entry.job}: ${entry.text.trim()}`),
            file
          ).toEqual([]);
        } else {
          expect(source, file).toMatch(
            /^\s+if:.*github\.ref == 'refs\/heads\/production'/m
          );
        }
        expect(source, file).toMatch(/^\s+environment:/m);
        // Listing a workflow that never calls the coordinator is dead wiring.
        for (const phase of ['begin', 'finish'])
          expect(source, `${file} ${phase}`).toMatch(
            new RegExp(
              `uses: \\./\\.github/actions/deploy-coordinator\\s+with:\\s+phase: ${phase}`
            )
          );
      }
  });

  it('runs each reusable production publisher from its listed caller', () => {
    for (const project of PROJECTS)
      for (const rule of project.workflows.production) {
        if (typeof rule === 'string' || rule.caller === rule.reusable) continue;
        const caller = read(rule.caller);
        if (rule.caller === 'vercel-production.yaml') {
          const appWorkflow = `${project.id}-cloudflare.yaml`;
          expect(caller, project.id).toContain(
            `uses: ./.github/workflows/${appWorkflow}`
          );
          if (rule.reusable !== appWorkflow) {
            expect(read(appWorkflow), project.id).toContain(
              `uses: ./.github/workflows/${rule.reusable}`
            );
          }
        } else if (rule.caller === 'meet-realtime-cloudflare.yaml') {
          expect(project.id).toBe('meet-realtime');
          expect(caller).toContain(
            `uses: ./.github/workflows/${rule.reusable}`
          );
          expect(caller).toContain('realtime_only: true');
          expect(rule.deploymentEnvironment).toBe('meet-cloudflare-production');
        } else if (rule.caller === 'serving-workers-production.yaml') {
          // The planner supplies one publish matrix entry per selected app.
          const publish = /^ {2}publish:\n((?: {4,}[^\n]*\n|\n)*)/m.exec(
            caller
          )?.[1];
          expect(caller, project.id).toContain(`  build-${project.id}:\n`);
          expect(publish, project.id).toContain(
            `    uses: ./.github/workflows/${rule.reusable}\n`
          );
          expect(publish, project.id).toContain(
            'include: ${{ fromJSON(needs.plan.outputs.matrix) }}'
          );
          expect(publish, project.id).toContain(
            '      app: ${{ matrix.app }}\n'
          );
        } else {
          expect(caller, project.id).toMatch(
            new RegExp(
              `uses: \\./\\.github/workflows/${rule.reusable.replace('.', '\\.')}[\\s\\S]*?app: ${project.id}\\b`
            )
          );
        }
      }
  });

  it('binds the manual satellite publisher to the admitted satellite projects', () => {
    const workflow = 'satellite-workers-production.yaml';
    const projects = PROJECTS.filter((project) =>
      project.workflows.production.some(
        (rule) =>
          typeof rule === 'object' &&
          rule.reusable === workflow &&
          rule.caller === workflow &&
          rule.deploymentEnvironment === `satellite-${project.id}-production`
      )
    ).map(({ id }) => id);
    expect(projects.sort()).toEqual([
      'chat',
      'cms',
      'cms-renderer',
      'docs-app',
      'external',
      'forms',
      'inventory',
      'marketing',
      'pay',
      'rewise',
      'sheets',
      'shortener',
      'slides',
      'storefront',
      'workspace',
    ]);
    for (const app of projects)
      expect(read(workflow)).toContain(
        `uses: ./.github/workflows/${app}-cloudflare.yaml`
      );
  });

  it('admits a main release for every app the serving publisher offers', () => {
    // Without the main-dispatch rule, a release=true dispatch on main fails
    // coordinator registration with BAD_REF before any provider write.
    const options = /app:\n(?: {8}[^\n]*\n)*? {8}options: \[([^\]]*)\]/.exec(
      read('serving-workers-production.yaml')
    )?.[1];
    const apps = (options ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value && value !== 'all');
    expect(apps.length).toBeGreaterThan(0);
    for (const app of apps)
      expect(
        findProject(app)?.workflows.production.some(
          (rule) =>
            typeof rule === 'object' &&
            rule.caller === 'serving-workers-production.yaml' &&
            rule.reusable === 'serving-worker-publish.yaml' &&
            rule.deploymentEnvironment === 'cloudflare-release-production' &&
            rule.allowMainDispatch === true
        ),
        app
      ).toBe(true);
  });

  it('gives every Web OpenNext family its own production project', () => {
    const families = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL(
            '../../web/cloudflare/opennext/families.json',
            import.meta.url
          )
        ),
        'utf8'
      )
    ) as { families: { id: string }[] };
    expect([...WEB_FAMILIES].sort()).toEqual(
      families.families.map((family) => family.id).sort()
    );
  });

  it('lists no preview reporters', () => {
    // Cloudflare Worker previews run on pull request events, which the
    // coordinator rejects, so no workflow reports a preview.
    for (const project of PROJECTS)
      expect(project.workflows.preview, project.id).toEqual([]);
  });

  // wave1-web-staging.yaml publishes a dispatched source_sha that can differ
  // from the token's commit, so apps/web staging is not reportable.
  it('does not report platform staging from the dispatched web publisher', () => {
    expect(findProject('platform')?.workflows.staging).toEqual([]);
  });
});
