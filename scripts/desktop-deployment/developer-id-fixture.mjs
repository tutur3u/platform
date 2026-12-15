import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withMacosSigning as signing } from './sign-macos.mjs';

const certificate = Buffer.from('fixture-certificate');
export const fingerprint = 'A'.repeat(40);
const digest = createHash('sha256')
  .update(certificate)
  .digest('hex')
  .toUpperCase();
export const certificateListing = `SHA-256 hash: ${digest}\nSHA-1 hash: ${fingerprint}\n`;
export const profileInput = Buffer.from('fixture-profile').toString('base64');
export const details =
  'Identifier=com.tuturuuu.app.mobile\nTeamIdentifier=TEAM123456\n';
export const grants = `
  <key>com.apple.application-identifier</key>
  <string>TEAM123456.com.tuturuuu.app.mobile</string>
  <key>com.apple.developer.team-identifier</key><string>TEAM123456</string>
  <key>keychain-access-groups</key><array><string>TEAM123456.*</string></array>`;
export const profileXml = `<plist version="1.0"><dict>
  <key>Platform</key><array><string>OSX</string></array>
  <key>ProvisionsAllDevices</key><true/>
  <key>ExpirationDate</key><date>2099-01-01T00:00:00Z</date>
  <key>TeamIdentifier</key><array><string>TEAM123456</string></array>
  <key>ApplicationIdentifierPrefix</key><array><string>TEAM123456</string></array>
  <key>DeveloperCertificates</key><array><data>${certificate.toString('base64')}</data></array>
  <key>Entitlements</key><dict>${grants}</dict>
</dict></plist>`;
export const signedXml = `<plist version="1.0"><dict>
  ${grants.replace('TEAM123456.*', 'TEAM123456.com.tuturuuu.app.mobile')}
  <key>com.apple.security.device.audio-input</key><true/>
  <key>com.apple.security.device.camera</key><true/>
</dict></plist>`;

export async function prepareFixture(app, bundle = 'com.tuturuuu.app.mobile') {
  await mkdir(join(app, 'Contents'), { recursive: true });
  await writeFile(
    join(app, 'Contents', 'Info.plist'),
    `<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${bundle}</string></dict></plist>`
  );
}

// The Windows desktop job exercises the same plist validator as macOS.
export function runFixturePython(args, options) {
  if (process.platform !== 'win32')
    return execFileSync('/usr/bin/python3', args, options);
  return execFileSync('python.exe', args, {
    ...options,
    env: { Path: process.env.Path, SystemRoot: process.env.SystemRoot },
  });
}

// Existing identity/notary controls use an isolated in-memory search list.
export function withMacosSigning(callback, options = {}) {
  let list = [];
  return signing(callback, {
    ...options,
    execute(command, args, settings) {
      if (command === '/usr/bin/python3')
        return runFixturePython(args, settings);
      if (command === 'security' && args[0] === 'cms')
        return options.profile ?? profileXml;
      if (command === 'security' && args[0] === 'find-certificate')
        return options.listing ?? certificateListing;
      const result = options.execute(command, args, settings);
      if (command !== 'security' || args[0] !== 'list-keychains') return result;
      if (args.includes('-s')) {
        list = args.slice(args.indexOf('-s') + 1);
        return '';
      }
      return list.map((name) => JSON.stringify(name)).join('\n');
    },
  });
}

const inputs = {
  MACOS_DEVELOPER_ID_PROFILE_B64: profileInput,
  MACOS_CERTIFICATE_P12_B64: Buffer.from('fixture-certificate').toString(
    'base64'
  ),
  MACOS_CERTIFICATE_PASSWORD: 'fixture-password',
  MACOS_SIGNING_IDENTITY: 'Developer ID Application: Fixture (TEAM123456)',
  APPLE_TEAM_ID: 'TEAM123456',
  APP_STORE_CONNECT_API_KEY_ID: 'fixture-key',
  APP_STORE_CONNECT_ISSUER_ID: 'fixture-issuer',
  APP_STORE_CONNECT_PRIVATE_KEY_P8_B64: Buffer.from(
    'fixture-private-key'
  ).toString('base64'),
};
export const identityRow = (
  hash = fingerprint,
  name = inputs.MACOS_SIGNING_IDENTITY
) => `1) ${hash} "${name}"`;
export const validIdentities = `${identityRow()}\n1 valid identities found\n`;
export const inspectSigned =
  (entitlements = signedXml) =>
  (command, args) =>
    args.includes('--entitlements')
      ? { status: entitlements ? 0 : 1, stdout: entitlements, stderr: '' }
      : { status: 0, stderr: details };
export async function fixture(callback) {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-signer-'));
  const previous = Object.fromEntries(
    Object.keys({
      ...inputs,
      RUNNER_TEMP: directory,
      DESKTOP_SIGNING_TEMP: directory,
    }).map((key) => [key, process.env[key]])
  );
  Object.assign(process.env, inputs, {
    RUNNER_TEMP: directory,
    DESKTOP_SIGNING_TEMP: directory,
  });
  try {
    await callback(directory);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(directory, { recursive: true, force: true });
  }
}
