/** Talks to one iPhone simulator and records what an installed app stored. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const METADATA = '.com.apple.mobile_container_manager.metadata.plist';

/** A simulator that has just started can take minutes for a small command. */
export function run(command, args, timeout = 300_000) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 ** 2,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
    });
  } catch (error) {
    // The error of a timeout does not name the command.
    error.message = `${command} ${args.slice(0, 3).join(' ')}: ${error.message}`;
    throw error;
  }
}

/** Reads any property list, whatever types it holds, as text per entry. */
const PLIST = `
import hashlib, json, plistlib, sys
with open(sys.argv[1], 'rb') as file:
    values = plistlib.load(file)
print(json.dumps({key: repr(value) for key, value in values.items()}))
`;
export const readPlist = (file) =>
  JSON.parse(run('python3', ['-I', '-c', PLIST, file]));

/** Each setting becomes an entry of its own, because both apps share a file. */
export function settingEntries(name, settings) {
  return Object.fromEntries(
    Object.entries(settings).map(([key, value]) => [
      `${name}#${key}`,
      { sha256: hash(value), size: value.length, mode: 'setting' },
    ])
  );
}

export function hashFolder(folder, prefix, isSettings = () => false) {
  const found = {};
  for (const entry of readdirSync(folder).sort()) {
    const file = path.join(folder, entry);
    const name = `${prefix}/${entry}`;
    const info = lstatSync(file);
    if (info.isDirectory()) {
      Object.assign(found, hashFolder(file, name, isSettings));
    } else if (isSettings(name)) {
      Object.assign(found, settingEntries(name, readPlist(file)));
    } else if (info.isFile() || info.isSymbolicLink()) {
      const bytes = info.isFile()
        ? readFileSync(file)
        : Buffer.from(readlinkSync(file));
      found[name] = {
        sha256: hash(bytes),
        size: bytes.length,
        mode: (info.mode & 0o777).toString(8),
      };
    }
  }
  return found;
}

/**
 * The keychain rows of one app as stored, still encrypted. A row that is
 * written again gets another date and ciphertext, even for the same value.
 */
export async function readKeychain(file, app) {
  const { DatabaseSync } = await import('node:sqlite');
  const database = new DatabaseSync(file);
  const rows = {};
  try {
    for (const table of ['genp', 'inet', 'keys', 'cert']) {
      const query = database.prepare(
        `SELECT * FROM ${table} WHERE agrp LIKE '%.' || ? OR agrp = ?`
      );
      query.setReadBigInts(true);
      for (const row of query.all(app, app)) {
        const text = JSON.stringify(row, (_, value) => {
          if (typeof value === 'bigint') return value.toString();
          return value instanceof Uint8Array
            ? Buffer.from(value).toString('hex')
            : value;
        });
        rows[`${row.agrp} ${table} ${row.rowid}`] = hash(text);
      }
    }
  } finally {
    database.close();
  }
  return rows;
}

export class Simulator {
  constructor(app) {
    this.app = app;
    /** Every command that ran twice, for the summary. */
    this.repeats = [];
    this.started = Date.now();
    const { devices } = JSON.parse(
      this.simctl(['list', 'devices', 'available', '--json'])
    );
    const version = (runtime) =>
      Number(/\.iOS-(\d+)-(\d+)/u.exec(runtime)?.slice(1).join('.') ?? 0);
    const [phone] = Object.entries(devices)
      .filter(([runtime]) => version(runtime) > 0)
      .sort(([first], [second]) => version(second) - version(first))
      .flatMap(([runtime, list]) => list.map((one) => ({ ...one, runtime })))
      .filter(({ name }) => name.startsWith('iPhone'));
    if (!phone) throw new Error('This machine has no iPhone simulator.');
    this.phone = phone;
    this.home = path.join(
      homedir(),
      'Library/Developer/CoreSimulator/Devices',
      phone.udid,
      'data'
    );
  }

  simctl(args, timeout) {
    return run('xcrun', ['simctl', ...args], timeout);
  }

  /** For commands that may run twice. The first ones can get stuck. */
  twice(args, timeout) {
    try {
      return this.simctl(args, timeout);
    } catch (error) {
      console.log(`Try again: ${error.message}`);
      this.repeats.push(error.message.split('\n')[0]);
      return this.simctl(args, timeout);
    }
  }

  boot() {
    this.simctl(['bootstatus', this.phone.udid, '-b'], 900_000);
    // The keyboard explains itself once and would cover the first field.
    this.twice([
      'spawn',
      this.phone.udid,
      'defaults',
      'write',
      'com.apple.keyboard.preferences',
      'DidShowContinuousPathIntroduction',
      '-bool',
      'true',
    ]);
  }

  /** Installs over what is there and never uninstalls. */
  install(bundle) {
    this.twice(['install', this.phone.udid, bundle]);
    const plist = path.join(this.container('app'), 'Info.plist');
    const info = readPlist(plist);
    return {
      number: Number(info.CFBundleVersion.replaceAll("'", '')),
      data: this.container('data'),
    };
  }

  container(kind) {
    return this.twice([
      'get_app_container',
      this.phone.udid,
      this.app,
      kind,
    ]).trim();
  }

  /** Folders shared between an app and its extensions, by group name. */
  groups() {
    const root = path.join(this.home, 'Containers/Shared/AppGroup');
    if (!existsSync(root)) return {};
    return Object.fromEntries(
      readdirSync(root)
        .map((name) => path.join(root, name))
        .filter((folder) => existsSync(path.join(folder, METADATA)))
        .map((folder) => [
          readPlist(
            path.join(folder, METADATA)
          ).MCMMetadataIdentifier.replaceAll("'", ''),
          folder,
        ])
        .filter(([group]) => group.includes(this.app))
    );
  }

  async stop() {
    try {
      this.simctl(['terminate', this.phone.udid, this.app]);
    } catch (error) {
      if (error.code === 'ETIMEDOUT') throw error;
      // It had already stopped.
    }
    // The system writes an app's settings a little later than the app ends.
    await sleep(8000);
  }

  /** One setting of the app as text, or null when it is not stored. */
  setting(name) {
    const file = path.join(
      this.container('data'),
      `Library/Preferences/${this.app}.plist`
    );
    return existsSync(file) ? (readPlist(file)[name] ?? null) : null;
  }

  /** Gives the installed helper (flutter-data.dart) one command. */
  async askHelper(command) {
    const file = (name) =>
      path.join(
        this.container('data'),
        'Library/Caches',
        `upgrade-test-${name}.json`
      );
    const answer = file('answer');
    rmSync(answer, { force: true });
    writeFileSync(file('command'), JSON.stringify(command));
    this.simctl(['launch', this.phone.udid, this.app]);
    const limit = Date.now() + 180_000;
    while (!existsSync(answer)) {
      if (Date.now() > limit) throw new Error('The helper did not answer.');
      await sleep(1000);
    }
    const result = JSON.parse(readFileSync(answer, 'utf8'));
    rmSync(answer);
    await this.stop();
    if (result.error) throw new Error(`The helper failed: ${result.error}`);
    return result;
  }

  /** The system's reports about crashes of the app since the test began. */
  crashReports() {
    const folder = path.join(homedir(), 'Library/Logs/DiagnosticReports');
    if (!existsSync(folder)) return [];
    return readdirSync(folder)
      .filter((name) => name.endsWith('.ips'))
      .map((name) => path.join(folder, name))
      .filter(
        (file) =>
          lstatSync(file).mtimeMs >= this.started &&
          readFileSync(file, 'utf8').includes(`"${this.app}"`)
      );
  }

  async record() {
    const settings = `data/Library/Preferences/${this.app}.plist`;
    const files = hashFolder(
      this.container('data'),
      'data',
      (name) => name === settings
    );
    for (const [group, folder] of Object.entries(this.groups())) {
      Object.assign(files, hashFolder(folder, `group:${group}`));
    }
    const folder = mkdtempSync(path.join(tmpdir(), 'upgrade-keychain-'));
    try {
      const name = 'keychain-2-debug.db';
      for (const suffix of ['', '-wal']) {
        const file = path.join(this.home, 'Library/Keychains', name + suffix);
        if (existsSync(file)) {
          copyFileSync(file, path.join(folder, name + suffix));
        }
      }
      return {
        files,
        keys: await readKeychain(path.join(folder, name), this.app),
      };
    } finally {
      rmSync(folder, { recursive: true });
    }
  }
}
