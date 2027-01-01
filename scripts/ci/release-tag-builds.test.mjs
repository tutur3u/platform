import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const read = (name) =>
  readFileSync(
    new URL(`../../.github/workflows/${name}`, import.meta.url),
    'utf8'
  );

// The workflows that the release driver starts from a tag release/<app>/<12 digits>.
const callers = [
  'satellite-workers-production.yaml',
  'serving-workers-production.yaml',
  'wave1-native-production.yaml',
];
const called = [
  ...new Set(
    callers.flatMap((name) =>
      [
        ...read(name).matchAll(
          /uses: \.\/\.github\/workflows\/([\w-]+\.yaml)/g
        ),
      ].map((match) => match[1])
    )
  ),
];

const SHA = '0123456789ab'.padEnd(40, 'c');

function chooseToolsSource(ref, source = SHA) {
  const step = read('tools-cloudflare.yaml').split(
    '- name: Check out the requested main commit\n'
  )[1];
  const script = step
    .split('run: |\n')[1]
    .split(/\n {6}- /)[0]
    .replace(/^ {10}/gm, '');
  // Git is replaced: only the decision about the ref and the commit counts here.
  return spawnSync('bash', ['-c', `git() { :; }\n${script}`], {
    env: {
      GITHUB_REF: ref,
      GITHUB_SHA: source,
      PATH: process.env.PATH,
      SOURCE_SHA: source,
    },
  }).status;
}

describe('builds that a release tag starts', () => {
  it('lets Tools build from main and from the tag of its commit only', () => {
    assert.equal(chooseToolsSource('refs/heads/main'), 0);
    assert.equal(chooseToolsSource('refs/tags/release/tools/0123456789ab'), 0);
    for (const ref of [
      '',
      'refs/heads/feature',
      'refs/heads/release/tools/0123456789ab',
      'refs/tags/release/tools/ba9876543210',
      'refs/tags/release/tools/0123456789abc',
      'refs/tags/release/apps/0123456789ab',
    ])
      assert.notEqual(chooseToolsSource(ref), 0, ref || 'no ref');
    assert.notEqual(chooseToolsSource('refs/heads/main', 'main'), 0);
  });

  it('has no called workflow that accepts main alone', () => {
    assert.ok(called.length > 10 && called.includes('tools-cloudflare.yaml'));
    for (const name of called)
      assert.doesNotMatch(
        read(name),
        /^\s*(?:test|\[\[?) "\$GITHUB_REF" ={1,2} "?refs\/heads\/main"?(?: \]\]?)?\s*$/m,
        name
      );
  });
});
