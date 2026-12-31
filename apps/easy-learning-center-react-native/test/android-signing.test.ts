// Signs a stand-in bundle with keys made for this test only.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import identity from '../distribution/identity.json';
import { version } from '../package.json';

const has = (tool: string, flag: string) =>
  spawnSync(tool, [flag], { encoding: 'utf8' }).status === 0;
const ready =
  has('jarsigner', '-help') && has('openssl', 'version') && has('zip', '-v');

const id = 'com.tuturuuu.partner.easylearningcenter';
const reviewed = identity.flavors.production.publicConfig;
// What the build would take from variables. None of it is a reviewed value.
const env = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.test',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic',
  API_BASE_URL: 'https://platform.example.test',
  TURNSTILE_SITE_KEY: 'synthetic-site-key',
  TURNSTILE_BASE_URL: 'https://check.example.test',
};

(ready ? describe : describe.skip)('Android signing', () => {
  let folder: string;
  let build: string;
  const tool = (command: string, args: string[], cwd = folder) => {
    const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(result.stderr || command);
  };
  const makeKey = (name: string) => {
    const [key, certificate] = [`${name}.key`, `${name}.pem`];
    tool('openssl', [
      ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2'],
      ...['-subj', `/CN=${name}`, '-keyout', key, '-out', certificate],
    ]);
    return {
      key: readFileSync(join(folder, key), 'utf8'),
      certificate: readFileSync(join(folder, certificate), 'utf8'),
    };
  };
  let own: ReturnType<typeof makeKey>;
  let other: ReturnType<typeof makeKey>;

  const script = (args: string[], more: Record<string, string> = {}) =>
    spawnSync('bash', args, {
      cwd: join(__dirname, '..'),
      encoding: 'utf8',
      env: {
        ...process.env,
        ...env,
        EASY_ANDROID_UPLOAD_CERTIFICATE: own.certificate,
        ...more,
      },
    });
  const sign = (more: Record<string, string> = {}) =>
    script(['distribution/build-android.sh', 'sign', 'production', '7'], {
      RUNNER_ENVIRONMENT: 'github-hosted',
      EASY_ANDROID_UPLOAD_KEY: own.key,
      EASY_BUILD_DIR: folder,
      EASY_COMPILED_SHA256: createHash('sha256')
        .update(readFileSync(join(build, 'unsigned.aab')))
        .digest('hex'),
      ...more,
    });
  const check = (more?: Record<string, string>) =>
    script(
      ['distribution/check-aab-signature.sh', join(build, 'signed.aab')],
      more
    );

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'easy-signing-'));
    own = makeKey('own');
    other = makeKey('other');
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  const compiled = (extra: Record<string, unknown>, code?: string) => {
    build = join(folder, 'android-production-7');
    rmSync(build, { recursive: true, force: true });
    mkdirSync(join(build, 'base/assets'), { recursive: true });
    writeFileSync(
      join(build, 'base/assets/app.config'),
      JSON.stringify({
        name: 'EASY Learning Center',
        version,
        ios: { bundleIdentifier: id, buildNumber: '7' },
        android: { package: id, versionCode: 7 },
        extra,
      })
    );
    if (code) {
      writeFileSync(join(build, 'base/assets/index.android.bundle'), code);
    }
    tool('zip', ['-qr', 'unsigned.aab', 'base'], build);
  };
  const signIn = '/api/v1/auth/password-login';
  const family = 'EASY_OFFLINE_FAMILY_V1 parent@example.test';
  beforeEach(() => compiled(reviewed, signIn));

  test('signs with the given key and prints no part of it', () => {
    const result = sign();
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(check().status).toBe(0);
    const secret = own.key.split('\n')[1]!;
    expect(result.stdout + result.stderr).not.toContain(secret);
  });

  test('refuses a file the compile job did not report', () => {
    const result = sign({ EASY_COMPILED_SHA256: '0'.repeat(64) });
    expect(result.stderr).toContain('not the file the compile job reported');
    expect(existsSync(join(build, 'signed.aab'))).toBe(false);
  });

  test('refuses a key that does not belong to the certificate', () => {
    const result = sign({ EASY_ANDROID_UPLOAD_KEY: other.key });
    expect(result.stderr).toContain('does not belong to the certificate');
  });

  test('refuses another server even when the variable names it too', () => {
    compiled(
      { ...reviewed, supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL },
      signIn
    );
    const result = sign();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('supabaseUrl is https://db.example.test');
    expect(existsSync(join(build, 'signed.aab'))).toBe(false);
  });

  test('signs a sample app only when it holds no server', () => {
    const sample = { EASY_ANDROID_SAMPLE: 'true' };
    compiled({}, family);
    expect(sign(sample).status).toBe(0);
    for (const [extra, code] of [
      [{ apiBaseUrl: reviewed.apiBaseUrl }, family],
      [{}, family + reviewed.supabasePublishableKey],
      // Without the marker it is a connected app that lacks its servers.
      [{}, signIn],
      [{}, 'other'],
    ] as const) {
      compiled({ ...extra }, code);
      expect(sign(sample).status).not.toBe(0);
      expect(existsSync(join(build, 'signed.aab'))).toBe(false);
    }
  });

  test('signs the sample family next to a sign-in only in a staff app', () => {
    const staff = { EASY_STAFF_SAMPLE: 'true' };
    compiled({ ...reviewed, staffSample: true }, signIn + family);
    expect(sign(staff).status).toBe(0);
    for (const [extra, code, problem] of [
      [reviewed, signIn + family, 'staff sample is'],
      [{ ...reviewed, staffSample: true }, signIn, 'this is the connected app'],
    ] as const) {
      compiled({ ...extra }, code);
      const result = sign(staff);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(problem);
      expect(existsSync(join(build, 'signed.aab'))).toBe(false);
    }
  });

  test('refuses every app that was not asked for', () => {
    const asked = {
      connected: {},
      staff: { EASY_STAFF_SAMPLE: 'true' },
      sample: { EASY_ANDROID_SAMPLE: 'true' },
    };
    const files = {
      connected: [reviewed, signIn],
      staff: [{ ...reviewed, staffSample: true }, signIn + family],
      sample: [{}, family],
    } as const;
    for (const [found, [extra, code]] of Object.entries(files)) {
      for (const [expected, settings] of Object.entries(asked)) {
        if (found === expected) continue;
        compiled({ ...extra }, code);
        const result = sign(settings);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(
          `this is the ${found} app, expected the ${expected} app`
        );
        expect(existsSync(join(build, 'signed.aab'))).toBe(false);
      }
    }
  });

  test('the check refuses another signer, added files and no signature', () => {
    expect(sign().status).toBe(0);
    const wrong = check({ EASY_ANDROID_UPLOAD_CERTIFICATE: other.certificate });
    expect(wrong.stderr).toContain('signed by');

    writeFileSync(join(build, 'added.txt'), 'added after signing');
    tool('zip', ['-q', 'signed.aab', 'added.txt'], build);
    expect(check().stderr).toContain('files added after signing');

    writeFileSync(
      join(build, 'signed.aab'),
      readFileSync(join(build, 'unsigned.aab'))
    );
    expect(check().stderr).toContain('not signed');
  });
});
