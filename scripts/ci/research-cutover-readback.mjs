#!/usr/bin/env node
// Read-only production readback for the Research cutover. The operator runs it
// after the Research Worker, its gateway mount and the routing switch are live;
// it only sends GET requests and reads a Workers version JSON the operator
// captured with their own credentials, so it never holds a Cloudflare token.
//
//   RESEARCH_READBACK_STAFF_COOKIE=<Cookie header of a staff QA session> \
//   RESEARCH_READBACK_NONSTAFF_COOKIE=<Cookie header of a non-staff QA session> \
//   node scripts/ci/research-cutover-readback.mjs --sha <40-hex> \
//     --workspace <staff workspace slug> --version-json <captured version.json> \
//     [--trusted-types report-only|enforce] [--allow-binding NAME:type] \
//     [--out receipt.json]
//
// The non-staff session is a member of the same workspace with research_app
// off, or a signed-in non-member; both must get the not-found answer.
// Prints a JSON receipt and exits 1 when any check fails or an input is missing.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  checkBuildInfo,
  checkDocument,
  checkExactRedirect,
  checkLandingRedirect,
  checkLastWorkspaceCookie,
  checkNonceRotation,
  checkNotFound,
  checkNotResearchRedirect,
  checkSignInRedirect,
  checkWorkerBindings,
  RESEARCH_BASE,
  RESEARCH_ORIGIN,
  LEGACY_HOST_CASES,
  UNRELATED_HOST_PATHS,
} from './research-cutover-checks.mjs';

const LEGACY_ORIGIN = 'https://research.tuturuuu.com';
const SHA = /^[0-9a-f]{40}$/u;

/** One GET without following redirects, recorded for the checks. */
export async function record(url, { cookie, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(url, {
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
    headers: {
      'user-agent': 'tuturuuu-research-readback',
      ...(cookie && { cookie }),
    },
  });
  const headers = Object.fromEntries(
    [...response.headers].map(([name, value]) => [name.toLowerCase(), value])
  );
  const text = await response.text();
  return {
    status: response.status,
    headers,
    location: response.headers.get('location'),
    setCookies: response.headers.getSetCookie?.() ?? [],
    html: text,
    text,
  };
}

/**
 * Runs every check and returns the receipt. `read(url, cookie)` and
 * `readVersion()` are injected so the plan is testable without a network.
 */
export async function readback({
  sha,
  workspace,
  staffCookie,
  nonStaffCookie,
  trustedTypes = 'report-only',
  allowed = [],
  read,
  readVersion,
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
  const missing = (input) => () => [`missing input ${input}`];
  const page = (locale) => `${RESEARCH_BASE}/${locale}/${workspace}`;

  await run('build-info', async () =>
    SHA.test(sha ?? '')
      ? checkBuildInfo(
          await read(`${RESEARCH_ORIGIN}${RESEARCH_BASE}/api/build-info`).then(
            (r) => ({ status: r.status, json: JSON.parse(r.text) })
          ),
          sha
        )
      : ['--sha must be a 40-hex commit']
  );
  await run(
    'worker-bindings',
    readVersion
      ? async () =>
          checkWorkerBindings(await readVersion(), { trustedTypes, allowed })
      : missing('--version-json')
  );

  const nonces = [];
  for (const locale of ['en', 'vi', 'en']) {
    await run(
      `staff-document-${locale}`,
      staffCookie && workspace
        ? async () => {
            const doc = await read(
              `${RESEARCH_ORIGIN}${page(locale)}`,
              staffCookie
            );
            const result = checkDocument(doc, { trustedTypes });
            nonces.push(result.nonce);
            return [
              ...result.problems,
              ...checkLastWorkspaceCookie(doc.setCookies).map(
                (problem) => `research_last_ws: ${problem}`
              ),
            ];
          }
        : missing('RESEARCH_READBACK_STAFF_COOKIE and --workspace')
    );
  }
  await run('nonce-rotation', () => checkNonceRotation(nonces));
  await run(
    'staff-landing',
    staffCookie
      ? async () =>
          checkLandingRedirect(
            await read(`${RESEARCH_ORIGIN}${RESEARCH_BASE}`, staffCookie)
          )
      : missing('RESEARCH_READBACK_STAFF_COOKIE')
  );
  for (const locale of ['en', 'vi'])
    await run(
      `non-staff-${locale}`,
      nonStaffCookie && workspace
        ? async () =>
            checkNotFound(
              await read(`${RESEARCH_ORIGIN}${page(locale)}`, nonStaffCookie)
            )
        : missing('RESEARCH_READBACK_NONSTAFF_COOKIE and --workspace')
    );
  await run(
    'signed-out',
    workspace
      ? async () =>
          checkSignInRedirect(
            await read(`${RESEARCH_ORIGIN}${page('en')}`),
            page('en')
          )
      : missing('--workspace')
  );
  for (const next of ['//evil.example', 'https://evil.example/research'])
    await run(`login-next ${next}`, async () =>
      checkSignInRedirect(
        await read(
          `${RESEARCH_ORIGIN}${RESEARCH_BASE}/login?next=${encodeURIComponent(next)}`
        ),
        RESEARCH_BASE
      )
    );
  for (const [path, target] of LEGACY_HOST_CASES)
    await run(`legacy-host ${path}`, async () =>
      checkExactRedirect(await read(`${LEGACY_ORIGIN}${path}`), target)
    );
  for (const path of UNRELATED_HOST_PATHS)
    await run(`canonical-host ${path}`, async () =>
      checkNotResearchRedirect(await read(`${RESEARCH_ORIGIN}${path}`))
    );
  return {
    sha: sha ?? null,
    trustedTypes,
    checkedAt: new Date().toISOString(),
    ok: checks.every((check) => check.ok),
    checks,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      sha: { type: 'string' },
      workspace: { type: 'string' },
      'version-json': { type: 'string' },
      'trusted-types': { type: 'string', default: 'report-only' },
      'allow-binding': { type: 'string', multiple: true, default: [] },
      out: { type: 'string' },
    },
  });
  if (!['report-only', 'enforce'].includes(values['trusted-types']))
    throw new Error('--trusted-types is report-only or enforce');
  const receipt = await readback({
    sha: values.sha,
    workspace: values.workspace,
    staffCookie: process.env.RESEARCH_READBACK_STAFF_COOKIE,
    nonStaffCookie: process.env.RESEARCH_READBACK_NONSTAFF_COOKIE,
    trustedTypes: values['trusted-types'],
    allowed: values['allow-binding'],
    read: (url, cookie) => record(url, { cookie }),
    readVersion: values['version-json']
      ? async () => JSON.parse(readFileSync(values['version-json'], 'utf8'))
      : undefined,
  });
  const json = `${JSON.stringify(receipt, null, 2)}\n`;
  if (values.out) writeFileSync(values.out, json, { mode: 0o600 });
  process.stdout.write(json);
  process.exitCode = receipt.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
