import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { link, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  fixture,
  identityRow,
  prepareFixture,
  withMacosSigning,
} from './developer-id-fixture.mjs';

const teamId = '8H6TTBD6T8';
const identity = `Developer ID Application: Fixture (${teamId})`;
const outer = 'com.tuturuuu.desktop.canary';
const identifier = outer + '.computer-use';
const cdHash = 'a'.repeat(40);
const entitlementsXml = '<plist version="1.0"><dict/></plist>';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const act = 'Contents/Helpers/act';
const members = {
  [act]: '.act',
  'Contents/Helpers/model': '.model',
  'Contents/Frameworks/libLiteRtDispatch_AppleCoreAI.dylib': '.litert-dispatch',
  'Contents/Frameworks/liblitert-lm.dylib': '.litert-lm',
};

async function exercise(options = {}) {
  const signed = [];
  const checked = [];
  await fixture(async (directory) => {
    process.env.APPLE_TEAM_ID = teamId;
    process.env.MACOS_SIGNING_IDENTITY = identity;
    const app = join(directory, 'Canary.app');
    const root = join(app, 'Contents', 'Helpers', 'Tuturuuu Computer Use.app');
    const entitlements = join(directory, 'canary.plist');
    await prepareFixture(app, outer);
    await writeFile(entitlements, entitlementsXml);
    const mach = Buffer.from([0xcf, 0xfa, 0xed, 0xfe]);
    await writeFile(join(app, 'ordinary'), mach);
    const files = {};
    const names = new Map([[root, identifier]]);
    for (const [key, suffix] of Object.entries(members))
      names.set(join(root, key), identifier + suffix);
    for (const key of [
      ...Object.keys(members),
      'Contents/MacOS/Tuturuuu Computer Use',
      'Contents/Info.plist',
      'Contents/Resources/keymap.json',
      'Contents/Resources/licences/APACHE-2.0.txt',
      'Contents/Resources/licences/EXTERNAL-WORK.txt',
      'Contents/Resources/licences/SKYFALL-MIT.txt',
      'Contents/_CodeSignature/CodeResources',
    ]) {
      files[key] = digest(mach);
      if (options.absent) continue;
      const path = join(root, key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, mach);
    }
    const data = { version: 1, identifier, teamId, cdHash, files };
    await options.prepare?.(root, data);
    const manifest = Buffer.from(JSON.stringify(data));
    const computerUse = options.unpinned
      ? undefined
      : { manifest, sha256: options.pin ?? digest(manifest) };
    let sealed = false;
    await withMacosSigning(
      ({ signStandaloneApp }) =>
        signStandaloneApp(app, {
          identifier: outer,
          entitlements,
          computerUse,
        }),
      {
        execute(command, args) {
          if (args[0] === 'find-identity')
            return (
              identityRow(undefined, identity) + '\n1 valid identities found\n'
            );
          if (command === 'codesign' && args.includes('--force')) {
            const target = args.at(-1);
            signed.push(target);
            if (target === app) {
              sealed = true;
              options.duringSign?.(root, manifest);
            }
          }
          return '';
        },
        inspect(command, args) {
          const target = args.at(-1);
          if (target === app && command === 'codesign')
            return {
              status: 0,
              stderr: `Identifier=${outer}\nTeamIdentifier=${teamId}\n`,
              stdout: entitlementsXml,
            };
          assert.equal(command, '/usr/bin/codesign');
          const id = target === app ? outer : names.get(target);
          assert.ok(id);
          if (args.includes('--verify')) {
            checked.push([sealed, id]);
            assert.ok(args.includes('--strict'));
            assert.ok(args.includes('--all-architectures'));
            if (args.includes('--deep')) {
              assert.equal(target, root);
              return { status: options.rejectDeep?.(sealed) ? 1 : 0 };
            }
            const rule = args.find((arg) => arg.startsWith('-R='));
            assert.ok(rule.includes(`identifier "${id}"`));
            assert.ok(rule.includes('anchor apple generic'));
            assert.ok(rule.includes('1.2.840.113635.100.6.1.13'));
            assert.ok(rule.includes(teamId));
            return { status: options.reject?.(sealed, id) ? 1 : 0 };
          }
          const details = [
            'Identifier=' + id,
            'TeamIdentifier=' + teamId,
            'Authority=' + identity,
            'CDHash=' + cdHash,
          ].join('\n');
          return {
            status: 0,
            stderr: options.details?.(details, sealed, id) ?? details,
          };
        },
      }
    );
    assert.deepEqual(signed, [join(app, 'ordinary'), app]);
    assert.deepEqual(
      checked,
      options.absent
        ? []
        : [
            ...[identifier, ...names.values()].map((id) => [false, id]),
            ...[outer, identifier, ...names.values()].map((id) => [true, id]),
          ]
    );
  });
}

test('preserves only the pinned helper and verifies every program twice', () =>
  exercise({ duringSign: (_, manifest) => manifest.fill(0) }));

test('an absent helper needs no manifest or helper checks', () =>
  exercise({ absent: true, unpinned: true }));

const failure = /macOS signing failed at signature-verification/u;
for (const [name, options] of Object.entries({
  'missing manifest': { unpinned: true },
  'missing bundle': { absent: true },
  'wrong pin': { pin: 'b'.repeat(64) },
  'wrong team': { prepare: (_, data) => (data.teamId = 'OTHER12345') },
  'wrong identifier': { prepare: (_, data) => (data.identifier = outer) },
  'missing hash': { prepare: (_, data) => delete data.files[act] },
  'unexpected file even if pinned': {
    async prepare(root, data) {
      data.files.extra = digest('extra');
      await writeFile(join(root, 'extra'), 'extra');
    },
  },
  'empty directory': { prepare: (root) => mkdir(join(root, 'extra')) },
  'extra sibling': {
    prepare: (root) => mkdir(join(dirname(root), 'Other.app')),
  },
  'linked program': {
    prepare: (root) =>
      link(join(root, act), join(dirname(dirname(root)), 'alias')),
  },
  'changed program': {
    prepare: (root) => writeFile(join(root, act), 'changed'),
  },
  'changed during signing': {
    duringSign: (root) => writeFileSync(join(root, act), 'changed'),
  },
  'invalid parent signature': { reject: (_, id) => id === outer },
  'invalid nested signature': { reject: (_, id) => id.endsWith('.model') },
  'failed initial deep check': { rejectDeep: () => true },
  'failed final deep check': { rejectDeep: (sealed) => sealed },
  'development certificate': {
    details: (text) =>
      text.replace('Developer ID Application', 'Apple Development'),
  },
  'changed CDHash': {
    details: (text, sealed) =>
      sealed ? text.replace(cdHash, 'b'.repeat(40)) : text,
  },
  'ambiguous team': { details: (text) => text + '\nTeamIdentifier=OTHER12345' },
  'wrong signed team': {
    details: (text) => text.replace(teamId, 'OTHER12345'),
  },
  'wrong Act identifier': {
    details: (text) => text.replace('.act', '.model'),
  },
})) {
  test('rejects ' + name, () => assert.rejects(exercise(options), failure));
}
