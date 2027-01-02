// A feed in a real local Git repository, releases with keys of their own and a
// straight main. Nothing here reaches a network, a real key or a real feed.
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approval, describe, hash } from './ci-approval.mjs';
import { verifyProgression } from './ci-main.mjs';
import {
  bareStore,
  currentHead,
  feedTarget,
  replaceSnapshot,
  requireCheckedHead,
} from './ci-snapshot.mjs';

const recipient = 'age1' + 'a'.repeat(58);
const host =
  'ssh-ed25519 ' +
  Buffer.concat([
    Buffer.from('0000000b7373682d6564323535313900000020', 'hex'),
    Buffer.alloc(32, 7),
  ]).toString('base64');
const env = {
  CANARY_FEED_REPO: 'example/owner',
  CANARY_FEED_HOST_KEY: host,
  CANARY_PUBLISHER_NAME: 'publisher',
  CANARY_PUBLISHER_CONFIG:
    '[user]\n\tname = publisher\n\temail = publisher@example.com\n',
};
const url = feedTarget(env).url;
export const NOW = 1_700_000_000_000;
/** Commit number `n` of main. */
export const at = (n) => String(n).padStart(40, 'c');

export function world(t) {
  const root = mkdtempSync(join(tmpdir(), 'feed-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'feed.git');
  const git = (...args) =>
    execFileSync('/usr/bin/git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  git('init', '--bare', '--quiet', '--initial-branch=main', path);
  const feed = (...args) => git('--git-dir=' + path, ...args);
  const keys = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const send = (dir, config, _key, args) =>
    execFileSync(
      '/usr/bin/git',
      args.map((arg) => (arg === url ? path : arg)),
      {
        cwd: dir,
        env: { ...config, GIT_ALLOW_PROTOCOL: 'file' },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
  const self = {
    /** The newest commit of main and the newest run of the release workflow. */
    main: 10,
    run: 50,
    feed,
    tip: () => feed('rev-parse', '--verify', 'refs/heads/main'),
    files: () =>
      feed('ls-tree', '-r', '--name-only', 'refs/heads/main').split('\n'),
    read: (file) => JSON.parse(feed('cat-file', 'blob', 'main:' + file)),
    refs: () => feed('for-each-ref', '--format=%(refname)').split('\n'),
    store: (mode, through = send) =>
      bareStore(
        mkdtempSync(join(root, mode + '-')),
        feedTarget(env),
        mode,
        env,
        through
      ),
    send,
    async github(asked) {
      if (asked === 'branches/main')
        return { name: 'main', commit: { sha: at(self.main) } };
      if (asked.startsWith('actions/workflows/desktop-nightly-release.yaml/'))
        return { workflow_runs: [{ run_number: self.run }] };
      if (asked === 'git/ref/tags/switch/canary-owner-on')
        return { ref: 'refs/tags/switch/canary-owner-on' };
      const [, commit] = /^commits\/c*(\d+)$/.exec(asked) ?? [];
      if (commit)
        return { sha: at(commit), parents: [{ sha: at(Number(commit) - 1) }] };
      const [, from, to] =
        /^compare\/c*(\d+)\.\.\.c*(\d+)$/.exec(asked)?.map(Number) ?? [];
      if (!from) throw new Error('Unexpected question: ' + asked);
      const behind = Math.max(0, from - to);
      return {
        status: from === to ? 'identical' : behind ? 'behind' : 'ahead',
        behind_by: behind,
        merge_base_commit: { sha: at(Math.min(from, to)) },
      };
    },
    /**
     * A release as its approval job does it, one step at a time. `between` runs
     * after the checks and before the offer, `last` at its last look at a switch.
     */
    async release(number, source, { between, last, first = false } = {}) {
      const file = join(mkdtempSync(join(root, 'build-')), 'owner.age');
      writeFileSync(file, 'ciphertext ' + number);
      const cipher = describe(file);
      const job = {
        ...env,
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GITHUB_REF: 'refs/heads/main',
        GITHUB_REF_PROTECTED: 'true',
        GITHUB_WORKFLOW_REF:
          'tutur3u/platform/.github/workflows/desktop-nightly-release.yaml@refs/heads/main',
        GITHUB_RUN_ATTEMPT: '1',
        GITHUB_JOB: 'canary-approval',
        GITHUB_EVENT_NAME: 'schedule',
        GITHUB_RUN_ID: '100' + number,
        GITHUB_RUN_NUMBER: String(number - 21),
        GITHUB_SHA: at(source),
        CANARY_SOURCE: at(source),
        CANARY_OWNER_ENABLED: 'true',
        CANARY_OWNER_RECEIVER: 'true',
        CANARY_FEED_REPLACE: 'true',
        CANARY_FEED_BOOTSTRAP: String(first),
        CANARY_MINIMUM_BUILD: '47',
        CANARY_BUILD_RESULT: 'success',
        CANARY_ADMISSION_RESULT: 'success',
        CANARY_SIGN_RESULT: 'success',
        CANARY_ZIP_SHA256: hash('zip'),
        CANARY_OWNER_RECIPIENT: recipient,
        CANARY_APPROVAL_PUBLIC: keys.publicKey,
        CANARY_EVIDENCE: JSON.stringify({
          run: '100' + number,
          source: at(source),
          sealed: NOW,
          recipient: hash(recipient),
          archive: hash('zip'),
          size: 3,
          pin: {
            arch: 'arm64',
            build: String(number),
            cdHash: 'b'.repeat(40),
            sha256: hash('resources'),
          },
          cipher,
        }),
      };
      const before = currentHead(job, self.store('check'), NOW);
      await verifyProgression(
        { ...job, CANARY_PREVIOUS_SOURCE: before.source ?? 'empty' },
        self.github
      );
      job.CANARY_CHECKED_HEAD = before.head;
      const signed = approval(
        { ...job, CANARY_APPROVAL_KEY: keys.privateKey },
        cipher,
        NOW
      );
      await between?.();
      const store = self.store('publish');
      requireCheckedHead(job, store.head);
      await replaceSnapshot(
        job,
        store,
        { file, ...signed },
        async () => {},
        () => NOW,
        async (asked) => {
          await last?.();
          return self.github(asked);
        }
      );
    },
  };
  return self;
}
