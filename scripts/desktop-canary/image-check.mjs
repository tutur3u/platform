import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSnapshotSync } from '../safe-fs.js';

// The signing wrapper redacts callback errors. Report only fixed stage names
// before it replaces the error, never command output or local paths.
export async function checkImage(inspect, cleanup, report = console.error) {
  const errors = [];
  try {
    await inspect();
  } catch (error) {
    errors.push(error);
  }
  const inspectionErrors = errors.length;
  try {
    await cleanup();
  } catch (error) {
    errors.push(error);
  }
  if (inspectionErrors) report('Canary disk image inspection failed');
  if (errors.length > inspectionErrors)
    report('Canary disk image cleanup failed');
  if (errors.length === 2)
    throw new AggregateError(
      errors,
      'Disk image inspection and cleanup failed',
      {
        cause: errors[0],
      }
    );
  if (errors.length) throw errors[0];
}

function snapshot(file) {
  const { data, stat } = readFileSnapshotSync(file, {
    maxBytes: 1024 * 1024 * 1024,
  });
  assert.equal(stat.uid, process.getuid());
  assert.equal(stat.nlink, 1);
  assert.equal(stat.mode & 0o022, 0);
  return [
    stat.dev,
    stat.ino,
    stat.mode,
    stat.mtimeMs,
    createHash('sha256').update(data).digest('hex'),
    stat.ctimeMs,
  ];
}

export async function inspectImage(temp, image, product, inspect) {
  // Verification caches the checksum in an extended attribute, changing
  // ctime. Bind the bytes and file before it, then also pin ctime for mount.
  const initial = snapshot(image);
  execFileSync('/usr/bin/hdiutil', ['verify', image], {
    stdio: 'pipe',
    timeout: 60000,
  });
  const identity = snapshot(image);
  assert.deepEqual(identity.slice(0, -1), initial.slice(0, -1));
  const mount = mkdtempSync(join(temp, 'inspect-image-'));

  const before = lstatSync(mount);
  await checkImage(
    async () => {
      execFileSync(
        '/usr/bin/hdiutil',
        [
          'attach',
          '-readonly',
          '-nobrowse',
          '-noautoopen',
          '-mountpoint',
          mount,
          image,
        ],
        { stdio: 'pipe', timeout: 60000 }
      );
      assert.notEqual(lstatSync(mount).dev, before.dev);
      assert.deepEqual(
        readdirSync(mount).filter((name) => !name.startsWith('.')),
        [product + '.app']
      );
      await inspect(join(mount, product + '.app'));
    },
    () => {
      const mounted = lstatSync(mount);
      if (mounted.isDirectory() && mounted.dev !== before.dev) {
        const detach = () =>
          execFileSync('/usr/bin/hdiutil', ['detach', mount], {
            stdio: 'pipe',
            timeout: 60000,
          });
        try {
          detach();
        } catch (error) {
          const current = lstatSync(mount);
          if (current.dev !== mounted.dev || current.ino !== mounted.ino)
            throw error;
          detach();
        }
      }
      const restored = lstatSync(mount);
      assert.equal(restored.dev, before.dev);
      assert.equal(restored.ino, before.ino);
    }
  );

  rmdirSync(mount);
  assert.deepEqual(snapshot(image), identity);
}
