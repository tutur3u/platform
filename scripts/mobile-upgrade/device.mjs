/** Talks to one rooted emulator and records what an installed app stored. */
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isCertificate, readKeystore } from './keystore.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const REMOTE_TEMP = '/data/local/tmp/upgrade-test';
const KEYSTORE = '/data/misc/keystore/persistent.sqlite';
const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;

export class Device {
  constructor(app) {
    this.app = app;
    this.home = `/data/user/0/${app}`;
    // Where Android keeps an app's files, by the name used in recordings.
    this.roots = {
      data: this.home,
      data_de: `/data/user_de/0/${app}`,
      external: `/data/media/0/Android/data/${app}`,
      media: `/data/media/0/Android/media/${app}`,
      obb: `/data/media/0/Android/obb/${app}`,
    };
  }

  adb(args, { timeout = 60_000, encoding = 'utf8' } = {}) {
    return execFileSync('adb', args, {
      encoding: encoding === 'buffer' ? null : encoding,
      maxBuffer: 1024 ** 3,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
    });
  }

  shell(command, options) {
    return this.adb(['shell', command], options);
  }

  exists(file) {
    return (
      this.shell(`[ -e ${quote(file)} ] && echo yes || true`).trim() === 'yes'
    );
  }

  read(file) {
    return this.adb(['exec-out', `cat ${quote(file)}`], {
      encoding: 'buffer',
    });
  }

  /** Writes into an existing file, so its owner and security label stay. */
  overwrite(file, content) {
    if (!this.exists(file)) throw new Error(`${file} does not exist.`);
    const folder = mkdtempSync(path.join(tmpdir(), 'upgrade-write-'));
    try {
      const local = path.join(folder, 'content');
      writeFileSync(local, content);
      this.adb(['push', local, REMOTE_TEMP]);
      this.shell(
        `cat ${REMOTE_TEMP} > ${quote(file)}; rm ${REMOTE_TEMP}; sync`
      );
    } finally {
      rmSync(folder, { recursive: true });
    }
    if (hash(this.read(file)) !== hash(content)) {
      throw new Error(`${file} was not written.`);
    }
  }

  packageInfo() {
    const dump = this.shell(`dumpsys package ${this.app}`);
    const read = (pattern) => pattern.exec(dump)?.[1] ?? null;
    return {
      uid: Number(read(/(?:userId|appId)=(\d+)/u)),
      versionCode: Number(read(/versionCode=(\d+)/u)),
      firstInstallTime: read(/firstInstallTime=(.+)/u)?.trim(),
      lastUpdateTime: read(/lastUpdateTime=(.+)/u)?.trim(),
    };
  }

  /** Installs over what is there. `-r` keeps data and never uninstalls. */
  install(folder) {
    const apks = readdirSync(folder)
      .filter((name) => name.endsWith('.apk'))
      .map((name) => path.join(folder, name));
    if (apks.length === 0) throw new Error(`No APK in ${folder}.`);
    const output = this.adb(['install-multiple', '-r', ...apks], {
      timeout: 300_000,
    });
    if (!output.includes('Success')) throw new Error(output);
    return this.packageInfo();
  }

  /** start-emulator.sh fences the whole emulator; it must still be first. */
  assertFenced() {
    for (const command of ['iptables', 'ip6tables']) {
      const first = this.shell(`${command} -w -S OUTPUT`).split('\n')[1];
      const last = this.shell(`${command} -w -S upgrade_test`)
        .trim()
        .split('\n')
        .at(-1);
      if (
        first?.trim() !== '-A OUTPUT -j upgrade_test' ||
        !last?.startsWith('-A upgrade_test -j REJECT')
      ) {
        throw new Error(`The emulator is not fenced: ${first} / ${last}`);
      }
    }
  }

  /** Whether a shell command succeeds; the shell has root's network rights. */
  succeeds(command) {
    return (
      this.shell(`${command} > /dev/null 2>&1 && echo yes || true`).trim() ===
      'yes'
    );
  }

  /** Turns the network on. Only the stand-in services can be reached. */
  async goOnline() {
    this.assertFenced();
    this.shell('cmd connectivity airplane-mode disable; svc wifi enable');
    this.shell(
      'for i in $(seq 60); do dumpsys connectivity | grep -q "Active default network: [0-9]" && exit 0; sleep 1; done; exit 1',
      { timeout: 90_000 }
    );
    this.assertFenced();
    const connects = (host, port) =>
      this.succeeds(`nc -w 5 ${host} ${port} < /dev/null`);
    if (!connects('10.0.2.2', 443)) {
      throw new Error('The emulator cannot reach the stand-in services.');
    }
    const leaks = [
      connects('1.1.1.1', 443) && 'an https server',
      connects('10.0.2.3', 53) && "the emulator's name server",
      connects('8.8.8.8', 53) && 'a public name server',
      this.succeeds('ping -c 1 -W 5 8.8.8.8') && 'ping',
      !this.shell('ping -c 1 -W 5 example.com 2>&1 || true').includes(
        'unknown host'
      ) && 'name lookups through the Android resolver',
    ].filter(Boolean);
    if (leaks.length > 0) throw new Error(`Not fenced: ${leaks.join(', ')}`);
  }

  running() {
    return this.shell(`pidof ${this.app} || true`).trim() !== '';
  }

  async start() {
    this.adb(['logcat', '-c']);
    const activity = this.shell(
      `cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${this.app}`
    )
      .trim()
      .split('\n')
      .at(-1);
    const output = this.shell(`am start -W -n ${quote(activity)}`, {
      timeout: 120_000,
    });
    if (/Error/u.test(output)) throw new Error(output);
  }

  assertHealthy() {
    const log = this.adb(['logcat', '-d', '-b', 'crash']);
    if (log.includes(this.app)) {
      throw new Error(`The app crashed:\n${log.slice(-4000)}`);
    }
    if (!this.running()) throw new Error('The app is not running.');
  }

  /** Lets pending writes finish, then stops every process of the app. */
  async stop() {
    this.shell('input keyevent KEYCODE_HOME');
    await sleep(5000);
    this.shell(`am force-stop ${this.app}; sync`);
    if (this.running()) throw new Error('The app did not stop.');
  }

  screenshot() {
    return this.adb(['exec-out', 'screencap -p'], { encoding: 'buffer' });
  }

  /** Copies the stopped app's folders and hashes every file in them. */
  recordFiles() {
    const files = {};
    for (const [name, root] of Object.entries(this.roots)) {
      if (!this.exists(root)) continue;
      const folder = mkdtempSync(path.join(tmpdir(), 'upgrade-read-'));
      try {
        const archive = path.join(folder, 'files.tar');
        writeFileSync(
          archive,
          this.adb(['exec-out', `tar -C ${root} -cf - . 2>/dev/null`], {
            encoding: 'buffer',
            timeout: 300_000,
          })
        );
        const copy = path.join(folder, 'files');
        mkdirSync(copy);
        execFileSync('tar', ['-xf', archive, '-C', copy]);
        const found = hashFolder(copy, name);
        const expected = Number(
          this.shell(`find ${root} -type f -o -type l | wc -l`)
        );
        if (Object.keys(found).length !== expected) {
          throw new Error(
            `Copied ${Object.keys(found).length} of ${expected} files in ${root}.`
          );
        }
        Object.assign(files, found);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    }
    return files;
  }

  /** The app's keys from the Android 12+ keystore database. */
  async keystoreEntries(uid) {
    const folder = mkdtempSync(path.join(tmpdir(), 'upgrade-keys-'));
    try {
      // SQLite rebuilds the third file, an index of the log, by itself.
      for (const suffix of ['', '-wal']) {
        if (this.exists(KEYSTORE + suffix)) {
          writeFileSync(
            path.join(folder, `keys.sqlite${suffix}`),
            this.read(KEYSTORE + suffix)
          );
        }
      }
      return await readKeystore(path.join(folder, 'keys.sqlite'), uid);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  async recordKeys(uid) {
    return Object.fromEntries(
      (await this.keystoreEntries(uid)).map(({ id, alias, parts }) => [
        alias,
        hash(
          [id, ...parts.map(({ part, blob }) => `${part}:${hash(blob)}`)].join()
        ),
      ])
    );
  }

  async record() {
    if (this.running()) throw new Error('Stop the app before recording it.');
    const { uid } = this.packageInfo();
    return { files: this.recordFiles(), keys: await this.recordKeys(uid) };
  }

  /** The public half of a key pair in the keystore, as PEM. */
  async publicKey(uid, alias) {
    const entry = (await this.keystoreEntries(uid)).find(
      (candidate) => candidate.alias === alias
    );
    const certificate = entry?.parts.find(isCertificate);
    if (!certificate) throw new Error(`No certificate for ${alias}.`);
    return new X509Certificate(certificate.blob).publicKey.export({
      type: 'spki',
      format: 'pem',
    });
  }
}

function hashFolder(folder, prefix) {
  const found = {};
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    const name = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      Object.assign(found, hashFolder(file, name));
    } else {
      const bytes = entry.isSymbolicLink()
        ? Buffer.from(readlinkSync(file))
        : readFileSync(file);
      found[name] = {
        sha256: hash(bytes),
        size: bytes.length,
        mode: entry.isSymbolicLink()
          ? 'link'
          : (statSync(file).mode & 0o777).toString(8),
      };
    }
  }
  return found;
}
