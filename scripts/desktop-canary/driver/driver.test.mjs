import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  embed,
  identity,
  inventory,
  paths,
  pin,
  signingInput,
} from './bundle.mjs';
import {
  helper,
  parent,
  releaseSource,
  requirement,
  verify,
} from './release.mjs';

test('absent release pin leaves the ordinary package alone', () => {
  assert.equal(pin, null);
  assert.equal(signingInput('absent'), undefined);
  assert.equal(embed('absent', 'absent'), undefined);
});

test('both Swift callers require the exact parent, team, leaf and Developer ID chain', () => {
  const cases = [
    ['Sources/Shared/Unlocked.swift', parent, '        let rule = "old"'],
    [
      'Sources/Act/Parent.swift',
      helper,
      [
        "    /// Apple's chain, development",
        '    static let rule = "old"',
        '        + "old"',
        '        + "old"',
      ].join('\n'),
    ],
  ];
  for (const [file, id, before] of cases) {
    const after = releaseSource(file, Buffer.from(before));
    assert.ok(after.includes(JSON.stringify(requirement(id)).slice(1, -1)));
    assert.ok(
      after.includes(String.raw`certificate leaf = H\"\(Signer.certificate)\"`)
    );
    assert.ok(!after.includes('old'));
    assert.throws(() => releaseSource(file, Buffer.from('unexpected')));
    assert.throws(() =>
      releaseSource(file, Buffer.from(before + '\n' + before))
    );
  }
  assert.throws(() => requirement(parent + '.trial'));
});

test('a broken signature fails even when the app name is correct', () => {
  for (const id of [parent, helper]) {
    assert.throws(
      () =>
        verify('fixture.app', id, (file, args) => {
          assert.equal(file, '/usr/bin/codesign');
          assert.deepEqual(args, [
            '--verify',
            '--deep',
            '--strict',
            '-R',
            '=anchor apple generic and identifier "' +
              id +
              '" and certificate 1[field.1.2.840.113635.100.6.2.6] exists' +
              ' and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' +
              ' and certificate leaf[subject.OU] = "8H6TTBD6T8"',
            'fixture.app',
          ]);
          throw new Error('invalid signature');
        }),
      /invalid signature/u
    );
  }
});

test('reject wrong helper ID, team, development certificate and failed inspection', () => {
  const hash = 'a'.repeat(40);
  const stderr = [
    'Identifier=com.tuturuuu.desktop.canary.computer-use',
    'TeamIdentifier=8H6TTBD6T8',
    'Authority=Developer ID Application: Fixture',
    'Timestamp=fixture',
    'CDHash=' + hash,
  ].join('\n');
  assert.equal(identity({ status: 0, stderr }), hash);
  for (const wrong of [
    stderr.replace('.canary.', '.trial.'),
    stderr.replace('8H6TTBD6T8', 'XXXXXXXXXX'),
    stderr.replace('Developer ID Application', 'Apple Development'),
    stderr.replace('Timestamp=', 'Other='),
    stderr.replace(hash, 'bad'),
  ])
    assert.throws(() => identity({ status: 0, stderr: wrong }));
  assert.throws(() => identity({ status: 1, stderr }));
});

test('helper inventory rejects omissions, extra files, and links', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'helper-test-'));
  t.after(() => rmSync(dir, { recursive: true }));
  for (const path of paths) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), 'fixture');
  }
  const first = inventory(dir);
  const target = join(dir, 'Contents/Helpers/act');
  writeFileSync(target, 'changed');
  assert.notDeepEqual(inventory(dir), first);
  const extra = join(dir, 'extra');
  writeFileSync(extra, 'extra');
  assert.throws(() => inventory(dir));
  rmSync(extra);
  rmSync(target);
  assert.throws(() => inventory(dir));
  symlinkSync('model', target);
  assert.throws(() => inventory(dir));
});
