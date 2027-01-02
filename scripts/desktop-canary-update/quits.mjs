// Usage: quits.mjs <job.json>. Stands in for the running app at an update: it
// stages the newer app, starts the exchange program and quits. Staging and that
// program are the app's source on main, not the copy inside the older signed app.
// Only the key for the feed comes from a file here, because the app keeps its own
// in the Keychain.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const { live, next, root, incoming, reader, authority } = JSON.parse(
  readFileSync(process.argv[2], 'utf8')
);
const APP = new URL(
  '../../apps/desktop/app/src/main/private-update/',
  import.meta.url
).href;
const device = `import { readFileSync } from 'node:fs';
export const deviceRead = () =>
  Buffer.from(readFileSync(${JSON.stringify(reader)}).toString('base64'));
export const decryptDevice = () => Promise.reject(new Error('Not here'));`;
registerHooks({
  resolve(specifier, context, follow) {
    if (specifier !== './device.ts') return follow(specifier, context);
    const url = `data:text/javascript,${encodeURIComponent(device)}`;
    return { url, format: 'module', shortCircuit: true };
  },
});
const { NAME, OFF } = await import(`${APP}policy.ts`);
const { codeHash, info, run, slot, stage } = await import(`${APP}stage.ts`);
const { prepare } = await import(`${APP}helper.ts`);

const current = await info(live);
const resources = join(next, 'Contents/_CodeSignature/CodeResources');
const expected = {
  build: (await info(next)).TuturuuuBuild,
  arch: 'arm64',
  cdHash: await codeHash(next, 'arm64'),
  sha256: createHash('sha256').update(readFileSync(resources)).digest('hex'),
};
mkdirSync(incoming, { mode: 0o700 });
await run('/usr/bin/ditto', [next, join(incoming, NAME)]);
// As macOS marks whatever the app itself writes.
const mark = ['-r', '-w', 'com.apple.quarantine', '0081;00000000;Tuturuuu;'];
await run('/usr/bin/xattr', [...mark, join(incoming, NAME)]);
await stage(root, current, expected, incoming);
const settings = JSON.stringify(OFF);
writeFileSync(join(root, 'switches.json'), settings, { mode: 0o600 });
const helper = await prepare(
  live,
  slot(root, expected),
  expected,
  await codeHash(live, 'arm64'),
  settings,
  authority,
  String(current.TuturuuuBuild)
);
writeSync(1, `${slot(root, expected)}\n`);
// The check acts in between, and then says that the app may quit.
await new Promise((resolve) => process.stdin.once('data', resolve));
if (!helper.ready()) process.exit(1);
helper.commit();
await sleep(300);
process.exit(0);
