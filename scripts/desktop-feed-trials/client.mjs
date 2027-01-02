// Usage: client.mjs <job.json>. The updater of a private build takes an offer.
// The feed, its checks and the files are the app's own, unchanged. Made up here:
// the key that the Keychain holds, and the lock and the signature of the app.
import { createDecipheriv, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, writeSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';

const job = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const APP = new URL(
  '../../apps/desktop/app/src/main/private-update/',
  import.meta.url
).href;
const device = `import { readFileSync } from 'node:fs';
export const deviceRead = () =>
  Buffer.from(readFileSync(${JSON.stringify(job.key)}).toString('base64'));
export const decryptDevice = () => Promise.reject(new Error('Not here'));`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== './device.ts') return next(specifier, context);
    const url = `data:text/javascript,${encodeURIComponent(device)}`;
    return { url, format: 'module', shortCircuit: true };
  },
});
const { latest, stillOffered } = await import(`${APP}github.ts`);
const { eligible } = await import(`${APP}approval.ts`);
const { receive, received, source } = await import(`${APP}receive.ts`);
const { info } = await import(`${APP}stage.ts`);

let answer;
process.stdin.on('data', () => answer?.());
/** Tells the trial where it is, and waits there if the trial wants that. */
async function at(step) {
  writeSync(1, `${step}\n`);
  if (!job.holds?.includes(step)) return;
  await new Promise((resolve) => (answer = resolve));
}
const say = (result) => writeSync(1, `${JSON.stringify(result)}\n`);
const current = {
  CFBundleIdentifier: 'com.tuturuuu.desktop.canary',
  CFBundleExecutable: 'Tuturuuu (Canary)',
  TuturuuuBuild: job.build,
  TuturuuuStoreFormats: 'trial-1',
  LumenDataFormat: 'trial-1',
};

let step = 'check';
try {
  const offer = await latest(job.root, job.feed);
  if (job.tells) writeFileSync(job.tells, JSON.stringify(offer.authority));
  await at('offered');
  if (!eligible(offer.record, job.build)) {
    say({ end: 'none' });
    process.exit(0);
  }
  step = 'download';
  const real = source({ ...job.feed, ageSha256: '' });
  await receive(job.root, current, offer, () => true, {
    async download(dir, one) {
      await at('downloading');
      const tip = await real.download(dir, one);
      await at('downloaded');
      return tip;
    },
    async decrypt(cipher, zip) {
      await at('unlocking');
      const bytes = readFileSync(cipher);
      const key = Buffer.alloc(16, 1);
      const lock = createDecipheriv('aes-128-ctr', key, bytes.subarray(0, 16));
      writeFileSync(zip, lock.update(bytes.subarray(16)), { flag: 'wx' });
    },
    async unpack(zip, target) {
      await at('unpacking');
      await real.unpack(zip, target);
    },
    async assess(path, expected) {
      await at('assessing');
      const body = readFileSync(join(path, 'Contents/Resources/body'));
      if (createHash('sha256').update(body).digest('hex') !== expected.sha256)
        throw new Error('Checksum mismatch');
      return info(path);
    },
    async confirm(authority) {
      await at('confirming');
      await real.confirm(authority);
      await at('confirmed');
    },
  });
  step = 'keep';
  const isHere = received(job.root, offer.record.pin);
  await at('received');
  step = 'install';
  await stillOffered(offer.authority);
  say({ end: 'ready', isHere });
} catch (error) {
  say({
    end: 'refused',
    step,
    why: error.why ?? null,
    kind: error.constructor.name,
    text: String(error.message).slice(0, 200),
  });
}
process.exit(0);
