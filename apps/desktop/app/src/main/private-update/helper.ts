import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { armed, READY_LIMIT_MS } from '../update-core/armed.ts';
import {
  READER,
  withAgent,
  writeIdentity,
  type Authorisation,
} from './github.ts';
import { receipt } from '../update-core/journal.ts';
import { ID, NAME, type Pin, PRODUCT, requirement } from './policy.ts';
import {
  discard,
  exchange,
  type Kind,
  NOTARIZED,
  recovery,
  STAYED,
} from '../update-core/exchange.ts';

/** Canary is notarized, and GitHub says whether its offer still counts. */
const CANARY: Kind = {
  program: PRODUCT,
  verify: NOTARIZED,
  given: String.raw`nonce, old_rule, new_rule, engine_rule, checksum, build, switches, before, approval, *agent = ARGV.drop(3)
auth = JSON.parse(approval)
raise unless auth.fetch('tip') =~ /\A[a-f0-9]{40}\z/ && auth.fetch('expires').is_a?(Integer)
`,
  offered: String.raw`  # A withdrawal, replacement or unreachable repository leaves the old app intact,
  # and the new one with its mark.
  Timeout.timeout(30) do
    tip, _, status = Open3.capture3(*agent, auth.fetch('repository'),
      auth.fetch('hostKey'), 'tip', '', auth['tip'])
    raise unless status.success? && tip == auth['tip'] + "\n"
  end
`,
  unchanged: String.raw`  raise unless JSON.parse(read_private.call(File.join(File.dirname(folder), 'switches.json'))) == JSON.parse(switches)
`,
  givenLeft: `old_rule, new_rule, engine_rule, checksum, original, candidate, before, build = ARGV.drop(3)
`,
  // The data of Canary stays as it is, whichever app is in place.
  ...{ keep: '', record: '', restore: '', restoreLeft: '' },
};
export const HELPER = exchange(CANARY);
export const RECOVER = recovery(CANARY);
export const DISCARD = discard(CANARY);
export { receipt, STAYED };

export async function prepare(
  live: string,
  folder: string,
  expected: Pin,
  oldHash: string,
  settings: string,
  authority: Authorisation,
  before: string
) {
  const nonce = randomBytes(24).toString('hex');
  const child = spawn(
    '/usr/bin/ssh-agent',
    [
      ...withAgent(HELPER, 240),
      live,
      join(folder, NAME),
      String(process.pid),
      nonce,
      requirement(ID, oldHash),
      requirement(ID, expected.cdHash),
      requirement(ID + '.engine'),
      expected.sha256,
      expected.build,
      settings,
      before,
      JSON.stringify(authority),
      ...READER,
    ],
    {
      cwd: '/',
      detached: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        KEY_TTL: '240',
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        LC_ALL: 'en_US.UTF-8',
        PATH: '/usr/bin:/bin',
      },
    }
  );
  return armed(child, READY_LIMIT_MS, () =>
    writeIdentity(child.stdin, 'github-read')
  );
}
