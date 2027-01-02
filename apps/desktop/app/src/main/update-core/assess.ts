import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { must, type Offer, type Rule, UpdateFailed } from './offer.ts';
import { sha256 } from './pieces.ts';

/** A seal lists every file of the app, so it is long, but never this long. */
const SEAL_LIMIT = 16 * 1024 * 1024;

type Said = { stdout: string; stderr: string };
/** One program of macOS. It rejects with a number as `code` if that says no. */
export type Ask = (program: string, args: string[]) => Promise<Said>;

const execute = promisify(execFile);
const askMac: Ask = (program, args) =>
  execute(program, args, {
    // Nothing of the environment may change what these programs look at.
    env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' },
    timeout: 120_000,
    maxBuffer: 4 * 1024 * 1024,
  });

/**
 * For a channel whose apps carry one certificate that we know. The team alone
 * would also allow every other certificate that it has or ever gets.
 */
export function signedWith(team: string, certificate: string): string {
  if (!/^[A-Z0-9]{10}$/.test(team) || !/^[A-F0-9]{40}$/.test(certificate))
    throw new Error('Not a team and a certificate');
  return (
    `anchor apple generic and certificate leaf[subject.OU] = "${team}"` +
    ` and certificate leaf = H"${certificate}"`
  );
}

/** What macOS has to find in exactly this build of the app. */
export const requirementOf = (
  rule: Pick<Rule, 'app' | 'requirement'>,
  cdHash: string
): string =>
  `=identifier "${rule.app}" and (${rule.requirement})` +
  ` and cdhash H"${cdHash}"`;

/** "No" from macOS means the app is wrong. No answer means nobody knows. */
async function answer(asked: Promise<Said>): Promise<Said> {
  try {
    return await asked;
  } catch (error) {
    const { code, killed } = error as { code?: unknown; killed?: unknown };
    // 1: the signature is not good. 3: it is good, and not the one we ask for.
    must(killed || (code !== 1 && code !== 3));
    throw new UpdateFailed('unknown');
  }
}

async function sealOf(app: string): Promise<string> {
  const path = join(app, 'Contents/_CodeSignature/CodeResources');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    must(info.isFile() && info.size <= SEAL_LIMIT);
    return sha256(await file.readFile());
  } finally {
    await file.close();
  }
}

/**
 * Throws unless this is the app of the offer, whole and signed as the rule says.
 * macOS reads every file for this, so it is the last word before an exchange.
 */
export async function assess(
  app: string,
  offer: Offer,
  rule: Rule,
  ask: Ask = askMac
): Promise<void> {
  // The app is checked against this rule, and the offer may be for another one.
  must(offer.app === rule.app && offer.target === `darwin-${rule.arch}`);
  const architecture = [
    '--architecture',
    rule.arch === 'x64' ? 'x86_64' : rule.arch,
  ];
  const requirement = requirementOf(rule, offer.cdHash);
  await answer(
    ask('/usr/bin/codesign', [
      ...['--verify', '--deep', '--strict', ...architecture],
      ...['-R', requirement, app],
    ])
  );
  const [signature, plist, seal] = await Promise.all([
    answer(
      ask('/usr/bin/codesign', [
        ...['--display', '--verbose=4', ...architecture, app],
      ])
    ),
    answer(
      ask('/usr/bin/plutil', [
        ...['-convert', 'json', '-o', '-'],
        join(app, 'Contents/Info.plist'),
      ])
    ),
    sealOf(app),
  ]);
  const hash = /^CDHash=([0-9a-f]{40})$/m.exec(signature.stderr)?.[1];
  must(hash === offer.cdHash && seal === offer.seal);
  const info: unknown = JSON.parse(plist.stdout);
  must(info !== null && typeof info === 'object');
  const { CFBundleIdentifier, TuturuuuBuild } = info as Record<string, unknown>;
  must(CFBundleIdentifier === rule.app && TuturuuuBuild === offer.build);
}
