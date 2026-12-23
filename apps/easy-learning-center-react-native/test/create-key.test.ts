// A stand-in for gh records what it gets; nothing reaches GitHub.
import { spawnSync } from 'node:child_process';
import { createPublicKey, X509Certificate } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const reviewer = (login: string, id: number, type = 'User') => ({
  type,
  reviewer: { login, id },
});
const asks = (...reviewers: object[]) => ({
  protection_rules: [
    { type: 'required_reviewers', prevent_self_review: false, reviewers },
    { type: 'branch_policy' },
  ],
});
const vhpx = reviewer('vhpx', 81307469);
const limited = {
  can_admins_bypass: false,
  deployment_branch_policy: { custom_branch_policies: true },
  ...asks(vhpx),
};
const main = [{ name: 'main', type: 'branch' }];
const ready = ['/usr/bin/jq', '/usr/bin/openssl'].every(existsSync);

(ready ? describe : describe.skip)('key script', () => {
  let folder: string;
  let out: string;
  const at = (name: string) => join(folder, name);

  const create = (
    kind: string,
    {
      settings = limited as object,
      branches = main,
      stored = [] as string[],
      storing = 'works',
    } = {}
  ) => {
    writeFileSync(at('settings'), JSON.stringify(settings));
    writeFileSync(
      at('branches'),
      JSON.stringify({ branch_policies: branches })
    );
    writeFileSync(at('stored'), stored.join('\n'));
    writeFileSync(
      at('gh'),
      `#!/bin/bash
cd '${folder}'
echo "$*" >> calls
env >> environment
case "$*" in
  *deployment-branch-policies) cat branches ;;
  api*) cat settings ;;
  "secret list"*) /usr/bin/jq -Rs 'split("\\n") | map(select(. != "")) | map({name: .})' stored ;;
  "secret set"*) [ ${storing} = works ] || exit 1; cat > key; echo "$3" >> stored ;;
esac
`
    );
    chmodSync(at('gh'), 0o700);
    // With tracing requested, as a careless caller might.
    return spawnSync('bash', ['-x', 'distribution/create-key.sh', kind, out], {
      cwd: join(__dirname, '..'),
      encoding: 'utf8',
      env: {
        NODE_ENV: 'test',
        PATH: '/usr/bin:/bin',
        EASY_GH: at('gh'),
        GH_DEBUG: 'api',
      },
    });
  };

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'easy-key-'));
    out = at('public');
    mkdirSync(out);
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  test.each([
    ['android', 'EASY_ANDROID_UPLOAD_KEY', 'upload-certificate.pem', 4096],
    ['ios', 'EASY_APPLE_DISTRIBUTION_KEY', 'certificate-request.csr', 2048],
  ])('stores the %s key and shows it nowhere', (kind, name, file, bits) => {
    const result = create(kind);
    expect(result.stderr.split('\n').filter((l) => !/^\++ /.test(l))).toEqual([
      '',
    ]);
    expect(result.status).toBe(0);

    const key = readFileSync(at('key'), 'utf8');
    const publicKey = createPublicKey(key);
    expect(publicKey.asymmetricKeyDetails?.modulusLength).toBe(bits);
    const publicFile = join(out, file);
    expect(readdirSync(out)).toEqual([file]);
    const pem = publicKey.export({ type: 'spki', format: 'pem' });
    if (kind === 'android') {
      const certificate = new X509Certificate(readFileSync(publicFile));
      expect(
        certificate.publicKey.export({ type: 'spki', format: 'pem' })
      ).toBe(pem);
      expect(new Date(certificate.validTo).getFullYear()).toBeGreaterThan(2033);
    } else {
      const shown = spawnSync(
        '/usr/bin/openssl',
        ['req', '-in', publicFile, '-noout', '-pubkey', '-verify'],
        { encoding: 'utf8' }
      );
      expect(shown.stdout).toContain(pem);
    }

    const seen = [
      result.stdout,
      result.stderr,
      readFileSync(publicFile, 'utf8'),
      readFileSync(at('calls'), 'utf8'),
      readFileSync(at('environment'), 'utf8'),
    ].join('\n');
    expect(seen).not.toContain('PRIVATE KEY');
    for (const line of key.split('\n').slice(1, -2)) {
      expect(seen).not.toContain(line);
    }
    expect(readFileSync(at('environment'), 'utf8')).not.toContain('GH_DEBUG');
    expect(readFileSync(at('calls'), 'utf8')).toContain(
      `secret set ${name} --repo tutur3u/platform --env easy-store-beta`
    );
  });

  test.each<[string, Parameters<typeof create>[1], string]>([
    [
      'administrators can bypass the limit',
      { settings: { ...limited, can_admins_bypass: true } },
      'not limited',
    ],
    [
      'every branch may use the environment',
      { settings: { ...limited, deployment_branch_policy: null } },
      'not limited',
    ],
    [
      'another branch may use it',
      { branches: [...main, { name: 'test', type: 'branch' }] },
      'nothing else',
    ],
    [
      'a tag called main may use it',
      { branches: [{ name: 'main', type: 'tag' }] },
      'nothing else',
    ],
    [
      'nobody has to approve a run',
      {
        settings: {
          ...limited,
          protection_rules: [{ type: 'branch_policy' }],
        },
      },
      'approve each run',
    ],
    [
      'the reviewer list is empty',
      { settings: { ...limited, ...asks() } },
      'approve each run',
    ],
    [
      'somebody else approves',
      { settings: { ...limited, ...asks(reviewer('other', 1)) } },
      'approve each run',
    ],
    [
      'somebody else may approve too',
      { settings: { ...limited, ...asks(vhpx, reviewer('other', 1)) } },
      'approve each run',
    ],
    [
      'a team with the same number approves',
      {
        settings: { ...limited, ...asks(reviewer('team', 81307469, 'Team')) },
      },
      'approve each run',
    ],
    ['a key exists', { stored: ['EASY_ANDROID_UPLOAD_KEY'] }, 'exists'],
  ])('creates nothing when %s', (_name, given, message) => {
    const result = create('android', given);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
    expect(readFileSync(at('calls'), 'utf8')).not.toContain('secret set');
    expect(readdirSync(out)).toEqual([]);
  });

  test('leaves no public file behind when GitHub refuses the key', () => {
    const result = create('android', { storing: 'fails' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('did not store');
    expect(readdirSync(out)).toEqual([]);
  });
});
