import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test(
  'only the approved suspended process can receive input',
  {
    skip: process.platform !== 'darwin',
  },
  (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'recipient-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const options = { cwd, timeout: 30000, stdio: 'pipe' };
    for (const [i, name] of ['one', 'two'].entries()) {
      execFileSync('/usr/bin/xcrun', ['clang', '-x', 'c', '-', '-o', name], {
        ...options,
        input:
          '#include <stdio.h>\nint main(void) { fclose(fopen("executed", "w")); return ' +
          i +
          '; }\n',
      });
    }
    const info = spawnSync('/usr/bin/codesign', ['-d', '--verbose=4', 'one'], {
      ...options,
      encoding: 'utf8',
    });
    assert.equal(info.status, 0);
    const pin = /^CDHash=([a-f0-9]{40})$/mu.exec(info.stderr)?.[1];
    assert.ok(pin);
    execFileSync(
      '/usr/bin/xcrun',
      [
        'clang',
        '-fobjc-arc',
        '-framework',
        'Foundation',
        '-framework',
        'Security',
        join(import.meta.dirname, 'Recipient.test.m'),
        '-o',
        'check',
      ],
      options
    );
    assert.match(
      execFileSync(join(cwd, 'check'), [pin], options).toString(),
      /Suspended recipient checks passed/
    );
  }
);
