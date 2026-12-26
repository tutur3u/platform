const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');

const { checks, runCheck } = require('./check-mobile.js');
const {
  EXPECTED_IOS_DEPLOYMENT_TARGET,
  collectMobileIosProjectIssues,
} = require('./check-mobile-ios-project.js');

function createMockProc() {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  return proc;
}

test('runCheck buffers successful output by default', async () => {
  const proc = createMockProc();
  const stdoutWrites = [];
  const stderrWrites = [];

  const resultPromise = runCheck(
    {
      name: 'type-check',
      command: 'bun',
      args: ['run', 'type-check'],
      parseOutput: () => 'All tests passed',
    },
    {
      spawnImpl: () => proc,
      stdoutWriter: (str) => stdoutWrites.push(str),
      stderrWriter: (str) => stderrWrites.push(str),
    }
  );

  proc.stdout.emit('data', Buffer.from('success output\n'));
  proc.stderr.emit('data', Buffer.from('warning output\n'));
  proc.emit('close', 0);

  const result = await resultPromise;

  assert.equal(result.success, true);
  assert.deepEqual(stdoutWrites, []);
  assert.deepEqual(stderrWrites, []);
});

test('runCheck streams jest output by default', async () => {
  const proc = createMockProc();
  const stdoutWrites = [];
  const stderrWrites = [];

  const resultPromise = runCheck(
    {
      name: 'jest',
      command: 'bun',
      args: ['run', 'jest'],
      parseOutput: () => 'All tests passed',
    },
    {
      spawnImpl: () => proc,
      stdoutWriter: (str) => stdoutWrites.push(str),
      stderrWriter: (str) => stderrWrites.push(str),
    }
  );

  proc.stdout.emit('data', Buffer.from('00:01 +10: still running\n'));
  proc.emit('close', 0);

  const result = await resultPromise;

  assert.equal(result.success, true);
  assert.deepEqual(stdoutWrites, ['00:01 +10: still running\n']);
  assert.deepEqual(stderrWrites, []);
});

test('runCheck prints buffered output when a check fails', async () => {
  const proc = createMockProc();
  const stdoutWrites = [];
  const stderrWrites = [];

  const resultPromise = runCheck(
    {
      name: 'type-check',
      command: 'bun',
      args: ['run', 'type-check'],
      parseOutput: () => 'Passed',
    },
    {
      spawnImpl: () => proc,
      stdoutWriter: (str) => stdoutWrites.push(str),
      stderrWriter: (str) => stderrWrites.push(str),
    }
  );

  proc.stdout.emit('data', Buffer.from('analysis failed\n'));
  proc.stderr.emit('data', Buffer.from('stacktrace\n'));
  proc.emit('close', 1);

  const result = await resultPromise;

  assert.equal(result.success, false);
  assert.deepEqual(stdoutWrites, []);
  assert.deepEqual(stderrWrites, ['analysis failed\nstacktrace\n']);
});

test('main and release hooks route only RN changes to workspace TypeScript and Jest', async () => {
  const { scripts } = require('../package.json');
  const preCommit = require('./pre-commit.js');
  const release = require('./git-release-please.js');
  for (const { touchesMobile } of [preCommit, release]) {
    assert.equal(
      touchesMobile(['apps/mobile/pubspec.yaml', 'apps/mobile/lib/main.dart']),
      false
    );
    assert.equal(touchesMobile(['apps/mobile-react-native/index.tsx']), true);
  }
  const commands = [];
  release.runReleaseChecks({
    files: ['apps/mobile-react-native/package.json'],
    runCommand: (command, args) => commands.push([command, ...args]),
  });
  assert.deepEqual(commands, [
    ['bun', 'validate'],
    ['bun', 'check:mobile'],
  ]);
  assert.equal(scripts['check:mobile'], 'node scripts/check-mobile.js');
  const actual = [];
  for (const check of checks) {
    const result = await runCheck(check, {
      spawnImpl(command, args, { cwd }) {
        assert.equal(
          cwd,
          path.resolve(__dirname, '../apps/mobile-react-native')
        );
        actual.push([command, ...args]);
        const proc = createMockProc();
        queueMicrotask(() => proc.emit('close', 0));
        return proc;
      },
    });
    assert.equal(result.success, true);
  }
  assert.deepEqual(actual, [
    ['bun', 'run', 'type-check'],
    ['bun', 'run', 'test', '--runInBand'],
  ]);
});

test('mobile iOS project settings accepts Xcode recommended settings', () => {
  const projectText = [
    'buildSettings = {',
    `  IPHONEOS_DEPLOYMENT_TARGET = "${EXPECTED_IOS_DEPLOYMENT_TARGET}";`,
    '};',
  ].join('\n');

  assert.deepEqual(collectMobileIosProjectIssues({ projectText }), []);
});

test('mobile iOS project settings rejects stale Xcode recommendations', () => {
  const projectText = [
    'buildSettings = {',
    '  ALWAYS_EMBED_SWIFT_STANDARD_LIBRARIES = YES;',
    '  EMBEDDED_CONTENT_CONTAINS_SWIFT = YES;',
    '  IPHONEOS_DEPLOYMENT_TARGET = 13.0;',
    '};',
  ].join('\n');

  const issues = collectMobileIosProjectIssues({ projectText });

  assert.equal(issues.length, 3);
  assert.ok(
    issues.some((issue) =>
      issue.includes('ALWAYS_EMBED_SWIFT_STANDARD_LIBRARIES')
    )
  );
  assert.ok(
    issues.some((issue) => issue.includes('EMBEDDED_CONTENT_CONTAINS_SWIFT'))
  );
  assert.ok(
    issues.some((issue) =>
      issue.includes('must use $(RECOMMENDED_IPHONEOS_DEPLOYMENT_TARGET)')
    )
  );
});
