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
  expect(lines('build-android.sh')).toEqual(
    expect.arrayContaining([
      'kind="$(app_kind "${EASY_ANDROID_SAMPLE:-false}")"',
      'ENTRY_FILE="$(entry_of "$kind")"',
      'export ENTRY_FILE',
    ])
  );
  expect(lines('verify-aab.sh')).toEqual(
    expect.arrayContaining([
      'kind="$(app_kind "${EASY_ANDROID_SAMPLE:-false}")"',
      'bash distribution/check-android-entry.sh "$aab" "$kind" > /dev/null',
    ])
  );
});

(has('zip') && has('unzip') ? describe : describe.skip)(
  'Android sample, staff and connected apps',
  () => {
    let folder: string;
    beforeEach(() => {
      folder = mkdtempSync(join(tmpdir(), 'easy-entry-'));
    });
    afterEach(() => rmSync(folder, { recursive: true, force: true }));

    const check = (script: string | null, expected: string) => {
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
          expected,
        ],
        { cwd: join(__dirname, '..'), encoding: 'utf8' }
      );
    };

    const apps = {
      sample: `\0${marker}\0`,
      staff: `\0${marker}\0${signIn}\0`,
      connected: `\0${signIn}\0`,
    };

    test('accepts each app only where it is expected', () => {
      for (const [found, script] of Object.entries(apps)) {
        for (const expected of Object.keys(apps)) {
          const result = check(script, expected);
          if (found === expected) expect(result.status).toBe(0);
          else
            expect(result.stderr).toContain(
              `this is the ${found} app, expected the ${expected} app`
            );
        }
      }
    });

    test('refuses a bundle that is none of them', () => {
      for (const expected of Object.keys(apps))
        expect(check('other', expected).stderr).toContain('neither');
    });

    test('refuses a missing or empty bundle and an unclear request', () => {
      expect(check(null, 'sample').stderr).toContain(
        'missing JavaScript bundle'
      );
      expect(check('', 'sample').stderr).toContain('missing JavaScript bundle');
      expect(check(marker, 'true').stderr).toContain('expect sample');
      expect(check(marker, '').stderr).toContain('expected app');
    });
  }
);
