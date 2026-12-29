import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  certificateListing,
  fingerprint,
  fixture,
  inspectSigned,
  prepareFixture,
  profileXml,
  signedXml,
  validIdentities,
  withMacosSigning,
} from './developer-id-fixture.mjs';
import {
  assertSignedEntitlements,
  signedEntitlementsXml,
} from './sign-macos.mjs';

const plist = (body) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${body}</dict></plist>\n`;
const media =
  '<key>com.apple.security.device.audio-input</key><true/><key>com.apple.security.device.camera</key><true/>';
const directEntitlements = plist(media);
const keychainGroup = (value) =>
  `<key>keychain-access-groups</key><array><string>${value}</string></array>`;
const entitlementFailure =
  'macOS signing failed at signed-entitlements-verification; no public release was created';
const group = 'TEAM123456.com.tuturuuu.app.mobile';
const rawGroup = '$(AppIdentifierPrefix)$(PRODUCT_BUNDLE_IDENTIFIER)';

test('signed entitlement check blocks unresolved variables and unprofiled restricted keys', () => {
  assert.deepEqual(assertSignedEntitlements(directEntitlements), [
    'com.apple.security.device.audio-input',
    'com.apple.security.device.camera',
  ]);
  assert.ok(
    assertSignedEntitlements(plist(keychainGroup(group) + media), {
      embeddedProfile: true,
    }).includes('keychain-access-groups')
  );
  for (const variable of [rawGroup, '${PRODUCT_BUNDLE_IDENTIFIER}'])
    for (const embeddedProfile of [false, true])
      assert.throws(
        () =>
          assertSignedEntitlements(plist(keychainGroup(variable) + media), {
            embeddedProfile,
          }),
        { message: 'Unresolved entitlement variable' }
      );
  for (const body of [
    keychainGroup(group),
    `<key>com.apple.application-identifier</key><string>${group}</string>`,
    '<key>com.apple.developer.team-identifier</key><string>TEAM123456</string>',
  ])
    assert.throws(() => assertSignedEntitlements(plist(body + media)), {
      message: 'Restricted entitlements need an embedded provisioning profile',
    });
  for (const output of [
    '',
    'not a plist',
    undefined,
    Buffer.from(directEntitlements),
    plist('x'.repeat(65536)),
  ])
    assert.throws(() => assertSignedEntitlements(output), {
      message: 'Invalid signed entitlements',
    });
});

test('only a successful empty read can stand for zero grants', () => {
  const read = (stdout, keys = [], status = 0) =>
    assertSignedEntitlements(signedEntitlementsXml({ status, stdout }, keys));
  assert.deepEqual(read(''), []);
  assert.deepEqual(read(plist('')), []);
  assert.throws(() => read('', ['com.apple.security.device.camera']));
  assert.throws(() => read('', [], 1));
  assert.throws(() => read('', [], null));
  assert.throws(() => read(' '));
  assert.throws(() => read(undefined));
  assert.notDeepEqual(read(directEntitlements), []);
});

async function signFixture(
  directory,
  {
    entitlements,
    profile = true,
    commands,
    decoded,
    bundle,
    preexisting,
    listing,
  }
) {
  const app = join(directory, 'Fixture.app');
  await prepareFixture(app, bundle);
  await writeFile(join(app, 'binary'), Buffer.from([0xfe, 0xed, 0xfa, 0xcf]));
  if (preexisting)
    await writeFile(
      join(app, 'Contents', 'embedded.provisionprofile'),
      'fixture-profile'
    );
  return withMacosSigning(
    async (signer) => {
      await signer.signApp(app);
      await signer.notarize(join(directory, 'fixture.dmg'));
    },
    {
      listing,
      profile: decoded,
      execute(command, args) {
        commands.push([command, ...args]);
        if (!profile && command === 'codesign' && args.includes('--verify'))
          rmSync(join(app, 'Contents', 'embedded.provisionprofile'));
        if (command === 'security' && args[0] === 'find-identity')
          return validIdentities;
        return command === 'xcrun' && args[0] === 'notarytool'
          ? JSON.stringify({ status: 'Accepted' })
          : '';
      },
      inspect: inspectSigned(entitlements),
    }
  );
}

for (const [label, entitlements, profile] of [
  [
    'unresolved keychain group variables',
    plist(keychainGroup(rawGroup) + media),
    false,
  ],
  [
    'unresolved variables beside an embedded profile',
    plist(keychainGroup(rawGroup) + media),
    true,
  ],
  [
    'a keychain group without an embedded profile',
    plist(keychainGroup(group) + media),
    false,
  ],
  [
    'an application identifier without an embedded profile',
    plist(
      `<key>com.apple.application-identifier</key><string>${group}</string>${media}`
    ),
    false,
  ],
  ['unreadable signed entitlements', '', true],
  ['a missing keychain group', directEntitlements, true],
  ['a changed group', signedXml.replaceAll('TEAM123456.', 'BAD0000000.'), true],
  [
    'an unexpected sandbox',
    signedXml.replace(
      '</dict>',
      '<key>com.apple.security.app-sandbox</key><true/></dict>'
    ),
    true,
  ],
]) {
  test(`direct signing blocks ${label} before notarization`, async () =>
    fixture(async (directory) => {
      const commands = [];
      await assert.rejects(
        signFixture(directory, { entitlements, profile, commands }),
        (error) => {
          assert.equal(error.message, entitlementFailure);
          assert.equal(error.cause, undefined);
          return true;
        }
      );
      const app = join(directory, 'Fixture.app');
      assert.ok(
        commands.some(
          ([command, ...args]) =>
            command === 'codesign' &&
            args.includes('--entitlements') &&
            args.at(-1) === app
        ),
        'the outer app is signed before its output is checked'
      );
      assert.ok(
        !commands.some(
          ([command, ...args]) =>
            command === 'xcrun' ||
            command === 'spctl' ||
            (command === 'codesign' && args.at(-1)?.endsWith('fixture.dmg'))
        )
      );
      assert.ok(commands.some(([, action]) => action === 'delete-keychain'));
      for (const name of ['desktop-signing.p12', 'desktop-notary.p8'])
        await assert.rejects(readFile(join(directory, name)), {
          code: 'ENOENT',
        });
    }));
}

test('direct signing with a resolved group and embedded profile reaches notarization', async () =>
  fixture(async (directory) => {
    const commands = [];
    await signFixture(directory, {
      entitlements: signedXml,
      profile: true,
      commands,
    });
    assert.ok(
      commands.some(
        ([command, action]) => command === 'xcrun' && action === 'notarytool'
      )
    );
  }));

for (const [label, options] of [
  ['malformed profile', { decoded: 'private-profile-details' }],
  ['App Store profile', { decoded: profileXml.replace('<true/>', '<false/>') }],
  [
    'device list',
    {
      decoded: profileXml.replace(
        '<dict>',
        '<dict><key>ProvisionedDevices</key><array/>'
      ),
    },
  ],
  ['non-macOS', { decoded: profileXml.replace('OSX', 'iOS') }],
  ['wrong team', { decoded: profileXml.replace('TEAM123456', 'BAD0000000') }],
  ['staging bundle', { bundle: 'com.tuturuuu.app.mobile.stg' }],
  ['wrong app grant', { decoded: profileXml.replace('mobile', 'test') }],
  [
    'wrong group',
    { decoded: profileXml.replace('TEAM123456.*', 'TEAM123456.other') },
  ],
  ['expired', { decoded: profileXml.replace('2099', '2000') }],
  [
    'wrong certificate',
    { decoded: profileXml.replace(/<data>[^<]+/u, '<data>QUJD') },
  ],
  [
    'debuggable',
    {
      decoded: profileXml.replace(
        '<key>keychain-access-groups',
        '<key>get-task-allow</key><true/><key>keychain-access-groups'
      ),
    },
  ],
  ['missing certificate', { listing: '' }],
  ['ambiguous certificate', { listing: certificateListing.repeat(2) }],
  ['missing digest', { listing: `SHA-1 hash: ${fingerprint}\n` }],
  [
    'wrong identity handle',
    { listing: certificateListing.replace(fingerprint, 'B'.repeat(40)) },
  ],
  [
    'same handle with a different certificate',
    { listing: certificateListing.replace(/[A-F0-9]{64}/u, '0'.repeat(64)) },
  ],
  ['preexisting embedded profile', { preexisting: true }],
]) {
  test(`Developer ID admission rejects ${label} before signing`, async () =>
    fixture(async (directory) => {
      const commands = [];
      await assert.rejects(signFixture(directory, { commands, ...options }), {
        message:
          'macOS signing failed at developer-id-profile; no public release was created',
      });
      assert.ok(
        !commands.some(([name]) => name === 'codesign' || name === 'xcrun')
      );
      for (const name of [
        'desktop-developer-id.provisionprofile',
        'desktop-direct.entitlements',
      ])
        await assert.rejects(readFile(join(directory, name)), {
          code: 'ENOENT',
        });
    }));
}

test('notarization cannot skip app verification', async () =>
  fixture(async (directory) => {
    await assert.rejects(
      withMacosSigning(
        (signer) => signer.notarize(join(directory, 'fixture.dmg')),
        {
          execute(command, args) {
            assert.equal(command, 'security');
            return args[0] === 'find-identity' ? validIdentities : '';
          },
        }
      ),
      { message: entitlementFailure }
    );
  }));
