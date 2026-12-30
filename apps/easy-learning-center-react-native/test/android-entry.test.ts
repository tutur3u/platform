// Checks stand-in bundles, so no real app is needed.
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const has = (tool: string) =>
  spawnSync(tool, ['-v'], { encoding: 'utf8' }).status === 0;
const marker = 'EASY_OFFLINE_FAMILY_V1';
const signIn = '/api/v1/auth/password-login';

const lines = (script: string) =>
  readFileSync(join(__dirname, '../distribution', script), 'utf8')
    .split('\n')
    .map((line) => line.trim());

test('the build picks the entry and the release check compares it', () => {
  expect(lines('build-android.sh')).toContain(
    'true) export ENTRY_FILE=internal.tsx ;;'
  );
  expect(lines('build-android.sh')).toContain('false) unset ENTRY_FILE ;;');
  expect(lines('verify-aab.sh')).toContain(
    'bash distribution/check-android-entry.sh "$aab" "${EASY_ANDROID_SAMPLE:-false}"'
  );
});

(has('zip') && has('unzip') ? describe : describe.skip)(
  'Android sample and connected apps',
  () => {
    let folder: string;
    beforeEach(() => {
      folder = mkdtempSync(join(tmpdir(), 'easy-entry-'));
    });
    afterEach(() => rmSync(folder, { recursive: true, force: true }));

    const check = (script: string | null, sample: string) => {
      const assets = join(folder, 'base/assets');
      mkdirSync(assets, { recursive: true });
      writeFileSync(join(assets, 'app.config'), '{}');
      if (script !== null)
        writeFileSync(join(assets, 'index.android.bundle'), script);
      const zip = spawnSync('zip', ['-qr', 'app.aab', 'base'], { cwd: folder });
      expect(zip.status).toBe(0);
      return spawnSync(
        'bash',
        [
          'distribution/check-android-entry.sh',
          join(folder, 'app.aab'),
          sample,
        ],
        { cwd: join(__dirname, '..'), encoding: 'utf8' }
      );
    };

    test('accepts each app only where it is expected', () => {
      expect(check(`\0${marker}\0`, 'true').status).toBe(0);
      expect(check(`\0${marker}\0`, 'false').stderr).toContain(
        "sample app is 'true', expected 'false'"
      );
      expect(check(`\0${signIn}\0`, 'false').status).toBe(0);
      expect(check(`\0${signIn}\0`, 'true').stderr).toContain(
        "sample app is 'false', expected 'true'"
      );
    });

    test.each([
      ['both', marker + signIn],
      ['neither', 'other'],
    ])('refuses a bundle with %s', (_, script) => {
      for (const sample of ['true', 'false'])
        expect(check(script, sample).stderr).toContain('neither clearly');
    });

    test('refuses a missing or empty bundle and an unclear request', () => {
      expect(check(null, 'true').stderr).toContain('missing JavaScript bundle');
      expect(check('', 'true').stderr).toContain('missing JavaScript bundle');
      expect(check(marker, 'yes').stderr).toContain('must be true or false');
    });
  }
);
