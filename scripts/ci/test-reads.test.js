const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { reader } = require('./test-reads');
const { shim } = require('./unit-test-record');

const links = { '/w/packages/a/node_modules/@x/b': '/w/packages/b' };
function record(...lines) {
  const { line, finish } = reader({
    root: '/w',
    realpath(dir) {
      for (const [from, to] of Object.entries(links))
        if (dir === from || dir.startsWith(from + '/'))
          return to + dir.slice(from.length);
      if (dir.includes('/gone')) throw new Error('ENOENT');
      return dir;
    },
  });
  for (const text of lines) line(text);
  return finish();
}

test('separates contents, listings, checks and missing files', () => {
  const result = record(
    '10 openat(AT_FDCWD</w/packages/a>, "src/x.ts", O_RDONLY|O_CLOEXEC) = 20</w/packages/a/src/x.ts>',
    '10 openat(AT_FDCWD</w/packages/a>, "src", O_RDONLY|O_NONBLOCK|O_CLOEXEC|O_DIRECTORY) = 21</w/packages/a/src>',
    '10 getdents64(21</w/packages/a/src>, 0x7f /* 3 entries */, 32768) = 80',
    '10 statx(AT_FDCWD</w/packages/a>, "/w/package.json", AT_STATX_SYNC_AS_STAT, STATX_ALL, {stx_mask=STATX_ALL}) = 0',
    '10 newfstatat(20</w/packages/a/src/x.ts>, "", {st_mode=S_IFREG|0644, st_size=2}, AT_EMPTY_PATH) = 0',
    '10 access("/w/packages/a/src/y.ts", F_OK) = -1 ENOENT (No such file or directory)',
    '10 openat(AT_FDCWD</w>, "/usr/lib/x.so", O_RDONLY) = 22</usr/lib/x.so>'
  );
  assert.deepEqual(result.read, ['packages/a/src/x.ts']);
  assert.deepEqual(result.list, ['packages/a/src']);
  assert.deepEqual(result.stat, ['package.json']);
  assert.deepEqual(result.missing, ['packages/a/src/y.ts']);
  assert.deepEqual(result.outside, ['read /usr/lib/x.so']);
  assert.deepEqual(result.problems, {});
});

test('names the workspace behind an installed link', () => {
  const result = record(
    '10 openat(AT_FDCWD</w/packages/a>, "node_modules/@x/b/i.ts", O_RDONLY) = 20</w/packages/b/i.ts>',
    '10 statx(AT_FDCWD</w/packages/a>, "node_modules/@x/b/gone/j.ts", 0, 0, 0x7f) = -1 ENOENT (No such file or directory)'
  );
  assert.deepEqual(result.read, ['packages/b/i.ts']);
  assert.deepEqual(result.missing, ['packages/b/gone/j.ts']);
});

test('joins calls that another thread interrupted', () => {
  const result = record(
    '10 openat(AT_FDCWD</w>, "a.ts", O_RDONLY <unfinished ...>',
    '11 openat(AT_FDCWD</w>, "b.ts", O_RDONLY <unfinished ...>',
    '10 <... openat resumed>) = 20</w/a.ts>',
    '11 <... openat resumed>) = 21</w/b.ts>'
  );
  assert.deepEqual(result.read, ['a.ts', 'b.ts']);
  assert.equal(result.unfinished, 0);
});

test('marks files that the task wrote before or after using them', () => {
  const result = record(
    '10 openat(AT_FDCWD</w>, "out/r.json", O_WRONLY|O_CREAT|O_TRUNC, 0666) = 20</w/out/r.json>',
    '10 openat(AT_FDCWD</w>, "out/r.json", O_RDONLY) = 21</w/out/r.json>',
    '10 openat(AT_FDCWD</w>, "in.json", O_RDONLY) = 22</w/in.json>',
    '10 rename("/w/tmp.json", "/w/in.json") = 0'
  );
  assert.deepEqual(result.read, ['in.json', 'out/r.json', 'tmp.json']);
  assert.deepEqual(result.wrote, ['in.json', 'out/r.json', 'tmp.json']);
  assert.deepEqual(result.after, ['out/r.json']);
  assert.deepEqual(result.changed, ['in.json', 'tmp.json']);
});

test('keeps a read that follows a new mode, an addition or a link', () => {
  const result = record(
    '10 fchmodat(AT_FDCWD</w>, "a.sh", 0755) = 0',
    '10 openat(AT_FDCWD</w>, "a.sh", O_RDONLY) = 20</w/a.sh>',
    '10 openat(AT_FDCWD</w>, "log", O_WRONLY|O_CREAT|O_APPEND, 0666) = 21</w/log>',
    '10 openat(AT_FDCWD</w>, "log", O_RDONLY) = 22</w/log>',
    '10 link("/w/b.ts", "/w/c.ts") = 0',
    '10 openat(AT_FDCWD</w>, "b.ts", O_RDONLY) = 23</w/b.ts>'
  );
  assert.deepEqual(result.read, ['a.sh', 'b.ts', 'log']);
  assert.deepEqual(result.touched, ['a.sh', 'log']);
  assert.deepEqual(result.wrote, ['c.ts']);
  assert.deepEqual(result.after, ['a.sh', 'log']);
});

test('records the text of a new link and the link itself', () => {
  const result = record(
    '10 symlink("../shared", "/w/packages/a/shared") = 0',
    '10 symlinkat("x.ts", AT_FDCWD</w/packages/a>, "y.ts") = 0'
  );
  assert.deepEqual(result.links, ['../shared', 'x.ts']);
  assert.deepEqual(result.wrote, ['packages/a/shared', 'packages/a/y.ts']);
  assert.deepEqual(result.read, []);
  assert.deepEqual(result.problems, {});
});

test('names every network target and socket kind', () => {
  const result = record(
    '10 connect(5<socket:[1]>, {sa_family=AF_UNIX, sun_path="/var/run/docker.sock"}, 110) = 0',
    '10 connect(5<socket:[1]>, {sa_family=AF_INET6, sin6_port=htons(6379), sin6_flowinfo=htonl(0), inet_pton(AF_INET6, "::1", &sin6_addr), sin6_scope_id=0}, 28) = 0',
    '10 socket(AF_INET, SOCK_DGRAM|SOCK_CLOEXEC, IPPROTO_IP) = 6<UDP:[2]>'
  );
  assert.deepEqual(result.network, [
    '::1 port 6379',
    'opened AF_INET SOCK_DGRAM',
    'socket /var/run/docker.sock',
  ]);
});

test('reports everything it cannot follow', () => {
  const result = record(
    '10 stat("rel.ts", 0x7f) = 0',
    '10 io_uring_setup(256, {flags=0}) = 5<anon_inode:[io_uring]>',
    '10 <... openat resumed>) = 20</w/a.ts>',
    'noise',
    '10 connect(5<socket:[1]>, {sa_family=AF_INET, sin_port=htons(443), sin_addr=inet_addr("192.0.2.1")}, 16) = -1 EINPROGRESS (Operation now in progress)',
    '10 connect(5<socket:[1]>, {sa_family=AF_INET, sin_port=htons(6379), sin_addr=inet_addr("127.0.0.1")}, 16) = 0'
  );
  assert.deepEqual(result.problems, {
    'relative path in stat': 1,
    io_uring: 1,
    'lost start': 1,
    'unknown line': 1,
  });
  assert.deepEqual(result.network, [
    '127.0.0.1 port 6379',
    '192.0.2.1 port 443',
  ]);
});

test('keeps programs without their arguments', () => {
  const result = record(
    '10 execve("/usr/bin/git", ["git", "log"], 0x7f /* 50 vars */) = 0'
  );
  assert.deepEqual(result.programs, ['/usr/bin/git']);
  assert.ok(!JSON.stringify(result).includes('log'));
});

test('follows relative paths once the working folder is known', () => {
  const result = record(
    '10 access("early.ts", R_OK) = 0',
    '10 openat(AT_FDCWD</w>, "a.ts", O_RDONLY) = 20</w/a.ts>',
    '10 access("b.ts", R_OK) = 0',
    '10 chdir("packages/a") = 0',
    '10 readlink("x", "y", 4096) = -1 EINVAL (Invalid argument)',
    '10 rename("old.ts", "new.ts") = 0',
    '10 fchdir(20</w/packages/b>) = 0',
    '10 access("c.ts", R_OK) = -1 ENOENT (No such file or directory)',
    '10 chdir("/w/none") = -1 ENOENT (No such file or directory)',
    '10 access("d.ts", R_OK) = 0'
  );
  assert.deepEqual(result.stat, [
    'b.ts',
    'packages/a',
    'packages/a/x',
    'packages/b/d.ts',
  ]);
  assert.deepEqual(result.wrote, ['packages/a/new.ts', 'packages/a/old.ts']);
  assert.deepEqual(result.missing, ['none', 'packages/b/c.ts']);
  assert.deepEqual(result.problems, { 'relative path in access': 1 });
});

test('does not trust an older working folder after any thread moved', () => {
  const result = record(
    '11 openat(AT_FDCWD</w>, "a.ts", O_RDONLY) = 20</w/a.ts>',
    '10 chdir("/w/packages/a") = 0',
    '11 access("b.ts", R_OK) = 0',
    '12 +++ exited with 0 +++',
    '10 access("c.ts", R_OK) = 0',
    '10 +++ exited with 0 +++',
    '10 access("d.ts", R_OK) = 0',
    '13 chdir("/w/packages/a/node_modules/@x/b") = 0',
    '13 access("../e.ts", R_OK) = 0'
  );
  assert.deepEqual(result.stat, [
    'packages/a',
    'packages/a/c.ts',
    'packages/a/node_modules/@x/b',
    'packages/e.ts',
  ]);
  assert.deepEqual(result.problems, { 'relative path in access': 2 });
});

test('learns the working folder from getcwd', () => {
  const result = record(
    '10 getcwd("/w/packages/a", 4096) = 14',
    '10 access("b.ts", R_OK) = 0',
    '11 getcwd("(unreachable)/x", 4096) = 16',
    '11 access("c.ts", R_OK) = 0'
  );
  assert.ok(result.stat.includes('packages/a/b.ts'));
  assert.equal(result.problems['relative path in access'], 1);
});

test('does not trust a folder while any thread is moving', () => {
  const result = record(
    '10 chdir("/w/packages/a" <unfinished ...>',
    '11 openat(AT_FDCWD</w>, "a.ts", O_RDONLY) = 20</w/a.ts>',
    '11 access("b.ts", R_OK) = 0',
    '11 openat(AT_FDCWD</w>, "c.ts", O_RDONLY <unfinished ...>',
    '10 <... chdir resumed>) = 0',
    '11 <... openat resumed>) = 21</w/c.ts>',
    '11 access("d.ts", R_OK) = 0',
    '10 access("e.ts", R_OK) = 0'
  );
  assert.deepEqual(result.read, ['a.ts', 'c.ts']);
  assert.deepEqual(result.stat, ['packages/a', 'packages/a/e.ts']);
  assert.deepEqual(result.problems, { 'relative path in access': 2 });
});

test('traces only test tasks inside the repository', () => {
  const text = shim({
    bin: '/out/bin',
    out: '/out',
    bun: '/tools/bun',
    node: '/tools/node',
    root: '/w',
  })
    .replace("real='/tools/bun'", 'real=/bin/echo')
    .replace(/^strace(?:.*\\\n)+.*$/m, 'echo traced "$PATH"')
    .replace(/^rm .*$/m, '');
  const run = (cwd, ...args) =>
    spawnSync(
      '/bin/bash',
      ['--norc', '-c', text.replaceAll('$PWD', cwd), 'bun', ...args],
      {
        env: { PATH: '/a:/out/bin:/out/bin:/b' },
        encoding: 'utf8',
      }
    ).stdout.trim();
  assert.equal(run('/w/packages/a', 'run', 'test'), 'traced /a:/b');
  assert.equal(run('/tmp/x/packages/a', 'run', 'test'), 'run test');
  assert.equal(run('/w/packages/a', 'run', 'build'), 'run build');
});

test('accepts io_uring only when strace refused it', () => {
  const refused =
    '10 io_uring_setup(256, {flags=0}) = -1 ENOSYS (Function not implemented)';
  const result = record(refused + ' (INJECTED)', refused);
  assert.equal(result.blocked, 1);
  assert.deepEqual(result.problems, { io_uring: 1 });
});

test('uses the open file when a call names none', () => {
  const result = record(
    '10 statx(20</w/a.ts>, NULL, AT_EMPTY_PATH, STATX_ALL, {stx_size=1}) = 0',
    '10 utimensat(20</w/b.ts>, NULL, [UTIME_NOW, UTIME_NOW], 0) = 0'
  );
  assert.deepEqual(result.touched, ['b.ts']);
  assert.deepEqual(result.problems, {});
});
