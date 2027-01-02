import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';

const skip =
  'advice on a record, and a record is deleted for good while the key read waits > without that it is part of what is sent';

function edit(folder, name, blob, before, after) {
  const file = join(folder, 'test', name);
  const bytes = readFileSync(file);
  assert.equal(
    createHash('sha1')
      .update('blob ' + bytes.length + '\0')
      .update(bytes)
      .digest('hex'),
    blob
  );
  const text = bytes.toString('utf8');
  assert.equal(text.split(before).length, 2);
  writeFileSync(file, text.replace(before, after));
  console.log(
    name,
    'source',
    blob,
    'test SHA256',
    createHash('sha256').update(readFileSync(file)).digest('hex')
  );
}

function cleanTestFolder(root, completed) {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    if (process.platform === 'win32') {
      console.warn('Test folder left on runner', root, error.code, error.path);
    } else if (completed) {
      throw error;
    } else {
      // Preserve the original test failure when cleanup also fails.
      console.error('Test folder cleanup failed', error);
    }
  }
}

export function serviceTests(folder, bun, work) {
  const root = mkdtempSync(join(work, 'tests-'));
  const cwd = join(root, 'app');
  const temp = join(root, 'tmp');
  let completed = false;
  try {
    mkdirSync(temp);
    cpSync(folder, cwd, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (file) => !['node_modules', 'dist'].includes(basename(file)),
    });
    // A saved key marks an existing profile. First open creates its database.
    const keys = '  const keys = new SecretStore(temporary.home, keychain);';
    edit(
      cwd,
      'key-model-changed.test.ts',
      '7830d3be560f24100d012da0ea5e10ed373dd9ca',
      keys,
      "  openApp(temporary.home, { keychain, logsPath: ':memory:' }).close();\n" +
        keys
    );
    if (process.platform === 'win32') {
      edit(
        cwd,
        'helpers.ts',
        'a18db1241904686b13e3446523d24a2203671434',
        'return { home, cleanup: () => remove(home) };',
        `return { home, cleanup: () => {
          try { remove(home); } catch (error) {
            const { code, path } = error as NodeJS.ErrnoException;
            if (!code || !['EBUSY','EPERM','EACCES','ENOTEMPTY'].includes(code)) throw error;
            console.warn('Deferred test cleanup', code, path == null ? 'folder' : 'path', path ?? home);
          }
        } };`
      );
    }
    const options = {
      cwd,
      timeout: 900000,
      env: {
        ...process.env,
        TEMP: temp,
        TMP: temp,
        TMPDIR: temp,
        NO_COLOR: '1',
        FORCE_COLOR: '0',
      },
    };
    execFileSync(bun, ['install', '--frozen-lockfile', '--ignore-scripts'], {
      ...options,
      stdio: 'inherit',
    });
    const tests = ['test', '--timeout', '60000'];
    const result = spawnSync(
      bun,
      [...tests, './test/key-model-changed.test.ts'],
      { ...options, encoding: 'utf8' }
    );
    if (result.error) throw result.error;
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    assert.equal(result.status, 0);
    const lines = result.stderr.split(/\r?\n/u);
    assert.equal(lines.filter((line) => line.startsWith('(pass) ')).length, 44);
    // Bun 1.4.4 prints the same skipped case inline and in the summary.
    assert.deepEqual(
      lines.filter((line) => line.startsWith('(skip) ')),
      ['(skip) ' + skip, '(skip) ' + skip]
    );
    for (const summary of ['44 pass', '1 skip', '0 fail'])
      assert.ok(
        lines.some((line) => line.trim() === summary),
        summary
      );
    execFileSync(
      bun,
      [
        ...tests,
        './test/stays-here-proof.test.ts',
        './test/address-each-try.test.ts',
        './test/chat-tags-ended.test.ts',
        './test/local-providers.test.ts',
        ...(process.platform === 'win32'
          ? ['./test/windows-process.test.ts', './test/system-programs.test.ts']
          : []),
      ],
      { ...options, stdio: 'inherit' }
    );
    completed = true;
  } finally {
    cleanTestFolder(root, completed);
  }
}
