import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The bundle merges src/i18n/shell-messages fragments the way each app's
// request config does, so fragment-shipped namespaces count.
const { readAppMessageBundle } = createRequire(import.meta.url)(
  './i18n-common.js'
);

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const appsDir = path.join(repoRoot, 'apps');
const REQUIRED_MESSAGE_KEYS = [
  'common.retry',
  'notifications.accept',
  'notifications.decline',
];

function listSourceFiles(directory) {
  if (!fs.existsSync(directory)) return [];

  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return listSourceFiles(entryPath);
    return /\.[cm]?[jt]sx?$/u.test(entry.name) ? [entryPath] : [];
  });
}

function getMessage(messages, key) {
  return key.split('.').reduce((value, segment) => value?.[segment], messages);
}

test('every app rendering the shared notification bell ships its message contract', () => {
  const checkedApps = [];

  for (const entry of fs.readdirSync(appsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;

    const appDir = path.join(appsDir, entry.name);
    const notificationSource = listSourceFiles(path.join(appDir, 'src')).some(
      (sourceFile) =>
        fs.readFileSync(sourceFile, 'utf8').includes('NotificationPopover')
    );
    if (!notificationSource) continue;

    checkedApps.push(entry.name);
    for (const locale of ['en', 'vi']) {
      const messages = readAppMessageBundle(appDir, locale);
      assert.ok(
        messages,
        `${entry.name} renders notifications but has no ${locale} messages`
      );
      for (const key of REQUIRED_MESSAGE_KEYS) {
        assert.equal(
          typeof getMessage(messages, key),
          'string',
          `${entry.name}/${locale} is missing ${key}`
        );
      }
    }
  }

  assert.ok(checkedApps.length >= 10, 'expected the registered satellite apps');
});
