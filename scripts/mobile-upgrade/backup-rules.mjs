#!/usr/bin/env node
/**
 * Reads the merged manifest and the backup rules out of a finished app bundle
 * and requires cloud backup and phone transfer to be off for the app's data.
 *
 *   backup-rules.mjs <bundle.aab>
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Every place where an app keeps files, device-protected storage included. */
export const DOMAINS = [
  'root',
  'file',
  'database',
  'sharedpref',
  'external',
  'device_root',
  'device_file',
  'device_database',
  'device_sharedpref',
];

/** Elements of an `aapt2 dump xmltree` text, each with its parent. */
export function parseTree(text) {
  const elements = [];
  const open = [];
  for (const line of text.split('\n')) {
    const element = /^( *)E: ([\w-]+)/u.exec(line);
    if (element) {
      const depth = element[1].length;
      while (open.length > 0 && open.at(-1).depth >= depth) open.pop();
      const found = {
        name: element[2],
        depth,
        parent: open.at(-1) ?? null,
        attributes: {},
      };
      elements.push(found);
      open.push(found);
      continue;
    }
    const attribute =
      /^ *A: (?:\S+:)?([\w-]+)(?:\(0x[0-9a-f]+\))?=(?:"([^"]*)"|(\S+))/u.exec(
        line
      );
    if (attribute && open.length > 0) {
      open.at(-1).attributes[attribute[1]] = attribute[2] ?? attribute[3];
    }
  }
  return elements;
}

/** `file(name)` returns the dump of the XML resource `@xml/name`. */
export function readBackupRules(manifestText, file) {
  const application = parseTree(manifestText).find(
    ({ name }) => name === 'application'
  );
  const { allowBackup, fullBackupContent, dataExtractionRules } =
    application?.attributes ?? {};
  const facts = [];
  const problems = [];
  const expect = (condition, fact) =>
    condition ? facts.push(fact) : problems.push(`Not true: ${fact}`);
  expect(allowBackup === 'false', 'allowBackup is false');

  const excluded = (reference, section, meaning) => {
    const name = /^@xml\/(\w+)$/u.exec(reference ?? '')?.[1];
    const rules = name ? parseTree(file(name)) : [];
    const inside = rules.filter((rule) => rule.parent?.name === section);
    const everything = DOMAINS.every((domain) =>
      inside.some(
        ({ name: kind, attributes }) =>
          kind === 'exclude' &&
          attributes.domain === domain &&
          attributes.path === '.'
      )
    );
    expect(
      everything && inside.every((rule) => rule.name === 'exclude'),
      `${meaning}: ${reference} <${section}> includes nothing and excludes all of ${DOMAINS.join(', ')}`
    );
  };
  excluded(
    dataExtractionRules,
    'cloud-backup',
    'Cloud backup, Android 12 and later'
  );
  excluded(
    dataExtractionRules,
    'device-transfer',
    'Phone transfer, Android 12 and later'
  );
  excluded(
    fullBackupContent,
    'full-backup-content',
    'Backup and transfer, Android 11 and earlier'
  );
  return { facts, problems };
}

function newestAapt2() {
  const tools = path.join(process.env.ANDROID_HOME ?? '', 'build-tools');
  const version = readdirSync(tools)
    .filter((name) => /^[\d.]+$/u.test(name))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .at(-1);
  return path.join(tools, version, 'aapt2');
}

export function inspectBundle(bundle, aapt2 = newestAapt2()) {
  const folder = mkdtempSync(path.join(tmpdir(), 'backup-rules-'));
  try {
    // aapt2 reads the bundle's base module once it is laid out as an APK.
    const app = path.join(folder, 'app');
    mkdirSync(app);
    const parts = ['manifest/AndroidManifest.xml', 'resources.pb', 'res/*'];
    execFileSync('unzip', [
      '-q',
      path.resolve(bundle),
      ...parts.map((part) => `base/${part}`),
      '-d',
      folder,
    ]);
    const base = path.join(folder, 'base');
    renameSync(
      path.join(base, 'manifest/AndroidManifest.xml'),
      path.join(app, 'AndroidManifest.xml')
    );
    for (const part of ['resources.pb', 'res']) {
      renameSync(path.join(base, part), path.join(app, part));
    }
    const apk = path.join(folder, 'app.apk');
    execFileSync('zip', ['-q', '-r', apk, '.'], { cwd: app });
    const dump = (...args) =>
      execFileSync(aapt2, ['dump', ...args], {
        encoding: 'utf8',
        maxBuffer: 1024 ** 3,
      });
    const tree = (file) => dump('xmltree', apk, '--file', file);
    const resources = dump('resources', apk);
    return readBackupRules(tree('AndroidManifest.xml'), (name) => {
      const file = new RegExp(
        ` xml/${name}\\n +\\(\\) \\(file\\) (\\S+)`,
        'u'
      ).exec(resources)?.[1];
      if (!file) throw new Error(`The bundle has no @xml/${name}.`);
      return tree(file);
    });
  } finally {
    rmSync(folder, { recursive: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [bundle, aapt2] = process.argv.slice(2);
  const { facts, problems } = inspectBundle(bundle, aapt2);
  const digest = createHash('sha256')
    .update(readFileSync(bundle))
    .digest('hex');
  console.log(`Backup rules in the finished bundle ${digest}:`);
  for (const fact of facts) console.log(`- ${fact}`);
  for (const problem of problems) console.error(`- ${problem}`);
  if (problems.length > 0) process.exitCode = 1;
}
