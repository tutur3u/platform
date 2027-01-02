import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  constants,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  type Ask,
  assess,
  signedWith,
} from '../src/main/update-core/assess.ts';
import {
  type Offer,
  type Rule,
  UpdateFailed,
} from '../src/main/update-core/offer.ts';
import { sha256 } from '../src/main/update-core/pieces.ts';

const arch = process.arch === 'x64' ? 'x64' : 'arm64';
const rule: Rule = {
  channel: 'dev',
  app: 'com.example.test',
  arch,
  offerKeys: [],
  requirement: 'identifier "com.example.test"',
  longestMs: 1,
};
const why = (word: string) => (error: unknown) =>
  error instanceof UpdateFailed && error.why === word;

function makeApp(t: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'assess-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, 'Test.app');
  mkdirSync(join(app, 'Contents/MacOS'), { recursive: true });
  mkdirSync(join(app, 'Contents/Resources'));
  writeFileSync(join(app, 'Contents/Resources/words'), 'hello');
  return {
    root,
    app,
    seal: join(app, 'Contents/_CodeSignature/CodeResources'),
  };
}
const offerOf = (cdHash: string, seal: string): Offer => ({
  schema: 1,
  channel: 'dev',
  app: rule.app,
  target: `darwin-${arch}`,
  source: 'a'.repeat(40),
  build: '1057',
  minimumBuild: '1',
  issued: 1,
  expires: 2,
  cdHash,
  seal: sha256(readFileSync(seal)),
  list: { sha256: 'b'.repeat(64), size: 1 },
});

test('a requirement names the one certificate, and nothing can be added to it', () => {
  const certificate = 'AB'.repeat(20);
  assert.equal(
    signedWith('ABCDE12345', certificate),
    'anchor apple generic and certificate leaf[subject.OU] = "ABCDE12345"' +
      ` and certificate leaf = H"${certificate}"`
  );
  for (const [team, leaf] of [
    ['ABCDE12345" or anchor apple or identifier "x', certificate],
    ['ABCDE12345', `${certificate}" or anchor apple`],
    ['ABCDE12345', ''],
  ])
    assert.throws(() => signedWith(team!, leaf!));
});

test('any doubt refuses, and no answer from macOS is not a no', async (t) => {
  const { root, app, seal } = makeApp(t);
  mkdirSync(join(app, 'Contents/_CodeSignature'));
  writeFileSync(seal, 'the seal');
  const hash = 'c'.repeat(40);
  const offer = offerOf(hash, seal);
  const asked: string[][] = [];
  const info = { CFBundleIdentifier: rule.app, TuturuuuBuild: '1057' };
  const mac =
    (change: {
      verify?: () => Promise<never>;
      hash?: string;
      info?: object | null;
    }): Ask =>
    async (program, args) => {
      asked.push([program, ...args]);
      if (args.includes('--verify')) await change.verify?.();
      const plist = change.info === undefined ? info : change.info;
      return {
        stdout: program.endsWith('plutil') ? JSON.stringify(plist) : '',
        stderr: `Identifier=x\nCDHash=${change.hash ?? hash}\n`,
      };
    };
  const says = (error: object) => ({
    verify: () => Promise.reject(Object.assign(new Error('no'), error)),
  });
  await assess(app, offer, rule, mac({}));
  const verify = asked[0]!;
  assert.equal(verify[0], '/usr/bin/codesign');
  for (const flag of ['--verify', '--deep', '--strict'])
    assert.ok(verify.includes(flag), flag);
  // The brackets keep an "or" in a rule from making the rest optional.
  assert.equal(
    verify[verify.indexOf('-R') + 1],
    `=identifier "${rule.app}" and (${rule.requirement}) and cdhash H"${hash}"`
  );
  assert.equal(verify.at(-1), app);

  for (const change of [
    says({ code: 1 }),
    says({ code: 3 }),
    { hash: 'd'.repeat(40) },
    { hash: '' },
    { info: { ...info, TuturuuuBuild: '1056' } },
    { info: { ...info, TuturuuuBuild: 1057 } },
    { info: { ...info, CFBundleIdentifier: 'com.example.other' } },
    { info: null },
  ])
    await assert.rejects(
      assess(app, offer, rule, mac(change)),
      why('refused'),
      JSON.stringify(change)
    );
  for (const error of [
    { code: 'ENOENT' },
    { code: 2 },
    { code: 1, killed: true },
  ])
    await assert.rejects(
      assess(app, offer, rule, mac(says(error))),
      why('unknown')
    );
  for (const change of [
    { app: 'com.example.other' },
    { target: 'darwin-other' },
    { seal: 'e'.repeat(64) },
  ])
    await assert.rejects(
      assess(app, { ...offer, ...change }, rule, mac({})),
      why('refused')
    );
  // The seal of another app, through a link.
  writeFileSync(join(root, 'seal'), 'the seal');
  rmSync(seal);
  symlinkSync(join(root, 'seal'), seal);
  await assert.rejects(assess(app, offer, rule, mac({})));
});

test(
  'macOS itself finds a changed file, another signature and another build',
  { skip: process.platform !== 'darwin' && 'Only macOS has codesign' },
  async (t) => {
    const { app, seal } = makeApp(t);
    const program = join(app, 'Contents/MacOS/test');
    copyFileSync(process.execPath, program, constants.COPYFILE_FICLONE);
    const sign = (build: string) => {
      const values = {
        CFBundleExecutable: 'test',
        CFBundleIdentifier: rule.app,
        CFBundlePackageType: 'APPL',
        TuturuuuBuild: build,
      };
      const plist = Object.entries(values)
        .map(([key, value]) => `<key>${key}</key><string>${value}</string>`)
        .join('');
      writeFileSync(
        join(app, 'Contents/Info.plist'),
        `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${plist}</dict></plist>`
      );
      // No certificate: macOS then knows only what is in the app.
      const args = ['--force', '--sign', '-', app];
      execFileSync('/usr/bin/codesign', args, { stdio: 'ignore' });
      const shown = execFileSync(
        '/bin/sh',
        ['-c', 'exec /usr/bin/codesign -d --verbose=4 "$1" 2>&1', 'sh', app],
        { encoding: 'utf8' }
      );
      return offerOf(/^CDHash=([0-9a-f]{40})$/m.exec(shown)![1]!, seal);
    };
    const offer = sign('1057');
    await assess(app, offer, rule);
    // Good in itself, and without our certificate.
    const ours = { ...rule, requirement: 'anchor apple generic' };
    await assert.rejects(assess(app, offer, ours), why('refused'));
    const words = join(app, 'Contents/Resources/words');
    appendFileSync(words, '!');
    await assert.rejects(assess(app, offer, rule), why('refused'));
    writeFileSync(words, 'hello');
    await assess(app, offer, rule);
    writeFileSync(join(app, 'Contents/Resources/more'), 'added');
    await assert.rejects(assess(app, offer, rule), why('refused'));
    rmSync(join(app, 'Contents/Resources/more'));
    sign('1058');
    await assert.rejects(assess(app, offer, rule), why('refused'));
  }
);
