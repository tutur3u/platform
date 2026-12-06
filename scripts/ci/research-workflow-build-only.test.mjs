import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// research-cloudflare.yaml runs on push to main, labelled pull requests and
// workflow_call. Every one of those triggers must stay build-and-seal only:
// publication of the Research Worker is a separate, hand-run step. These
// checks allowlist what the workflow may call, so a reusable publisher, a
// secret, an environment or a deploy command fails here before it can run.

const ROOT = new URL('../../', import.meta.url);
const WORKFLOW = '.github/workflows/research-cloudflare.yaml';
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');

const ALLOWED_USES = [
  /^\.\/\.github\/workflows\/ci-check\.yml$/u,
  /^\.\/\.github\/actions\/setup-bun-with-retry$/u,
  /^actions\/(?:checkout|setup-node|upload-artifact)@[0-9a-f]{40}$/u,
];
const ALLOWED_COMMANDS = new Set([
  'bun',
  'python3',
  'mkdir',
  'cd',
  'sha256sum',
]);
const ALLOWED_SCRIPTS = new Set([
  'scripts/ci/generate-build-metadata.ts',
  'scripts/ci/research-native-artifact.py',
  'scripts/ci/research-native-artifact.test.py',
]);
const ALLOWED_PACKAGE_SCRIPTS = new Set([
  'build:cloudflare',
  'test',
  'test:runtime',
  'type-check',
]);
const PUBLISH_WORDS = /deploy|publish|versions\s+upload|secret\s+put/iu;
const SCRIPT_FILE = /[\w./$-]+\.(?:sh|bash|mjs|cjs|js|mts|cts|ts|py)\b/gu;

/** Collect every `run:` body, joining folded and literal blocks. */
function runBodies(text) {
  const lines = text.split(/\r?\n/u);
  const bodies = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(\s*)(?:-\s+)?run:\s*(.*)$/u.exec(lines[index]);
    if (!match) continue;
    const indent = match[1].length;
    const rest = match[2].trim();
    if (!/^[|>][-+0-9]*$/u.test(rest)) {
      bodies.push(rest.replace(/^(['"])(.*)\1$/u, '$2'));
      continue;
    }
    const block = [];
    while (
      index + 1 < lines.length &&
      (lines[index + 1].trim() === '' ||
        /^\s*/u.exec(lines[index + 1])[0].length > indent)
    ) {
      index += 1;
      block.push(lines[index].trim());
    }
    bodies.push(block.join('\n'));
  }
  return bodies;
}

/** Split a run body into commands with leading `NAME=value` assignments removed. */
function runCommands(body) {
  return body
    .replace(/\\\n/gu, ' ')
    .split(/\n|&&|\|\||;|\|/u)
    .map((command) => command.trim())
    .filter(Boolean)
    .map((command) => command.replace(/^(?:[A-Z_][A-Z0-9_]*=\S*\s+)+/u, ''));
}

/** Problems that would let research-cloudflare.yaml reach a publisher. */
function buildOnlyProblems(text, packageScripts) {
  const problems = [];
  for (const [, uses] of text.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gmu)) {
    if (!ALLOWED_USES.some((pattern) => pattern.test(uses))) {
      problems.push(`uses ${uses}`);
    }
  }
  if (/\bsecrets\b/u.test(text)) problems.push('secrets');
  if (/^\s*environment\s*:/mu.test(text)) problems.push('environment');
  if (/write-all|:\s*write\b/u.test(text)) problems.push('write permission');
  for (const body of runBodies(text)) {
    if (PUBLISH_WORDS.test(body)) problems.push(`publish step: ${body}`);
    for (const script of body.match(SCRIPT_FILE) ?? []) {
      if (!ALLOWED_SCRIPTS.has(script.replace(/^\.\//u, ''))) {
        problems.push(`script ${script}`);
      }
    }
    for (const command of runCommands(body)) {
      const [program, ...args] = command.split(/\s+/u);
      if (!ALLOWED_COMMANDS.has(program)) {
        problems.push(`command ${program}`);
        continue;
      }
      if (program === 'bun' && args[0] === 'x') problems.push('command bun x');
      if (program === 'bun' && args[0] === 'run') {
        const target = args.filter((arg) => !arg.startsWith('-')).at(-1);
        const cwd = args[args.indexOf('--cwd') + 1];
        if (
          cwd !== 'apps/research' ||
          !ALLOWED_PACKAGE_SCRIPTS.has(target) ||
          PUBLISH_WORDS.test(packageScripts[target] ?? '')
        ) {
          problems.push(`package script ${cwd ?? '.'} ${target}`);
        }
      }
    }
  }
  return problems;
}

const workflow = read(WORKFLOW);
const packageScripts = JSON.parse(read('apps/research/package.json')).scripts;

test('research-cloudflare.yaml only builds, seals and uploads the artifact', () => {
  assert.deepEqual(buildOnlyProblems(workflow, packageScripts), []);
  assert.match(
    workflow,
    /name: research-worker-\$\{\{ env\.RESEARCH_SOURCE_SHA \}\}/u
  );
  const triggers = /^on:\n((?: {2}.*\n)+)/mu
    .exec(workflow)?.[1]
    .split('\n')
    .flatMap((line) => /^ {2}([a-z_]+):/u.exec(line)?.[1] ?? []);
  assert.deepEqual(triggers, [
    'workflow_call',
    'workflow_dispatch',
    'pull_request',
    'push',
  ]);
});

test('the reused gate workflow holds no secret or write permission', () => {
  const gate = read('.github/workflows/ci-check.yml');
  assert.doesNotMatch(gate, /\bsecrets\b|write-all|:\s*write\b/u);
  assert.doesNotMatch(gate, /^\s*environment\s*:/mu);
});

test('every allowlisted script and package script stays publisher-free', () => {
  for (const script of ALLOWED_SCRIPTS) {
    const source = read(script).replace(/^"""[\s\S]*?"""/u, '');
    assert.doesNotMatch(source, /versions\s+upload|secret\s+put|\bdeploy\b/iu);
  }
  for (const name of ALLOWED_PACKAGE_SCRIPTS) {
    assert.doesNotMatch(packageScripts[name], PUBLISH_WORDS);
  }
});

const job = (lines) => `${workflow}\n${lines.join('\n')}\n`;
const step = (line) =>
  workflow.replace(
    '      - run: bun run --cwd apps/research build:cloudflare\n',
    `      - run: bun run --cwd apps/research build:cloudflare\n${line}\n`
  );

test('rejects a reusable publisher job', () => {
  const problems = buildOnlyProblems(
    job([
      '  publish:',
      '    needs: artifact',
      '    uses: ./.github/workflows/serving-worker-publish.yaml',
      '    with:',
      '      app: research',
      '    secrets: inherit',
    ]),
    packageScripts
  );
  assert.ok(
    problems.includes('uses ./.github/workflows/serving-worker-publish.yaml')
  );
  assert.ok(problems.includes('secrets'));
});

test('rejects secrets, environments and write permissions on their own', () => {
  for (const [line, problem] of [
    ['    secrets: inherit', 'secrets'],
    ['        env: { TOKEN: "${{ secrets.TOKEN }}" }', 'secrets'],
    ['    environment: production', 'environment'],
    ['  contents: write', 'write permission'],
    ['permissions: write-all', 'write permission'],
  ]) {
    assert.ok(
      buildOnlyProblems(job([line]), packageScripts).includes(problem),
      line
    );
  }
});

test('rejects a step that runs a repo script outside the allowlist', () => {
  const problems = buildOnlyProblems(
    step('      - run: bash scripts/ci/research-publish.sh'),
    packageScripts
  );
  assert.ok(problems.includes('script scripts/ci/research-publish.sh'));
  assert.ok(problems.includes('command bash'));
});

test('rejects deploy and publish commands in any step shape', () => {
  for (const line of [
    '      - run: bunx void deploy --prebuilt',
    '      - run: bun x void deploy --prebuilt',
    '      - run: cf workers deploy',
    '      - run: |\n          cd apps/research\n          bun run deploy',
    '      - name: Upload\n        run: >-\n          npx some-cli versions upload',
    '      - run: node scripts/ci/publish.mjs',
    '      - uses: cloudflare/some-action@0123456789abcdef0123456789abcdef01234567',
  ]) {
    assert.notDeepEqual(
      buildOnlyProblems(step(line), packageScripts),
      [],
      line
    );
  }
});

test('rejects a package script that becomes a publisher', () => {
  assert.ok(
    buildOnlyProblems(workflow, {
      ...packageScripts,
      'build:cloudflare': 'vp build && void deploy',
    }).some((problem) => problem.startsWith('package script'))
  );
});
