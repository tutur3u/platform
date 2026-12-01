import { createHash } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCredentialStore } from '../credential-store';
import { runUpskiiCommand } from './index';
import { looksLikeSecret, parseSettingsPayload } from './settings-payload';

const tempDirs: string[] = [];
afterEach(async () => {
  process.exitCode = undefined;
  while (tempDirs.length > 0)
    await rm(tempDirs.pop()!, { force: true, recursive: true });
});

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'ttr-upskii-settings-'));
  tempDirs.push(dir);
  return dir;
}

function dummyBytes(label: string, index: number, length: number) {
  return createHash('sha256')
    .update(`settings-screening-fixture:${label}:${index}`)
    .digest()
    .subarray(0, length);
}

function encodeBase32(bytes: Buffer) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let output = '';
  let buffered = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffered = (buffered << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += alphabet[(buffered >>> bits) & 31];
    }
  }
  if (bits > 0) output += alphabet[(buffered << (5 - bits)) & 31];
  return output;
}

function percentEncode(value: string) {
  return Array.from(
    value,
    (char) => `%${char.charCodeAt(0).toString(16)}`
  ).join('');
}

describe('parseSettingsPayload', () => {
  it.each([
    [
      'tutor',
      {
        tone: 'warm',
        responseLanguage: 'match_learner',
        hintLevel: 'step',
        teachingStyle: 'socratic',
      },
    ],
    ['voice', { voice: 'Kore', pace: 'normal', language: 'vi' }],
    ['voice', { reset: true }],
    ['models', { task: 'tutor', connectionId: null }],
    [
      'assessment',
      {
        gradingStrictness: 'balanced',
        feedbackStyle: 'guided',
        rubricDefault: 'criteria',
        expectedRevision: null,
      },
    ],
    ['class', { classId: 'cls-1', title: 'Physics', keywordTags: ['a'] }],
    ['class', { classId: 'cls-1', regenerateJoinCode: true }],
    ['membership', { classId: 'cls-1', role: 'student', userId: 'user-1' }],
    ['display', { hideVersionBadge: true }],
    ['profile', { section: 'about', headline: 'Teacher', bio: 'Hello' }],
    [
      'profile',
      {
        section: 'section',
        item: { type: 'link', title: 'Site', url: 'https://example.com' },
      },
    ],
  ])('accepts a valid %s payload', (section, payload) => {
    expect(parseSettingsPayload(payload, 'payload', section)).toEqual(payload);
  });

  it.each([
    ['an array', 'membership', [{ a: 1 }]],
    ['a scalar', 'membership', 'x'],
    ['an empty object', 'display', {}],
    ['a prototype key', 'display', JSON.parse('{"__proto__":{"admin":true}}')],
    ['a class instance', 'class', { classId: 'c', title: new Date(0) }],
    ['nesting beyond three levels', 'class', { a: { b: { c: { d: 1 } } } }],
    ['a non-finite number', 'profile', { section: 'section', a: Infinity }],
    [
      'an unknown key',
      'tutor',
      {
        tone: 'warm',
        responseLanguage: 'vi',
        hintLevel: 'step',
        teachingStyle: 'direct',
        webhook: 'https://example.com',
      },
    ],
    ['a missing field', 'tutor', { tone: 'warm' }],
    ['a wrong type', 'display', { hideVersionBadge: 'yes' }],
    [
      'an out-of-range enum',
      'voice',
      { voice: 'Robot', pace: 'normal', language: 'vi' },
    ],
    ['a profile section the endpoint lacks', 'profile', { section: 'billing' }],
    [
      'a class key the endpoint ignores',
      'class',
      { classId: 'c', ownerId: 'u' },
    ],
  ])('refuses %s', (_label, section, input) => {
    expect(() => parseSettingsPayload(input, 'payload', section)).toThrow(
      /settings/u
    );
  });

  it('refuses a section with no update endpoint', () => {
    expect(() =>
      parseSettingsPayload({ seats: 1 }, 'payload', 'seats')
    ).toThrow(/no update endpoint/u);
  });

  const secrets = [
    ['a private key', '-----BEGIN RSA PRIVATE KEY-----'],
    ['a JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2ln'],
    ['a provider key', 'sk-proj-' + 'a1B2c3D4e5F6g7H8i9J0'],
    ['a GitHub token', 'ghp_' + 'A'.repeat(36)],
    ['an AWS key', 'AKIA' + 'ABCDEFGHIJKLMNOP'],
    ['a Google key', 'AIza' + 'b'.repeat(35)],
    ['a bearer header', 'Bearer abcdefghijklmnopqrstuvwxyz'],
    ['a session cookie', 'upskii.session_token=abc'],
    ['an assignment', 'api_key=' + 'abcdefgh12345'],
    ['high-entropy key material', 'Zx9' + 'aB3cD4eF5gH6iJ7kL8mN9oP0qR1sT2u'],
    ['a certificate', '-----BEGIN CERTIFICATE-----'],
    ['an OpenSSH key', '-----BEGIN OPENSSH PRIVATE KEY-----'],
    ['a JWT without a signature', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIx'],
    ['an unlabelled sk- key', 'sk-ant-api03-' + 'x7Kq-2mPz_9vR4'],
    ['32 hex characters', 'a3f9c2e1b7d84f6a' + '9e0c1d2b3a4f5e6d'],
    ['64 hex characters', '0123456789abcdef'.repeat(4)],
    ['a base64 value', 'dGhpcyBpcyBhIHNlY3Jl' + 'dCB2YWx1ZSBmb3IgdGVzdA=='],
    ['a base64url value', 'q3Zp8_wL-1nTk2Rx' + 'Vb7Jc0yHm4Ds9Ga6'],
    ['a lower-case base32 value', 'k4tz9q2m7x1p8w3n' + '6v5b0c2r9d4f7g1h'],
    [
      'key material next to a UUID',
      '8f14e45f-ceea-467f-a0e6-8a5b3c9d2e1f/' +
        'q3Zp8wL1nTk2RxVb' +
        '7Jc0yHm4Ds9Ga6Ue',
    ],
  ] as const;

  it.each(secrets)(
    'refuses %s in any value without echoing it',
    (_label, secret) => {
      const attempt = () =>
        parseSettingsPayload(
          { section: 'about', bio: 'note ' + secret },
          'payload',
          'profile'
        );
      expect(attempt).toThrow(/looks like a credential/u);
      try {
        attempt();
      } catch (error) {
        expect(String((error as Error).message)).not.toContain(secret);
      }
    }
  );

  const generatedShapes = [
    ['Base32 80-bit', 10, 'base32'],
    ['Base32 104-bit', 13, 'base32'],
    ['Base32 160-bit', 20, 'base32'],
    ['Base64url 128-bit', 16, 'base64url'],
    ['Base64url 160-bit', 20, 'base64url'],
    ['hex 128-bit', 16, 'hex'],
    ['hex 256-bit', 32, 'hex'],
  ] as const;

  it.each(generatedShapes)(
    'refuses all 4096 generated %s values',
    (label, length, encoding) => {
      let accepted = 0;
      for (let index = 0; index < 4096; index += 1) {
        const bytes = dummyBytes(label, index, length);
        const value =
          encoding === 'base32'
            ? encodeBase32(bytes)
            : bytes.toString(encoding);
        if (!looksLikeSecret(value)) accepted += 1;
      }
      expect(accepted).toBe(0);
    }
  );

  it('refuses a canonical 128-bit Base64url value with lowercase slug syntax', () => {
    const generated = dummyBytes('lowercase-url', 0, 16)
      .toString('base64url')
      .toLowerCase()
      .replace(/[-_]/gu, 'a');
    const value = `7${generated.slice(1, 8)}-8${generated.slice(10, 21)}g`;
    const bytes = Buffer.from(value, 'base64url');
    expect(bytes).toHaveLength(16);
    expect(bytes.toString('base64url')).toBe(value);
    expect(() =>
      parseSettingsPayload(
        { section: 'teaching', subjects: [value] },
        'payload',
        'profile'
      )
    ).toThrow(/looks like a credential/u);
  });

  it('accepts alphabetic compounds made from ordinary words in CamelCase', () => {
    const prefixes = [
      'Academic',
      'Assessment',
      'Classroom',
      'Collaborative',
      'Computational',
      'Differentiated',
      'Educational',
      'Elementary',
      'Interdisciplinary',
      'Instructional',
      'Longitudinal',
      'Professional',
      'Qualitative',
      'Quantitative',
    ];
    const suffixes = [
      'Accessibility',
      'Accountability',
      'Analysis',
      'Architecture',
      'Bibliography',
      'Collaboration',
      'Communication',
      'Comprehension',
      'Documentation',
      'Evaluation',
      'Experimentation',
      'Implementation',
      'Instruction',
      'Learning',
      'Management',
      'Planning',
      'Reflection',
      'Research',
      'Strategies',
      'Workflow',
    ];
    const compounds = prefixes
      .flatMap((prefix) => suffixes.map((suffix) => prefix + suffix))
      .filter((word) => word.length >= 22);
    expect(compounds).toHaveLength(183);
    expect(compounds.filter((word) => looksLikeSecret(word))).toEqual([]);
  });

  it('refuses a credential-shaped key name and never echoes it', () => {
    const key = 'ghp_' + 'A'.repeat(36);
    expect(() =>
      parseSettingsPayload({ [key]: true }, 'payload', 'display')
    ).toThrow(/looks like a credential/u);
  });

  it('never echoes an unrecognised key name, only a count', () => {
    const key = 'operatorPrivateNote';
    const attempt = () =>
      parseSettingsPayload(
        { hideVersionBadge: true, [key]: 'x', otherNote: 'y' },
        'payload',
        'display'
      );
    expect(attempt).toThrow(/2 unknown keys/u);
    try {
      attempt();
    } catch (error) {
      const message = String((error as Error).message);
      expect(message).not.toContain(key);
      expect(message).not.toContain('otherNote');
    }
  });

  it('never echoes the name of an invalid field or section', () => {
    try {
      parseSettingsPayload({ tone: 'warm' }, 'payload', 'tutor');
      expect.unreachable();
    } catch (error) {
      const message = String((error as Error).message);
      expect(message).toContain('3 invalid or missing fields');
      expect(message).not.toMatch(/responseLanguage|hintLevel/u);
    }
    try {
      parseSettingsPayload({ a: 1 }, 'payload', 'operator-note-x');
      expect.unreachable();
    } catch (error) {
      expect(String((error as Error).message)).not.toContain('operator-note-x');
    }
  });

  it('accepts a profile item description up to 4,000 characters, the Upskii limit', () => {
    const item = (description: string) => ({
      section: 'section',
      item: { type: 'experience', title: 'Teacher', description },
    });
    const longest = 'Lesson notes. '.repeat(286).slice(0, 4000);
    expect(longest).toHaveLength(4000);
    expect(parseSettingsPayload(item(longest), 'payload', 'profile')).toEqual(
      item(longest)
    );
    expect(() =>
      parseSettingsPayload(item(longest + 'x'), 'payload', 'profile')
    ).toThrow(/1 invalid or missing field\b/u);
  });

  it('refuses free text beyond its length cap', () => {
    expect(() =>
      parseSettingsPayload(
        { section: 'about', headline: 'a '.repeat(101) },
        'payload',
        'profile'
      )
    ).toThrow(/1 invalid or missing field\b/u);
  });

  it('keeps ordinary prose, slugs and identifiers', () => {
    for (const bio of [
      'courses/2024/math/grade10/lesson12/intro',
      'project-status-meeting',
      'project_status_meeting',
      'institutionalizations',
      'INSTITUTIONALIZATIONS',
      'INTERNATIONALIZATION',
      'WORKSHOP MATERIALS',
      'psychopharmacological',
      'lesson-plan-week-12-unit-3-fractions-and-decimals',
      'introduction-to-quadratic-equations-2024',
      'Lớp 10A1 học kỳ 2 năm học 2025-2026, chương trình chuẩn',
      'Teaching physics-and-chemistry-for-grade-ten-students-in-hanoi',
      'Visit https://example.com/teachers/some-long-path-name-with-words',
      'Visit https://example.com/teachers/@teacher',
      'Read [the lesson](https://example.com/guides/project-status-meeting?topic=linear-equations#sample-exercises).',
      'Read example.com/lessons?topic=linear-equations#sample-exercises.',
      'Lesson topic=linear-equations.',
      '8f14e45f-ceea-467f-a0e6-8a5b3c9d2e1f',
    ])
      expect(
        parseSettingsPayload({ section: 'about', bio }, 'payload', 'profile')
      ).toEqual({ section: 'about', bio });
  });
});

async function execSettings(args: string[]) {
  process.exitCode = undefined;
  const homeDir = await makeTempDir();
  const store = createCredentialStore({ env: {}, homeDir, platform: 'linux' });
  await store.set({
    backend: 'file',
    env: 'staging',
    family: 'upskii-user',
    profile: 'default',
    scopes: ['upskii:profile:read', 'upskii:settings:write'],
    secret: 'upskii.session_token=fixture-settings-session',
  });
  let stdout = '';
  let stderr = '';
  let requests = 0;
  await runUpskiiCommand(
    ['settings', 'update', ...args, '--env', 'staging', '--yes', '--json'],
    {
      credentialStore: store,
      envVars: {},
      fetch: async () => {
        requests += 1;
        return Response.json({ ok: true });
      },
      write: (chunk) => {
        stdout += chunk;
      },
      writeErr: (chunk) => {
        stderr += chunk;
      },
    }
  );
  return { exitCode: process.exitCode, requests, stderr, stdout };
}

describe('ttr external upskii settings update refuses credentials before apply', () => {
  it('applies a valid profile payload containing prose and a URL', async () => {
    const result = await execSettings([
      '--section',
      'profile',
      '--json-payload',
      JSON.stringify({
        section: 'about',
        bio: 'Find psychopharmacological and interoperability lessons at https://example.test/teaching/project-status-meeting.',
      }),
    ]);
    expect(result.stderr).toBe('');
    expect(result.requests).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ applied: true });
  });

  it('applies a profile slug at the canonical length of a 16-byte Base64url token', async () => {
    const result = await execSettings([
      '--section',
      'profile',
      '--json-payload',
      JSON.stringify({
        section: 'identity',
        publicSlug: 'project-status-meeting',
      }),
    ]);
    expect(result.stderr).toBe('');
    expect(result.requests).toBe(1);
  });

  const linkValue = dummyBytes('url', 0, 20).toString('base64url');
  const encodedLinkValue = percentEncode(linkValue);
  const linkOrigin = 'https://example.test';

  it.each([
    ['assignment', `reference=${linkValue}`],
    ['query', `${linkOrigin}/lessons?ref=${linkValue}`],
    [
      'repeated query',
      `${linkOrigin}/lessons?ref=ordinary&ref=${encodedLinkValue}`,
    ],
    ['path', `${linkOrigin}/lessons/${encodedLinkValue}/intro`],
    ['fragment', `${linkOrigin}/lessons#${encodedLinkValue}`],
    [
      'fragment assignment',
      `${linkOrigin}/lessons#section=${encodedLinkValue}`,
    ],
    ['scheme-less query', `zoom.us/j/qa-room?pwd=${encodedLinkValue}`],
    ['scheme-less fragment', `calendly.com/qa#invite=${encodedLinkValue}`],
  ])(
    'refuses a credential in a %s before any request',
    async (_component, value) => {
      const result = await execSettings([
        '--section',
        'profile',
        '--json-payload',
        JSON.stringify({ section: 'about', bio: `Review (${value}) today.` }),
      ]);
      expect(result.requests).toBe(0);
      expect(result.stderr).toContain('SECRET_IN_SETTINGS_PAYLOAD');
      expect(result.stderr.includes(linkValue)).toBe(false);
      expect(result.stderr.includes(encodedLinkValue)).toBe(false);
      expect(result.stdout).toBe('');
    }
  );

  it('uses fixed stderr for an invalid section', async () => {
    const value = 'private-section-argument';
    const result = await execSettings([
      '--section',
      value,
      '--json-payload',
      '{"hideVersionBadge":true}',
    ]);
    expect(result.stderr).toContain('INVALID_SETTINGS_SECTION');
    expect(result.stderr).not.toContain(value);
    expect(result.stdout).not.toContain(value);
    expect(result.requests).toBe(0);
  });

  it.each([
    ['digit-free base64', 'QabcDefGhijKlmNo' + 'PqrStuVwxYzAbCde'],
    [
      'unpadded 128-bit base64',
      Buffer.alloc(16, 1).toString('base64').slice(0, 22),
    ],
    ['unpadded 128-bit base64url', Buffer.alloc(16, 255).toString('base64url')],
    ['padded 128-bit base64', Buffer.alloc(16, 1).toString('base64')],
    ['base32 seed', 'JBSWYUBPEHPKZQVT' + 'ONSWOMZUGRJXKZLS'],
    ['short base32 seed', 'JBSWYUBPEHPKZQVT'],
    ['low-variety base32 seed', 'AB'.repeat(8)],
    ['low-variety 128-bit base32 seed', 'AB'.repeat(12) + 'AA'],
    ['low-variety 160-bit base32 seed', 'GH'.repeat(16)],
    ['padded short base32 seed', 'ab'.repeat(8) + 'aa======'],
    ['short base32 seed with digits', 'a2'.repeat(8)],
    ['AWS temporary key ID shape', 'ASIA' + 'Z'.repeat(16)],
    ['AWS permanent key ID shape', 'AKIA' + 'Z'.repeat(16)],
    ['PEM header', '-----BEGIN PRIVATE KEY-----'],
    ['JWT shape', 'eyJ' + 'a'.repeat(6) + '.' + 'b'.repeat(6) + '.fixture'],
    ['provider key shape', 'sk-' + 'a'.repeat(12)],
    [
      'digit-free lower-case base32 seed',
      'jbswyubpehpkzqvt' + 'onswomzugrjxkzls',
    ],
    ['hex without digits', 'fabadceabedacdef' + 'dbfacedbadcafeed'],
    ['URL-safe token', 'qZp_wL-QnTkRxVbJc' + 'yHmDsGaUe_PxWzA'],
    ['provider prefix', 'whsec_' + 'abcdefghijklmnopqrstuvwxyz'],
    ['structured credential assignment', '{"client_secret":"short-value"}'],
  ])('refuses %s without echoing it', async (_format, value) => {
    const result = await execSettings([
      '--section',
      'profile',
      '--json-payload',
      JSON.stringify({ section: 'about', bio: value }),
    ]);
    expect(result.stderr).toContain('SECRET_IN_SETTINGS_PAYLOAD');
    expect(result.stderr).not.toContain(value);
    expect(result.stdout).not.toContain(value);
    expect(result.requests).toBe(0);
  });

  it.each([
    ['20-byte unpadded Base64url in bio', 'A'.repeat(22) + '9k_wQ', 'bio'],
    ['64-byte unpadded Base64url in a list', 'Z'.repeat(80) + '9k_wAA', 'list'],
    ['13-byte lowercase Base32 in bio', 'jbswyubpehpkzqvtonswu', 'bio'],
    ['24 hex characters in bio', 'a3f9c2e1b7d84f6a9e0c1d2b', 'bio'],
    [
      'URL with password userinfo in a link',
      'https://fixture-user:fixture-pass@example.test/lessons',
      'link',
    ],
    [
      'URL with encoded password userinfo in bio',
      'https://fixture-user:fixture%40pass@example.test',
      'bio',
    ],
  ])('refuses %s before any request', async (_format, value, field) => {
    const payload =
      field === 'list'
        ? { section: 'teaching', subjects: [value] }
        : field === 'link'
          ? {
              section: 'section',
              item: { type: 'link', title: 'Site', url: value },
            }
          : { section: 'about', bio: `Review ${value} today.` };
    const result = await execSettings([
      '--section',
      'profile',
      '--json-payload',
      JSON.stringify(payload),
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('SECRET_IN_SETTINGS_PAYLOAD');
    expect(result.stderr).not.toContain(value);
    expect(result.stderr).not.toContain('fixture-user');
    expect(result.stderr).not.toContain('fixture-pass');
    expect(result.stdout).toBe('');
    expect(result.requests).toBe(0);
  });

  it('refuses structured credential fields of any type without echoing them', async () => {
    const result = await execSettings([
      '--section',
      'profile',
      '--json-payload',
      JSON.stringify({
        section: 'section',
        item: { type: 'link', title: 'Lesson', privateKey: { value: 1 } },
      }),
    ]);
    expect(result.stderr).toContain('SECRET_IN_SETTINGS_PAYLOAD');
    expect(result.stderr).not.toContain('privateKey');
    expect(result.requests).toBe(0);
  });
});

describe('ttr external upskii settings update --file', () => {
  it.skipIf(typeof process.getuid !== 'function')(
    'refuses a group- or world-writable payload file before any request',
    async () => {
      const file = join(await makeTempDir(), 'settings.json');
      await writeFile(file, JSON.stringify({ hideVersionBadge: true }));
      await chmod(file, 0o664);
      const result = await execSettings(['--file', file]);
      expect(result.exitCode).not.toBeUndefined();
      expect(result.stderr).toContain('FILE_UNREADABLE');
      expect(result.requests).toBe(0);
    }
  );

  it('refuses a malformed group-readable payload before any request', async () => {
    const file = join(await makeTempDir(), 'settings.json');
    await writeFile(file, JSON.stringify({ a: { b: { c: { d: 1 } } } }));
    await chmod(file, 0o644);
    const result = await execSettings(['--file', file]);
    expect(result.stderr).toContain('INVALID_JSON_PAYLOAD');
    expect(result.requests).toBe(0);
  });

  it('applies a valid group-readable payload', async () => {
    const file = join(await makeTempDir(), 'settings.json');
    await writeFile(
      file,
      JSON.stringify({ classId: 'cls-1', role: 'student', userId: 'user-1' })
    );
    await chmod(file, 0o644);
    const result = await execSettings(['--file', file]);
    expect(result.exitCode).toBeUndefined();
    expect(result.requests).toBeGreaterThan(0);
  });

  it('refuses a credential-bearing payload file before any request', async () => {
    const file = join(await makeTempDir(), 'settings.json');
    await writeFile(
      file,
      JSON.stringify({
        classId: 'cls-1',
        role: 'student',
        userId: 'ghp_' + 'A'.repeat(36),
      })
    );
    await chmod(file, 0o600);
    const result = await execSettings(['--file', file]);
    expect(result.stderr).toContain('SECRET_IN_SETTINGS_PAYLOAD');
    expect(result.stderr).not.toContain('A'.repeat(36));
    expect(result.requests).toBe(0);
  });

  it('refuses an object of another shape before any request', async () => {
    const file = join(await makeTempDir(), 'settings.json');
    await writeFile(file, JSON.stringify({ webhookUrl: 'https://x.test' }));
    await chmod(file, 0o600);
    const result = await execSettings(['--file', file]);
    expect(result.stderr).toContain('INVALID_JSON_PAYLOAD');
    expect(result.requests).toBe(0);
  });
});
