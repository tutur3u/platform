import {
  enrolledMac,
  hasAsciiControl,
  keychainSearchList,
  importedIdentity,
  certificateDigest,
} from './signing-identity.mjs';
export { absoluteKeychainPath } from './signing-identity.mjs';
import { userInfo } from 'node:os';
import { lstatSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { recordEngine, signEngine } from './isolated-engine.mjs';
import { randomBytes } from 'node:crypto';
import { lstat, open, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readRegularFile } from '../safe-fs.js';
import { codesignDiagnostic } from './codesign-diagnostic.mjs';
import { computerUseGuard } from './computer-use-signature.mjs';

const identityOutputLimit = 65536;
function directEntitlements(execute, mode, input, ...args) {
  return execute(
    '/usr/bin/python3',
    [
      '-I',
      join(import.meta.dirname, 'developer-id-entitlements.py'),
      mode,
      process.env.APPLE_TEAM_ID,
      ...args,
    ],
    {
      env: {},
      input,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 10000,
      maxBuffer: identityOutputLimit,
    }
  );
}

// Keys a Developer ID app may carry only when an embedded provisioning profile
// grants them. Without one, amfid refuses to launch the app.
const restrictedEntitlement =
  /^(?:keychain-access-groups|com\.apple\.application-identifier|com\.apple\.developer\.)/u;

// codesign can omit the empty dictionary on a signed dynamic library.
// Only a successful read for a program expecting zero grants may omit it.
export function signedEntitlementsXml(result, expectedKeys) {
  if (result.status !== 0 || result.error)
    throw new Error('Unreadable signature');
  if (result.stdout === '' && expectedKeys.length === 0)
    return '<plist version="1.0"><dict/></plist>';
  return result.stdout;
}

/** Fails closed on the entitlements codesign actually embedded in the app. */
export function assertSignedEntitlements(
  xml,
  { embeddedProfile = false } = {}
) {
  if (
    typeof xml !== 'string' ||
    Buffer.byteLength(xml, 'utf8') > identityOutputLimit ||
    !/<plist[\s>]/u.test(xml) ||
    !xml.includes('</plist>')
  )
    throw new Error('Invalid signed entitlements');
  if (/\$[({]/u.test(xml)) throw new Error('Unresolved entitlement variable');
  const keys = [...xml.matchAll(/<key>([^<]*)<\/key>/gu)].map(([, key]) => key);
  if (keys.some((key) => restrictedEntitlement.test(key)) && !embeddedProfile)
    throw new Error(
      'Restricted entitlements need an embedded provisioning profile'
    );
  return keys;
}

// Commands handling private inputs never inherit stdout/stderr. The caller gets
// only fixed stage/classification errors; the keychain, P12 and API key always leave with the runner.
export function withMacosSigning(callback, options) {
  return signingSession(callback, false, options);
}

export async function withFixtureSigning(callback) {
  if (
    process.env.CANARY_SIGNED_TRIAL !== 'true' ||
    process.env.GITHUB_JOB !== 'canary-sign' ||
    process.env.DESKTOP_SIGNING_TEMP
  )
    throw new Error('Trial signer unavailable');
  return signingSession(
    ({ signStandaloneApp }) => callback({ signStandaloneApp }),
    true
  );
}

export function requireOwnedMac(local) {
  if (
    process.platform !== 'darwin' ||
    process.arch !== 'arm64' ||
    userInfo().username !== '_appsign' ||
    process.getuid() !== 482 ||
    process.geteuid() !== 482 ||
    process.getgid() !== 482 ||
    process.env.GITHUB_ACTIONS ||
    [
      'MACOS_CERTIFICATE_P12_B64',
      'MACOS_CERTIFICATE_PASSWORD',
      'APP_STORE_CONNECT_PRIVATE_KEY_P8_B64',
    ].some((name) => process.env[name]) ||
    !local ||
    !['m3-pro', 'm4'].includes(local.host) ||
    !/^[A-F0-9]{64}$/u.test(local.certificateSha256)
  )
    throw new Error('Local signer unavailable');
  const enrollment = enrolledMac(
    local,
    execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  );
  const { keychain } = enrollment;
  const stat = lstatSync(keychain);
  if (
    !stat.isFile() ||
    stat.uid !== process.getuid() ||
    (stat.mode & 0o077) !== 0
  )
    throw new Error('Dedicated keychain required');
  return enrollment;
}
export function withOwnedMacSigning(callback, local) {
  const enrollment = requireOwnedMac(local);
  return signingSession(callback, false, {}, { ...local, ...enrollment });
}

async function signingSession(
  callback,
  fixtureOnly,
  { execute = execFileSync, inspect = spawnSync } = {},
  local
) {
  const names = local
    ? ['MACOS_SIGNING_IDENTITY', 'APPLE_TEAM_ID']
    : [
        ...(fixtureOnly ? [] : ['MACOS_DEVELOPER_ID_PROFILE_B64']),
        'MACOS_CERTIFICATE_P12_B64',
        'MACOS_CERTIFICATE_PASSWORD',
        'MACOS_SIGNING_IDENTITY',
        'APPLE_TEAM_ID',
        ...(fixtureOnly
          ? []
          : [
              'APP_STORE_CONNECT_API_KEY_ID',
              'APP_STORE_CONNECT_ISSUER_ID',
              'APP_STORE_CONNECT_PRIVATE_KEY_P8_B64',
            ]),
      ];
  if (
    names.some((name) => !process.env[name]) ||
    !/^[A-Z0-9]{10}$/u.test(process.env.APPLE_TEAM_ID) ||
    !/^Developer ID Application: [^"]+$/u.test(
      process.env.MACOS_SIGNING_IDENTITY
    ) ||
    process.env.MACOS_SIGNING_IDENTITY.length > 1024 ||
    hasAsciiControl(process.env.MACOS_SIGNING_IDENTITY) ||
    !process.env.MACOS_SIGNING_IDENTITY.endsWith(
      ` (${process.env.APPLE_TEAM_ID})`
    )
  ) {
    throw new Error(
      'macOS beta publication requires Developer ID signing and notarization credentials'
    );
  }
  const temp = process.env.DESKTOP_SIGNING_TEMP ?? process.env.RUNNER_TEMP;
  if (!temp) throw new Error('CI runner required');
  const keychain = local
    ? local.keychain
    : join(temp, 'desktop-signing.keychain-db');
  const certificate = join(temp, 'desktop-signing.p12');
  const profile = join(temp, 'desktop-developer-id.provisionprofile');
  const rendered = join(temp, 'desktop-direct.entitlements');
  const key = join(temp, 'desktop-notary.p8');
  const password = randomBytes(32).toString('hex');
  const identity = process.env.MACOS_SIGNING_IDENTITY;
  let stage = 'private-input-preparation';
  let failureDiagnostic = '';
  let originalSearchList;
  let searchListWriteAttempted = false;
  let keychainCreated = false;
  const privateInputWrites = new Set();
  let signingError;
  let restorationFailed = false;
  let privateCleanupFailed = false;
  let keychainCleanupFailed = false;
  const writePrivateInput = async (path, bytes) => {
    const handle = await open(path, 'wx', 0o600);
    privateInputWrites.add(path);
    try {
      await handle.writeFile(bytes);
    } finally {
      await handle.close();
    }
  };
  const exec = (command, args, artifactKind = 'unknown') => {
    stage =
      command === 'security'
        ? ({
            'create-keychain': 'keychain-create',
            'set-keychain-settings': 'keychain-settings',
            'unlock-keychain': 'keychain-unlock',
            import: 'certificate-import',
            'set-key-partition-list': 'keychain-partition',
            'find-identity': 'signing-identity-preflight',
            'list-keychains': 'keychain-search-list',
            'delete-keychain': 'keychain-cleanup',
          }[args[0]] ?? 'keychain-command')
        : command === 'codesign'
          ? args.includes('--verify')
            ? 'signature-verification'
            : 'artifact-signing'
          : command === 'xcrun'
            ? args[0] === 'notarytool'
              ? 'notarization'
              : 'ticket-stapling'
            : command === 'spctl'
              ? 'gatekeeper-assessment'
              : 'signing-command';
    try {
      return execute(command, args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        ...(command === 'security' &&
        ['find-identity', 'list-keychains'].includes(args[0])
          ? { maxBuffer: identityOutputLimit, timeout: 10000 }
          : {}),
      });
    } catch (error) {
      if (command === 'codesign')
        failureDiagnostic = `; ${codesignDiagnostic(error, artifactKind)}`;
      throw error;
    }
  };
  try {
    if (!local) {
      originalSearchList = keychainSearchList(
        exec('security', ['list-keychains', '-d', 'user'])
      );
      if (originalSearchList.includes(keychain))
        throw new Error('Owned signing keychain collision');
      stage = 'private-input-ownership';
      for (const path of [keychain, certificate, key, profile, rendered]) {
        try {
          await lstat(path);
          throw new Error('Preexisting signing path');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      await writePrivateInput(
        certificate,
        Buffer.from(process.env.MACOS_CERTIFICATE_P12_B64, 'base64')
      );
      if (!fixtureOnly)
        await writePrivateInput(
          key,
          Buffer.from(
            process.env.APP_STORE_CONNECT_PRIVATE_KEY_P8_B64,
            'base64'
          )
        );
      exec('security', ['create-keychain', '-p', password, keychain]);
      keychainCreated = true;
      exec('security', ['set-keychain-settings', '-lut', '21600', keychain]);
      exec('security', ['unlock-keychain', '-p', password, keychain]);
      // An explicit codesign keychain does not replace its chain-search list.
      searchListWriteAttempted = true;
      exec('security', [
        'list-keychains',
        '-d',
        'user',
        '-s',
        ...originalSearchList,
        keychain,
      ]);
      const activeSearchList = keychainSearchList(
        exec('security', ['list-keychains', '-d', 'user'])
      );
      if (
        JSON.stringify(activeSearchList) !==
        JSON.stringify([...originalSearchList, keychain])
      )
        throw new Error('Signing keychain search list differs');
      exec('security', [
        'import',
        certificate,
        '-k',
        keychain,
        '-P',
        process.env.MACOS_CERTIFICATE_PASSWORD,
        '-T',
        '/usr/bin/codesign',
      ]);
      exec('security', [
        'set-key-partition-list',
        '-S',
        'apple-tool:,apple:,codesign:',
        '-s',
        '-k',
        password,
        keychain,
      ]);
    }
    // Resolve only the imported keychain; never fall back to a runner identity.
    const fingerprint = importedIdentity(
      exec('security', ['find-identity', '-v', '-p', 'codesigning', keychain]),
      identity
    );
    if (
      local &&
      certificateDigest(execute, identity, keychain, fingerprint) !==
        local.certificateSha256
    )
      throw new Error('Unexpected signing certificate');
    const sign = (path, artifactKind, entitlements, identifier) =>
      exec(
        'codesign',
        [
          '--force',
          '--options',
          'runtime',
          '--timestamp',
          '--sign',
          fingerprint,
          '--keychain',
          keychain,
          ...(entitlements ? ['--entitlements', entitlements] : []),
          ...(identifier ? ['--identifier', identifier] : []),
          path,
        ],
        artifactKind
      );
    // Sign real Mach-O files first, then nested bundles from the inside out.
    // Frameworks and libraries never receive the executables' entitlements.
    // `own` names programs that get their own entitlements and signing name.
    const signNested = async (
      app,
      executableEntitlements,
      own = new Map(),
      kept = []
    ) => {
      async function visit(path) {
        if (kept.includes(path)) return;
        const stat = await lstat(path);
        if (stat.isSymbolicLink()) return;
        if (stat.isDirectory()) {
          for (const name of await readdir(path)) await visit(join(path, name));
          if (/\.(?:framework|app|xpc)$/.test(path) && path !== app) {
            const framework = path.endsWith('.framework');
            sign(
              path,
              framework
                ? 'framework'
                : path.endsWith('.xpc')
                  ? 'xpc-service'
                  : 'nested-application',
              framework ? undefined : executableEntitlements
            );
          }
        } else if (stat.isFile()) {
          const bytes = await readRegularFile(path);
          if (
            bytes.length >= 4 &&
            [
              0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe,
              0xbebafeca,
            ].includes(bytes.readUInt32BE(0))
          )
            sign(
              path,
              'mach-o',
              own.get(path)?.entitlements ??
                (path.startsWith(join(app, 'Contents', 'Resources'))
                  ? executableEntitlements
                  : undefined),
              own.get(path)?.identifier
            );
        }
      }
      await visit(app);
    };
    let verified = false;
    await callback({
      // An app without a provisioning profile, so it may carry no restricted
      // entitlement. It is never given the profile or the mobile app's grants.
      // `programs` gives a program inside the app, by its path from there, its
      // own entitlements file and signing name. It has none of the app's then.
      // macOS keeps saved keys for that name, so it must not depend on a file.
      async signStandaloneApp(
        app,
        {
          identifier,
          entitlements,
          programs = {},
          computerUse,
          enginePin,
          afterNestedSigning,
          isolatedPrograms,
        }
      ) {
        verified = false;
        stage = 'standalone-signing-input';
        if (
          !/^com\.tuturuuu\.[a-z.]+$/u.test(identifier) ||
          identifier.startsWith('com.tuturuuu.app') ||
          !(await lstat(join(app, 'Contents', 'Info.plist'))).isFile()
        )
          throw new Error('Invalid standalone signing input');
        const keysOf = async (file) =>
          assertSignedEntitlements(
            await readRegularFile(file, {
              encoding: 'utf8',
              maxBytes: identityOutputLimit,
            })
          );
        const requested = new Map([[app, await keysOf(entitlements)]]);
        const own = new Map();
        for (const [name, program] of Object.entries(programs)) {
          const path = join(app, name);
          if (
            !program.identifier.startsWith(`${identifier}.`) ||
            !(await lstat(path)).isFile()
          )
            throw new Error('Invalid standalone signing input');
          own.set(path, program);
          requested.set(path, await keysOf(program.entitlements));
        }
        stage = 'signature-verification';
        const helper = await computerUseGuard(
          app,
          computerUse,
          identifier,
          identity,
          inspect
        );
        const engine =
          enginePin &&
          (await signEngine(app, enginePin, own, { sign, exec, inspect }));
        if (isolatedPrograms) {
          isolatedPrograms.signIsolated((name, staged) => {
            const program = own.get(join(app, name));
            if (!program) throw new Error('Unknown isolated program');
            sign(staged, 'mach-o', program.entitlements, program.identifier);
            exec('codesign', ['--verify', '--strict', staged], 'mach-o');
          });
        }
        await signNested(app, entitlements, own, [
          helper.root,
          isolatedPrograms?.directory,
          engine?.path,
        ]);
        if (engine) recordEngine(app, engine, exec);
        // The enclosing signature must seal the final nested program pins.
        if (afterNestedSigning) await afterNestedSigning();
        sign(app, 'application', entitlements);
        exec(
          'codesign',
          ['--verify', '--deep', '--strict', app],
          'application'
        );
        stage = 'signing-team-verification';
        const details = inspect('codesign', ['-d', '--verbose=4', app], {
          encoding: 'utf8',
        });
        const lines = details.status === 0 ? details.stderr.split('\n') : [];
        if (
          !lines.includes(`Identifier=${identifier}`) ||
          !lines.includes(`TeamIdentifier=${process.env.APPLE_TEAM_ID}`)
        )
          throw new Error('Unexpected signing team');
        stage = 'signed-entitlements-verification';
        for (const [path, keys] of requested) {
          const signed = inspect(
            'codesign',
            ['-d', '--entitlements', '-', '--xml', path],
            { encoding: 'utf8', maxBuffer: identityOutputLimit }
          );
          if (
            assertSignedEntitlements(signedEntitlementsXml(signed, keys))
              .sort()
              .join() !== keys.sort().join()
          )
            throw new Error('Signed entitlements differ');
        }
        stage = 'signature-verification';
        await helper.verify();
        verified = true;
        return engine?.digest;
      },
      // Notarizing a disk image also issues tickets for the app inside it.
      stapleApp(app) {
        exec('xcrun', ['stapler', 'staple', app]);
        exec('xcrun', ['stapler', 'validate', app]);
        exec('spctl', ['--assess', '--type', 'execute', app]);
      },
      async signApp(app) {
        if (local) throw new Error('Standalone app required');
        verified = false;
        stage = 'developer-id-profile';
        const encoded = process.env.MACOS_DEVELOPER_ID_PROFILE_B64;
        const bytes = Buffer.from(encoded, 'base64');
        const contents = join(app, 'Contents');
        const embedded = join(contents, 'embedded.provisionprofile');
        const info = join(contents, 'Info.plist');
        if (
          !bytes.length ||
          bytes.length > 1048576 ||
          bytes.toString('base64') !== encoded ||
          !(await lstat(app)).isDirectory() ||
          !(await lstat(contents)).isDirectory() ||
          !(await lstat(info)).isFile()
        )
          throw new Error('Invalid direct signing input');
        await writePrivateInput(profile, bytes);
        const decoded = execute('security', ['cms', '-D', '-i', profile], {
          stdio: ['ignore', 'pipe', 'pipe'],
          maxBuffer: 2097152,
          timeout: 10000,
        });
        const xml = directEntitlements(
          execute,
          'render',
          decoded,
          certificateDigest(execute, identity, keychain, fingerprint),
          info,
          'apps/mobile/macos/Runner/Release.entitlements'
        );
        await writePrivateInput(rendered, xml);
        await writeFile(embedded, bytes, { flag: 'wx', mode: 0o644 });

        stage = 'signature-verification';
        await computerUseGuard(app);
        await signNested(app);
        sign(app, 'application', rendered);
        exec(
          'codesign',
          ['--verify', '--deep', '--strict', app],
          'application'
        );
        stage = 'signing-team-verification';
        const details = inspect('codesign', ['-d', '--verbose=4', app], {
          encoding: 'utf8',
        });
        if (
          details.status !== 0 ||
          !details.stderr
            .split('\n')
            .includes('Identifier=com.tuturuuu.app.mobile') ||
          !details.stderr
            .split('\n')
            .includes(`TeamIdentifier=${process.env.APPLE_TEAM_ID}`)
        )
          throw new Error('Unexpected signing team');
        // Check what codesign embedded, not the source file, before notarizing.
        stage = 'signed-entitlements-verification';
        const signed = inspect(
          'codesign',
          ['-d', '--entitlements', '-', '--xml', app],
          { encoding: 'utf8', maxBuffer: identityOutputLimit }
        );
        if (signed.status !== 0)
          throw new Error('Signed entitlements unreadable');
        const retained = await readRegularFile(embedded, {
          maxBytes: bytes.length,
        });
        assertSignedEntitlements(signed.stdout, {
          embeddedProfile: retained.equals(bytes),
        });
        if (!retained.equals(bytes))
          throw new Error('Embedded profile changed');
        directEntitlements(execute, 'verify', signed.stdout);
        verified = true;
      },
      async notarize(dmg, beforeSubmit) {
        stage = 'signed-entitlements-verification';
        if (!verified) throw new Error('App signature not verified');
        sign(dmg, 'disk-image');
        if (beforeSubmit) await beforeSubmit();
        const result = JSON.parse(
          exec('xcrun', [
            'notarytool',
            'submit',
            dmg,
            ...(local
              ? ['--keychain-profile', local.profile, '--keychain', keychain]
              : [
                  '--key',
                  key,
                  '--key-id',
                  process.env.APP_STORE_CONNECT_API_KEY_ID,
                  '--issuer',
                  process.env.APP_STORE_CONNECT_ISSUER_ID,
                ]),
            '--wait',
            '--timeout',
            '20m',
            '--output-format',
            'json',
          ])
        );
        if (result.status !== 'Accepted')
          throw new Error('Notarization not accepted');
        exec('xcrun', ['stapler', 'staple', dmg]);
        exec('xcrun', ['stapler', 'validate', dmg]);
        exec('spctl', [
          '--assess',
          '--type',
          'open',
          '--context',
          'context:primary-signature',
          dmg,
        ]);
      },
    });
  } catch {
    signingError = new Error(
      `macOS signing failed at ${stage}${failureDiagnostic}; no public release was created`
    );
  } finally {
    if (searchListWriteAttempted) {
      try {
        exec('security', [
          'list-keychains',
          '-d',
          'user',
          '-s',
          ...originalSearchList,
        ]);
        const restored = keychainSearchList(
          exec('security', ['list-keychains', '-d', 'user'])
        );
        restorationFailed =
          JSON.stringify(restored) !== JSON.stringify(originalSearchList);
      } catch {
        restorationFailed = true;
      }
    }
    try {
      if (keychainCreated) exec('security', ['delete-keychain', keychain]);
    } catch {
      keychainCleanupFailed = true;
    }
    const cleanup = await Promise.allSettled(
      [...privateInputWrites].map((path) => rm(path, { force: true }))
    );
    privateCleanupFailed = cleanup.some(
      (result) => result.status === 'rejected'
    );
  }
  if (restorationFailed)
    throw new Error(
      `${signingError ? `${signingError.message}; ` : ''}macOS signing failed at keychain-search-list-restoration; no public release was created`
    );
  if (privateCleanupFailed)
    throw new Error(
      `${signingError ? `${signingError.message}; ` : ''}macOS signing failed at private-input-cleanup; no public release was created`
    );
  if (keychainCleanupFailed)
    throw new Error(
      `${signingError ? `${signingError.message}; ` : ''}macOS signing failed at keychain-cleanup; no public release was created`
    );
  if (signingError) throw signingError;
}
