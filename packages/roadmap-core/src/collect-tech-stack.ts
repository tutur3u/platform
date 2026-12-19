import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  getAppBasePath,
  SHARED_APP_ORIGIN,
} from '../../utils/src/app-mounts.ts';
import { PROBED_APPS } from './live/host-probe.ts';
import type { AppTechStack, TechStack } from './tech-stack.ts';

const wranglerConfigs = ['wrangler.json', 'wrangler.jsonc', 'wrangler.toml'];
const cfConfigs = [
  'cloudflare.config.ts',
  'cloudflare.config.mts',
  'cf.config.ts',
];
const pausedApps = new Set(['backend', 'tanstack-web']);
const canonicalTargetUrls: Record<string, string> = {
  'cms-renderer': 'https://cms-renderer.tuturuuu.com',
  hive: `${SHARED_APP_ORIGIN}/worlds/labs`,
  mastermind: 'https://mastermind.tuturuuu.com',
  mind: `${SHARED_APP_ORIGIN}/worlds/mind`,
  shortener: 'https://ttr.gg',
};
// Apps whose Worker serves only machine paths (APIs, build-info) on their own
// host. Rewise is Mira on Web (`tuturuuu.com/mira`, served by Web): its Worker
// keeps the legacy API on rewise.tuturuuu.com and redirects pages to Mira, so
// its target is that host, never the Mira page it redirects to.
const apiOnlyOrigins: Record<string, string> = {
  rewise: 'https://rewise.tuturuuu.com',
};
const consolidatedWorkers: Record<string, string> = {
  hive: 'tuturuuu-worlds',
  mind: 'tuturuuu-worlds',
};
const publicOrigins = new Map<string, string>([
  ...PROBED_APPS.filter(
    ({ app }) => !Object.hasOwn(consolidatedWorkers, app)
  ).map(({ app, url }): [string, string] => [app, new URL(url).origin]),
  ['mastermind', 'https://mastermind.tuturuuu.com'],
]);

function read(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...value }
    : {};
}

function readJson(path: string) {
  const source = read(path);
  return source === undefined ? undefined : object(JSON.parse(source));
}

function getGatewayRoutes(root: string) {
  const routes = readJson(join(root, 'apps/gateway/src/manifest.json'))?.routes;
  return Array.isArray(routes) ? routes.map(object) : [];
}

function heldApps(policy: string): Set<string> {
  const exclusions =
    /export const productionAppExclusions[^=]*=\s*\{([\s\S]*?)^\}/m.exec(
      policy
    )?.[1] ?? '';
  const publication =
    /export const productionPublicationPolicy\s*=\s*\{([\s\S]*?)^\}|export const productionPublicationPolicy\s*=\s*\{(.*)\}/m.exec(
      policy
    );
  return new Set([
    ...Array.from(exclusions.matchAll(/^\s*([\w-]+):/gm), ([, id]) => id),
    ...Array.from(
      (publication?.[1] ?? publication?.[2] ?? '').matchAll(
        /['"]?([\w-]+)['"]?\s*:\s*\{\s*state:\s*['"]held['"]/g
      ),
      ([, id]) => id
    ),
  ]);
}

// Only literal routes on the public host or the app's known mount count.
// Candidate profiles, preview hostnames and route-free uploads cannot prove a cutover.
function configuredRoutes(config: string): string[] {
  return Array.from(
    config.matchAll(
      /(?:^|[,\s{])['"]?(?:pattern|route)['"]?\s*[:=]\s*['"]([^'"]+)['"]|\broutes\s*[:=]\s*\[\s*['"]([^'"]+)['"]/gm
    ),
    ([, pattern, route]) => (pattern ?? route).replace(/\/?\*$/, '')
  );
}

function extractObjectKeys(source: string, pattern: RegExp): string[] {
  const block = pattern.exec(source)?.[1] ?? '';
  return Array.from(
    block.matchAll(/^\s*(?:['"]([a-z0-9-]+)['"]|([a-z][a-z0-9-]*))\s*:/gm),
    ([, quoted, bare]) => quoted ?? bare
  ).filter((id): id is string => Boolean(id));
}

/**
 * Apps whose checked-in production publishers already upload/assign via `cf`
 * (`void-cf-publisher.mjs`, `wave1-cf-publisher.mjs`, `calendar-cf-publisher.mjs`,
 * `tasks-cf-upload.mjs`). Read directly from the repository scripts so the
 * classifier tracks reality without a hand-maintained allowlist.
 */
function cfPublishedApps(root: string): Set<string> {
  const published = new Set<string>();
  const serving = read(join(root, 'scripts/ci/serving-workers-apps.mjs')) ?? '';
  for (const id of extractObjectKeys(
    serving,
    /export const SERVING_WORKERS\s*=\s*\{([\s\S]*?)^\};/m
  )) {
    published.add(id);
  }
  const satellites =
    read(join(root, 'scripts/ci/satellite-workers-production.mjs')) ?? '';
  for (const id of extractObjectKeys(
    satellites,
    /^const apps\s*=\s*\{([\s\S]*?)^\};/m
  )) {
    published.add(id);
  }
  const wave1 = readJson(join(root, 'scripts/ci/wave1-native-profiles.json'));
  for (const id of Object.keys(object(wave1?.apps))) {
    published.add(id);
  }
  const tasksPublish =
    read(join(root, 'scripts/ci/tasks-native-publish.mjs')) ?? '';
  if (
    tasksPublish.includes('tasks-cf-upload.mjs') &&
    read(join(root, 'scripts/ci/tasks-cf-upload.mjs')) !== undefined
  ) {
    published.add('tasks');
  }
  const webOpenNext =
    read(join(root, '.github/workflows/web-opennext.yaml')) ?? '';
  if (
    webOpenNext
      .split('\n')
      .some(
        (line) =>
          !line.trimStart().startsWith('#') &&
          /\bgateway-cf-publication\.mjs\s+publish-version-only\b/.test(line) &&
          !/\b(?:dry-run|rehearse)\b/.test(line)
      )
  ) {
    published.add('gateway');
  }
  return published;
}

/**
 * Whether the app's own workflow moves production traffic to its Worker with
 * `void-cf-publisher.mjs assign` (a cf deployment). Scoped to the app's Worker
 * name, so a workflow that also publishes a sibling Worker (Meet ships Meet
 * realtime) classifies only the Worker it assigns.
 */
function assignsWithCf(deploy: string, id: string): boolean {
  const assign = new RegExp(
    `\\bvoid-cf-publisher\\.mjs\\s+assign\\b.*\\s--worker\\s+tuturuuu-${id}(?![\\w-])`
  );
  return deploy
    .split('\n')
    .some(
      (line) =>
        !line.trimStart().startsWith('#') &&
        !/\bdry-run\b/.test(line) &&
        assign.test(line)
    );
}

function selectDeployCli(
  hosting: TechStack['hosting'],
  deploy: string,
  publishedByCf = false
): TechStack['deployCli'] {
  if (hosting !== 'nativeWorker' && hosting !== 'openNext') return null;
  if (hosting === 'nativeWorker') {
    if (publishedByCf) return 'cf';
    const activeLines = deploy
      .split('\n')
      .filter(
        (line) =>
          !line.trimStart().startsWith('#') && !line.includes('--dry-run')
      );
    if (
      activeLines.some((line) => {
        if (/(?:^|\s)cf\s+deploy\b/.test(line)) return true;
        if (
          /\bvoid-cf-publisher\.mjs\s+publish\b/.test(line) &&
          !/\bdry-run\b/.test(line)
        ) {
          return true;
        }
        if (
          /\b(?:wave1-cf-publisher|calendar-cf-publisher|tasks-cf-upload)\.mjs\b/.test(
            line
          ) &&
          !/\b(?:dry-run|rehearse)\b/.test(line)
        ) {
          return true;
        }
        return false;
      })
    ) {
      return 'cf';
    }
    const legacyCli = selectDeployCli('openNext', '');
    const legacyDeploy = new RegExp(
      `\\b${legacyCli}\\s+(?:deploy|versions\\s+(?:deploy|upload))\\b`
    );
    if (!activeLines.some((line) => legacyDeploy.test(line))) {
      return null;
    }
  }
  return 'wrangler';
}

export function collectTechStack(root: string): AppTechStack[] {
  const gatewayRoutes = getGatewayRoutes(root);
  const gatewayConfig = (read(join(root, 'apps/gateway/wrangler.jsonc')) ?? '')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('//'))
    .join('\n');
  const gatewayMounts = new Set(
    (/"GATEWAY_MOUNTED_PATHS"\s*:\s*"([^"]*)"/.exec(gatewayConfig)?.[1] ?? '')
      .split(',')
      .map((value) => value.trim())
  );
  const gatewayMarketingGroups = (
    /"GATEWAY_MARKETING_GROUPS"\s*:\s*"([^"]*)"/.exec(gatewayConfig)?.[1] ?? ''
  )
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const cfPublished = cfPublishedApps(root);
  const seoPolicy = readJson(join(root, 'packages/utils/src/seo-policy.json'));
  const held = heldApps(read(join(root, 'tuturuuu.ci.ts')) ?? '');
  const apps = join(root, 'apps');
  return readdirSync(apps, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && /^[a-z][a-z0-9-]*$/.test(entry.name)
    )
    .map(({ name }) => name)
    .sort()
    .map((id): AppTechStack => {
      const dir = join(apps, id);
      const pkg = readJson(join(dir, 'package.json'));
      const deps = {
        ...object(pkg?.dependencies),
        ...object(pkg?.devDependencies),
      };
      const scripts = object(pkg?.scripts);
      const build = String(scripts.build ?? '');
      const wrangler = wranglerConfigs
        .map((file) => read(join(dir, file)))
        .filter((source) => source !== undefined);
      const cf = cfConfigs
        .map((file) => read(join(dir, file)))
        .filter((source) => source !== undefined);
      const voidConfig = read(join(dir, 'void.config.ts'));
      const voidWorker =
        voidConfig && /target:\s*['"]cloudflare['"]/.test(voidConfig);
      const targetPath =
        id === 'web' || id === 'marketing'
          ? '/'
          : (getAppBasePath(id) ?? `/${id}`);
      const apiOnlyOrigin = apiOnlyOrigins[id];
      const targetUrl =
        apiOnlyOrigin ??
        canonicalTargetUrls[id] ??
        new URL(targetPath, SHARED_APP_ORIGIN).href.replace(/\/$/, '');
      const seoOrigin = object(seoPolicy?.[id]).origin;
      const publicOrigin = Object.hasOwn(consolidatedWorkers, id)
        ? undefined
        : (publicOrigins.get(id) ??
          (typeof seoOrigin === 'string' &&
          /^https:\/\/[a-z0-9.-]+$/.test(seoOrigin) &&
          (id === 'web' || seoOrigin !== SHARED_APP_ORIGIN)
            ? seoOrigin
            : undefined));
      const routes = configuredRoutes(
        [...wrangler, ...cf, voidWorker ? voidConfig : ''].join('\n')
      );
      const directMount = routes.includes(targetUrl.slice('https://'.length));
      const binding = `MOUNT_${targetPath.slice(1).replace(/-/g, '_').toUpperCase()}`;
      const gatewayMount =
        (id === 'marketing' && gatewayMarketingGroups.length > 0) ||
        (gatewayMounts.has(targetPath) &&
          gatewayConfig.includes(`"${binding}"`)) ||
        gatewayRoutes.some(
          (route) =>
            targetPath !== '/' &&
            route.origin === id &&
            ((Array.isArray(route.exact) && route.exact.includes(targetPath)) ||
              (Array.isArray(route.prefix) &&
                route.prefix.includes(`${targetPath}/`)))
        );
      const worker =
        wrangler.length > 0 || cf.length > 0 || Boolean(voidWorker);
      const openNext =
        'next' in deps &&
        ('@opennextjs/cloudflare' in deps ||
          read(join(dir, 'open-next.config.ts')) !== undefined);
      const workerRoute =
        directMount ||
        (worker && gatewayMount) ||
        routes.includes(
          publicOrigin?.slice('https://'.length) ?? `${id}.tuturuuu.com`
        );
      const paused = pausedApps.has(id);
      const hasNext = 'next' in deps;
      const hasStart = '@tanstack/react-start' in deps;
      // Hosting is verified from live probes, never from stale docs or leftover
      // vercel.json files. Checked-in config only claims Cloudflare hosting when
      // a Worker config backs a production route, an OpenNext Worker, or a
      // non-Next standalone Worker; otherwise config hosting stays unverified.
      const hosting = paused
        ? null
        : worker && openNext && !voidWorker
          ? 'openNext'
          : worker && (workerRoute || !hasNext)
            ? 'nativeWorker'
            : null;
      const framework =
        hasNext &&
        (!hasStart ||
          hosting === 'openNext' ||
          (!workerRoute && /\bnext build\b/.test(build)))
          ? 'next'
          : hasStart
            ? 'start'
            : 'other';
      const bundler =
        framework === 'next'
          ? 'next'
          : 'vite-plus' in deps
            ? voidConfig && 'void' in deps
              ? 'vitePlusVoid'
              : 'vitePlus'
            : 'vite' in deps
              ? 'vite'
              : 'other';
      const workflow = [
        read(join(root, '.github/workflows', `${id}-cloudflare.yaml`)),
        read(join(root, '.github/workflows', `${id}-production.yaml`)),
        id === 'meet-realtime'
          ? read(join(root, '.github/workflows/meet-cloudflare.yaml'))
          : undefined,
      ]
        .filter((source): source is string => source !== undefined)
        .join('\n');
      const deploy = Object.entries(scripts)
        .filter(([name]) => name === 'deploy' || name.startsWith('deploy:'))
        .map(([, command]) => command)
        .concat(workflow)
        .join('\n');
      const servedByWorker = consolidatedWorkers[id] ?? null;
      const current: TechStack = {
        framework,
        bundler,
        hosting,
        deployCli: selectDeployCli(
          hosting,
          deploy,
          cfPublished.has(id) || assignsWithCf(deploy, id)
        ),
        url: paused
          ? null
          : directMount || gatewayMount || servedByWorker
            ? targetUrl
            : (publicOrigin ??
              (routes.includes(`${id}.tuturuuu.com`)
                ? `https://${id}.tuturuuu.com`
                : null)),
      };
      if (paused)
        return {
          id,
          current,
          publicOrigin: publicOrigin ?? null,
          status: 'paused',
        };
      if (framework === 'other')
        return {
          id,
          current,
          publicOrigin: publicOrigin ?? null,
          status: 'outside',
        };
      const status =
        framework === 'start' && hosting === 'nativeWorker' && workerRoute
          ? 'cutOver'
          : held.has(id)
            ? 'held'
            : 'candidate';
      return {
        id,
        current,
        publicOrigin: publicOrigin ?? null,
        ...(servedByWorker ? { servedByWorker } : {}),
        ...(apiOnlyOrigin ? { role: 'api' as const } : {}),
        status,
        targetUrl,
      };
    });
}
