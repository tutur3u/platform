import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import identity from '../distribution/identity.json';
import { version } from '../package.json';

type Kind = 'sample' | 'staff' | 'connected';
const { embeddedConfigProblems, bundleProblems } =
  require('../distribution/check-embedded-config') as {
    embeddedConfigProblems: (
      config: unknown,
      expected: {
        flavor: string;
        buildNumber: string;
        kind: Kind;
      }
    ) => string[];
    bundleProblems: (bundle: Buffer, kind: Kind) => string[];
  };

// What a build would take from variables. None of it is a reviewed value.
const env = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.test',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic',
  API_BASE_URL: 'https://platform.example.test',
  TURNSTILE_SITE_KEY: 'synthetic-site-key',
  TURNSTILE_BASE_URL: 'https://check.example.test',
};
const reviewed = identity.flavors.production.publicConfig;
const expected = {
  flavor: 'production',
  buildNumber: '7',
  kind: 'connected' as Kind,
};
const built = {
  name: 'EASY Learning Center',
  version,
  ios: {
    bundleIdentifier: 'com.tuturuuu.partner.easylearningcenter',
    buildNumber: '7',
  },
  android: {
    package: 'com.tuturuuu.partner.easylearningcenter',
    versionCode: 7,
  },
  extra: { ...reviewed },
};

test('names the launch test bundle independently of project defaults', () => {
  const script = join(__dirname, '../distribution/launch-project.rb');
  expect(readFileSync(script, 'utf8')).toContain(
    "settings['PRODUCT_NAME'] = '$(TARGET_NAME)'"
  );
});

describe('configuration inside a built app', () => {
  test('passes when it is what was meant to be built', () => {
    expect(embeddedConfigProblems(built, expected)).toEqual([]);
  });

  test.each([
    [
      'one wrong letter in the ID',
      {
        ios: {
          ...built.ios,
          bundleIdentifier: 'com.tuturuuu.partner.easylearningcentre',
        },
      },
      'iOS ID',
    ],
    [
      'another build number',
      { android: { ...built.android, versionCode: 6 } },
      'Android build number',
    ],
  ])('reports %s', (_, change, problem) => {
    expect(embeddedConfigProblems({ ...built, ...change }, expected)).toEqual([
      expect.stringContaining(problem),
    ]);
  });

  test.each(Object.keys(reviewed))('reports another or no %s', (name) => {
    for (const value of ['https://other.example.test', undefined]) {
      const extra = { ...reviewed, [name]: value };
      expect(embeddedConfigProblems({ ...built, extra }, expected)).toEqual([
        expect.stringContaining(`${name} is ${value}, expected`),
      ]);
    }
  });

  test('a sample app passes only without any server', () => {
    const sample = { ...expected, kind: 'sample' as Kind };
    expect(embeddedConfigProblems({ ...built, extra: {} }, sample)).toEqual([]);
    // The same file is no connected app.
    expect(
      embeddedConfigProblems({ ...built, extra: {} }, expected)
    ).toHaveLength(Object.keys(reviewed).length);
    for (const [name, value] of Object.entries(reviewed)) {
      const extra = { [name]: value };
      expect(embeddedConfigProblems({ ...built, extra }, sample)).toContain(
        `the sample app contains ${name}`
      );
      expect(
        embeddedConfigProblems({ ...built, extra: { other: value } }, sample)
      ).toContain(`the sample app contains ${name}`);
    }
    const extra = { other: 'https://other.example.test' };
    expect(embeddedConfigProblems({ ...built, extra }, sample)).toEqual([
      'the sample app contains an address',
    ]);
  });

  test('only the staff app says that it can show the sample family', () => {
    const staff = { ...expected, kind: 'staff' as Kind };
    const marked = { ...built, extra: { ...reviewed, staffSample: true } };
    expect(embeddedConfigProblems(marked, staff)).toEqual([]);
    expect(embeddedConfigProblems(marked, expected)).toEqual([
      'staff sample is true, expected false',
    ]);
    expect(embeddedConfigProblems(built, staff)).toEqual([
      'staff sample is false, expected true',
    ]);
    // It is a connected app, so its servers are compared as well.
    const extra = { ...marked.extra, apiBaseUrl: 'https://other.example.test' };
    expect(embeddedConfigProblems({ ...built, extra }, staff)).toHaveLength(1);
  });

  const family = 'EASY_OFFLINE_FAMILY_V1\0parent@example.test';
  const signIn = '/api/v1/auth/password-login';
  const code = (...text: string[]) => Buffer.from(`\0${text.join('\0')}\0`);

  test("a sample app's code names no server either", () => {
    expect(
      bundleProblems(code(family, 'https://tuturuuu.com/privacy'), 'sample')
    ).toEqual([]);
    for (const text of [
      new URL(reviewed.supabaseUrl).host,
      reviewed.supabasePublishableKey,
      reviewed.turnstileSiteKey,
      signIn,
    ]) {
      expect(bundleProblems(code(family, text), 'sample')).toHaveLength(1);
    }
  });

  test("a parents' app refuses every part of the sample family", () => {
    expect(bundleProblems(code(signIn), 'connected')).toEqual([]);
    for (const part of family.split('\0')) {
      expect(bundleProblems(code(signIn, part), 'connected')).toEqual([
        `the code contains ${part}`,
      ]);
    }
    expect(bundleProblems(code('other'), 'connected')).toHaveLength(1);
  });

  test('a staff app needs both the sign-in and the sample family', () => {
    expect(bundleProblems(code(signIn, family), 'staff')).toEqual([]);
    expect(bundleProblems(code(signIn), 'staff')).toHaveLength(2);
    expect(bundleProblems(code(family), 'staff')).toHaveLength(1);
  });

  test('the reviewed servers use HTTPS', () => {
    for (const name of [
      'supabaseUrl',
      'apiBaseUrl',
      'turnstileBaseUrl',
    ] as const) {
      expect(reviewed[name]).toMatch(/^https:\/\//);
    }
  });

  test('refuses a build whose servers nobody reviewed', () => {
    expect(
      embeddedConfigProblems(built, { ...expected, flavor: 'staging' })
    ).toEqual(['no reviewed servers for staging']);
  });
});

// No tool that could build is on this PATH, whatever a script decides.
const run = (
  script: string,
  args: string[],
  more: Record<string, string> = {}
) =>
  spawnSync('bash', [join('distribution', script), ...args], {
    cwd: join(__dirname, '..'),
    encoding: 'utf8',
    env: {
      ...env,
      NODE_ENV: 'test',
      PATH: '/usr/bin:/bin',
      EASY_BUILD_DIR: '/nonexistent/easy',
      ...more,
    },
  });

describe.each(['build-android.sh', 'build-ios.sh'])('%s', (script) => {
  test.each([
    'EASY_ANDROID_UPLOAD_KEY',
    'EASY_APPLE_DISTRIBUTION_KEY',
    'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
    'MOBILE_DEPLOYMENT_CI_TOKEN',
    'APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH',
    'APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD',
    'MAC_STORE_ASC_PRIVATE_KEY',
    'ANDROID_KEYSTORE_PATH',
  ])('never compiles next to %s', (name) => {
    const result = run(script, ['compile', 'production', '7'], { [name]: 'x' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`do not compile next to ${name}`);
  });

  test('signs only on a GitHub-hosted runner', () => {
    const result = run(script, ['sign', 'production', '7'], {
      RUNNER_ENVIRONMENT: 'self-hosted',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('GitHub-hosted');
  });

  test.each([
    [['compile', 'development', '7'], 'unknown store flavor'],
    [['compile', 'production', '07'], 'whole number'],
    [['upload', 'production', '7'], 'unknown step'],
  ])('refuses %j', (args, message) => {
    const result = run(script, args);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
  });
});

describe('the app a build is for', () => {
  const kind = (sample: string, staff?: string) =>
    spawnSync(
      'bash',
      [
        '-c',
        'set -euo pipefail; source distribution/common.sh; kind="$(app_kind "$1")"; entry_of "$kind"',
        'bash',
        sample,
      ],
      {
        cwd: join(__dirname, '..'),
        encoding: 'utf8',
        env: {
          NODE_ENV: 'test',
          PATH: '/usr/bin:/bin',
          ...(staff !== undefined && { EASY_STAFF_SAMPLE: staff }),
        },
      }
    );

  test('is for parents unless a setting says otherwise', () => {
    expect(kind('false').stdout).toBe('index.tsx\n');
    expect(kind('false', 'false').stdout).toBe('index.tsx\n');
    expect(kind('false', 'true').stdout).toBe('staff.tsx\n');
    expect(kind('true').stdout).toBe('internal.tsx\n');
    for (const [sample, staff] of [
      ['true', 'true'],
      ['false', 'yes'],
      ['yes', 'false'],
    ] as const) {
      const result = kind(sample, staff);
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
    }
  });

  test('an iPhone build outside testers can get never has the family', () => {
    const result = run('build-ios.sh', ['compile', 'production', '7'], {
      EASY_STAFF_SAMPLE: 'true',
      EASY_TESTFLIGHT_INTERNAL_ONLY: 'false',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('requires internal TestFlight');
  });

  /** Every file of the app that Metro would follow from an entry. */
  const filesFrom = (entry: string) => {
    const root = join(__dirname, '..');
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = readFileSync(join(root, file), 'utf8');
      for (const [, path] of text.matchAll(
        /(?:from|import|require\(|import\()\s*'(\.[^']+)'/g
      )) {
        const base = join(dirname(file), path!);
        const found = [base, `${base}.ts`, `${base}.tsx`].find(
          (name) => /\.\w+$/.test(name) && existsSync(join(root, name))
        );
        if (!found) throw new Error(`${file} imports an unknown ${path}`);
        if (/\.tsx?$/.test(found)) visit(found);
      }
    };
    visit(entry);
    return [...seen];
  };

  test('only the sample and staff entries reach the sample family', () => {
    const internal = (entry: string) =>
      filesFrom(entry).filter((file) => file.startsWith('src/internal/'));
    expect(filesFrom('index.tsx')).toContain('src/ui/login-screen.tsx');
    expect(internal('index.tsx')).toEqual([]);
    expect(internal('staff.tsx')).toEqual(internal('internal.tsx'));
    expect(internal('staff.tsx')).toContain('src/internal/family.ts');
    expect(filesFrom('internal.tsx')).not.toContain('src/services.ts');
  });
});

describe('compiled iPhone archive', () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'easy-archive-'));
    mkdirSync(join(folder, 'ios-production-7/EASY.xcarchive'), {
      recursive: true,
    });
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  test.each<[string, string, (build: string) => void]>([
    [
      'a link',
      'links or special files',
      (build) => symlinkSync('/etc', join(build, 'EASY.xcarchive/link')),
    ],
    [
      'a file beside the app',
      'other files',
      (build) => writeFileSync(join(build, 'profile'), ''),
    ],
  ])('with %s never reaches the signing key', (_name, message, change) => {
    const build = join(folder, 'ios-production-7');
    change(build);
    const archive = join(folder, 'unsigned.tar.gz');
    spawnSync('tar', ['-czf', archive, '-C', build, ...readdirSync(build)]);
    renameSync(archive, join(build, 'unsigned.tar.gz'));
    const result = run('build-ios.sh', ['sign', 'production', '7'], {
      RUNNER_ENVIRONMENT: 'github-hosted',
      EASY_BUILD_DIR: folder,
      EASY_COMPILED_SHA256: createHash('sha256')
        .update(readFileSync(join(build, 'unsigned.tar.gz')))
        .digest('hex'),
      EASY_APPLE_DISTRIBUTION_KEY: '-----BEGIN PRIVATE KEY-----',
      EASY_APPLE_CERTIFICATE: 'synthetic',
      EASY_APPLE_PROFILE: 'synthetic',
      EASY_APPLE_TEAM_ID: 'SYNTHETIC1',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
  });
});
