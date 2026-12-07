#!/usr/bin/env node
// Read-only production readback while Research routing is off
// (RESEARCH_ROUTING_ENABLED is not "true"). It proves the dormant state after
// the first publication and after every promotion: no Research surface,
// legacy host or workspace path reaches the Research Worker or redirects into
// it, and the Worker's bindings stay inside the SR-4 inventory
// (research-worker-bindings.json; provisioned secrets may still be absent). It
// sends only signed-out GET requests and reads a Workers version JSON the
// operator captured, so it never holds a token. With --gateway-config it also
// reads the gateway deploy config the CI deploy built (the `write` output of
// gateway-deploy-config.mjs), which must hold the switch at "false" with no
// Research mount, and with --web-routing the Web switch module, whose constant
// must be false.
//
//   node scripts/ci/research-dormancy-readback.mjs \
//     --version-json <captured version.json> \
//     --gateway-config <built deploy config.json> \
//     --web-routing apps/web/src/lib/research-routing.ts [--out receipt.json]
//
// Prints a JSON receipt and exits 1 when any check fails.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { record } from './research-cutover-readback.mjs';
import {
  checkNotResearchRedirect,
  checkWorkerBindings,
  RESEARCH_BASE,
  RESEARCH_ORIGIN,
} from './research-cutover-checks.mjs';

/** Every Research surface and its edge cases, by absolute URL. */
export const DORMANT_URLS = [
  `${RESEARCH_ORIGIN}${RESEARCH_BASE}`,
  `${RESEARCH_ORIGIN}${RESEARCH_BASE}/`,
  `${RESEARCH_ORIGIN}${RESEARCH_BASE}/en/labs/lumen/home?x=1`,
  `${RESEARCH_ORIGIN}${RESEARCH_BASE}/login?next=%2Fresearch%2Fen`,
  `${RESEARCH_ORIGIN}${RESEARCH_BASE}/assets/index.js`,
  `${RESEARCH_ORIGIN}${RESEARCH_BASE}/api/build-info`,
  `${RESEARCH_ORIGIN}${RESEARCH_BASE}/api/csp-report`,
  `${RESEARCH_ORIGIN}/Research`,
  `${RESEARCH_ORIGIN}/RESEARCH/x`,
  `${RESEARCH_ORIGIN}/research%2Fx`,
  `${RESEARCH_ORIGIN}/research.json`,
  `${RESEARCH_ORIGIN}/researchX`,
  'https://research.tuturuuu.com/',
  'https://research.tuturuuu.com/x',
  `${RESEARCH_ORIGIN}/en/labs/research`,
  `${RESEARCH_ORIGIN}/vi/labs/research/x`,
];

/** Problems when the built gateway deploy config could route to Research. */
export function checkGatewayDeployConfig(config) {
  const problems = [];
  const value = config?.vars?.RESEARCH_ROUTING_ENABLED;
  if (value !== 'false')
    problems.push(
      `gateway RESEARCH_ROUTING_ENABLED is ${JSON.stringify(value)}, not "false"`
    );
  const paths = String(config?.vars?.GATEWAY_MOUNTED_PATHS ?? '')
    .split(',')
    .map((path) => path.trim());
  for (const path of paths)
    if (path === RESEARCH_BASE || path.startsWith(`${RESEARCH_BASE}/`))
      problems.push(`gateway mounts ${path}`);
  for (const service of config?.services ?? [])
    if (
      service.binding === 'MOUNT_RESEARCH' ||
      service.service === 'tuturuuu-research'
    )
      problems.push(`gateway binds ${service.binding} to ${service.service}`);
  return problems;
}

/** Problems when the Web switch module does not pin routing off. */
export function checkWebRoutingSource(text) {
  return /^export const RESEARCH_ROUTING_ENABLED: boolean = false;$/mu.test(
    text
  )
    ? []
    : ['Web RESEARCH_ROUTING_ENABLED is not the constant false'];
}

/** Problems when a recorded response shows the Research Worker or its route. */
export function checkDormant({ status, headers = {}, location, text = '' }) {
  const problems = [];
  if (String(headers['x-gateway-cache'] ?? '').toUpperCase() === 'MOUNT')
    problems.push('answered by a mounted app Worker');
  problems.push(...checkNotResearchRedirect({ status, location }));
  if (/[?&]nextUrl=(%2F|\/)research(%2F|\/|$|&)/iu.test(location ?? ''))
    problems.push(`signs in back into Research: ${location}`);
  if (status === 200) {
    let info = null;
    try {
      info = JSON.parse(text);
    } catch {
      // Not JSON: not a build-info answer.
    }
    if (info?.appName === 'research')
      problems.push('serves the Research build-info');
  }
  return problems;
}

/** Runs every dormancy check and returns the receipt. */
export async function dormancyReadback({
  read,
  readVersion,
  readGatewayConfig,
  readWebRouting,
}) {
  const checks = [];
  const run = async (name, fn) => {
    try {
      const problems = await fn();
      checks.push({ name, ok: problems.length === 0, problems });
    } catch (error) {
      checks.push({
        name,
        ok: false,
        problems: [String(error?.message ?? error)],
      });
    }
  };
  await run(
    'worker-bindings',
    readVersion
      ? async () =>
          checkWorkerBindings(await readVersion(), {
            provisioned: 'optional',
            stamped: 'optional',
          })
      : async () => ['missing input --version-json']
  );
  await run(
    'gateway-deploy-config',
    readGatewayConfig
      ? async () => checkGatewayDeployConfig(await readGatewayConfig())
      : async () => ['missing input --gateway-config']
  );
  await run(
    'web-routing-constant',
    readWebRouting
      ? async () => checkWebRoutingSource(await readWebRouting())
      : async () => ['missing input --web-routing']
  );
  for (const url of DORMANT_URLS)
    await run(`dormant ${url}`, async () => checkDormant(await read(url)));
  return {
    mode: 'dormant',
    checkedAt: new Date().toISOString(),
    ok: checks.every((check) => check.ok),
    checks,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      'version-json': { type: 'string' },
      'gateway-config': { type: 'string' },
      'web-routing': { type: 'string' },
      out: { type: 'string' },
    },
  });
  const receipt = await dormancyReadback({
    read: (url) => record(url),
    readVersion: values['version-json']
      ? async () => JSON.parse(readFileSync(values['version-json'], 'utf8'))
      : undefined,
    readGatewayConfig: values['gateway-config']
      ? async () => JSON.parse(readFileSync(values['gateway-config'], 'utf8'))
      : undefined,
    readWebRouting: values['web-routing']
      ? async () => readFileSync(values['web-routing'], 'utf8')
      : undefined,
  });
  const json = `${JSON.stringify(receipt, null, 2)}\n`;
  if (values.out) writeFileSync(values.out, json, { mode: 0o600 });
  process.stdout.write(json);
  process.exitCode = receipt.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
