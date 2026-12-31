import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

/** Adapt the disposable test copy to the Linux launcher and Ubuntu tools. */
export function adjustLinux(copy) {
  assert.equal(process.platform, 'linux');
  assert.ok(isAbsolute(copy));
  const file = join(copy, 'lumen-engine.test.ts');
  let source = readFileSync(file, 'utf8');
  function once(before, after) {
    assert.equal(
      source.split(before).length,
      2,
      'Unexpected engine test fixture'
    );
    source = source.replace(before, () => after);
  }

  // ps prints PID, PPID and the complete command. Bind this guardian to
  // the test process and the particular launch before signalling anything.
  once(
    'line.includes(`${program} desktop-guardian ${port} `)',
    `line.split(/ +/, 2)[1] === String(process.pid) &&
          line.replace(/^\\d+ +\\d+ +/u, '') === [
            program,
            '--config=/dev/null',
            '--no-env-file',
            join(dirname(program), 'guardian.cjs'),
            program,
            port,
            join(early, 'engine.log'),
          ].join(' ')`
  );
  once("'/usr/sbin/lsof'", "'/usr/bin/lsof'");
  writeFileSync(file, source);
}
