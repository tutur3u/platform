import { execFile } from 'node:child_process';
import { userInfo } from 'node:os';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';

const lookup = promisify(execFile);

// Bun's userInfo().homedir can follow HOME. Use the account database with
// the kernel UID and an absolute system executable on Bun.
async function lookupBunAccount() {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error('OS account UID unavailable');

  const mac = process.platform === 'darwin';
  const { stdout } = await lookup(
    mac ? '/usr/bin/dscacheutil' : '/usr/bin/getent',
    mac ? ['-q', 'user', '-a', 'uid', String(uid)] : ['passwd', String(uid)],
    { env: {}, encoding: 'utf8', timeout: 2_000, maxBuffer: 16_384 }
  );
  const homedir = mac
    ? stdout
        .split(/\r?\n\r?\n/u)
        .find((record) => record.split(/\r?\n/u).includes(`uid: ${uid}`))
        ?.match(/^dir: (.+)$/mu)?.[1]
    : stdout
        .split('\n')
        .map((line) => line.split(':'))
        .find((fields) => fields[2] === String(uid))?.[5];
  if (!homedir || !isAbsolute(homedir))
    throw new Error('OS account home unavailable');
  return { homedir, uid };
}

let bunAccount: ReturnType<typeof lookupBunAccount> | undefined;

export async function resourcePolicyAccount() {
  return process.versions.bun
    ? (bunAccount ??= lookupBunAccount())
    : userInfo();
}
