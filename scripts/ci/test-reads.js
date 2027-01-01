// Records what a traced unit test task reads. strace writes to stdin, one
// record goes to the file named in the first argument. Only paths, program
// names and network targets are kept, never file contents or arguments.
const fs = require('node:fs');
const path = require('node:path').posix;
const { createInterface } = require('node:readline');

const unescape = (text) =>
  text.includes('\\')
    ? text.replace(
        /\\(?:([0-7]{1,3})|x([0-9a-f]{2})|(.))/g,
        (_, oct, hex, one) =>
          oct || hex
            ? String.fromCharCode(oct ? parseInt(oct, 8) : parseInt(hex, 16))
            : ({ n: '\n', t: '\t', r: '\r', v: '\v', f: '\f' }[one] ?? one)
      )
    : text;

// `AT_FDCWD</dir>, "name"`, `5</dir>, "name"` and plain `"name"`.
const target =
  /(?:(?:AT_FDCWD|\d+)(?:<((?:[^>\\]|\\.)*)>)?, )?"((?:[^"\\]|\\.)*)"/;
const absent = /^-1 (?:ENOENT|ENOTDIR)\b/;
const changes =
  /^(?:rename|unlink|rmdir|mkdir|mknod|symlink|link|truncate|creat)/;
// These leave the earlier contents in place.
const touches = /^(?:chmod|fchmodat|chown|lchown|fchownat|utime|futimesat)/;

function reader({ root, realpath = fs.realpathSync.native }) {
  const inputs = ['read', 'list', 'stat', 'missing'];
  // `after` names inputs that the task had written or touched before. `changed`
  // names inputs that it wrote or touched later. Both need a decision each.
  const kinds = [...inputs, 'wrote', 'touched', 'after', 'changed', 'links'];
  const found = Object.fromEntries(
    [...kinds, 'outside', 'programs', 'network'].map((kind) => [
      kind,
      new Set(),
    ])
  );
  const problems = new Map();
  const pending = new Map();
  const folders = new Map();
  // Working folder of each process or thread, learned from its own calls.
  const cwds = new Map();
  // Processes inside a call that changes the folder, and how many did so.
  const moving = new Set();
  let moves = 0;
  let blocked = 0;
  let lines = 0;

  const problem = (name) => problems.set(name, (problems.get(name) ?? 0) + 1);
  // Follows links in the folder part, also when the last part does not exist.
  const folder = (dir) => {
    if (folders.has(dir)) return folders.get(dir);
    let result;
    try {
      result = realpath(dir);
    } catch {
      const up = path.dirname(dir);
      return up === dir ? dir : path.join(folder(up), path.basename(dir));
    }
    folders.set(dir, result);
    return result;
  };
  const place = (file) =>
    path.join(folder(path.dirname(file)), path.basename(file));
  const inside = (file) => file === root || file.startsWith(root + '/');
  const add = (kind, file) => {
    const input = inputs.includes(kind);
    if (!inside(file)) {
      found.outside.add(kind + ' ' + file);
      return;
    }
    const name = path.relative(root, file) || '.';
    if (input && (found.wrote.has(name) || found.touched.has(name)))
      found.after.add(name);
    if (!input && inputs.some((other) => found[other].has(name)))
      found.changed.add(name);
    found[kind].add(name);
  };

  function moved(pid, dir) {
    // Threads share a working folder, but strace does not name the group. All
    // others have to show theirs again before a relative path is accepted.
    moves += 1;
    cwds.clear();
    if (dir) cwds.set(pid, dir);
  }

  // While a move is under way, the folder that others see is not certain.
  const cwd = (pid) => (moving.size ? undefined : cwds.get(pid));

  function call(pid, name, args, result) {
    // strace refuses io_uring, so that every read is a call it can print.
    if (name === 'io_uring_setup' && /^-1 ENOSYS .*INJECTED/.test(result)) {
      blocked += 1;
      return;
    }
    if (name.startsWith('io_uring')) return problem('io_uring');
    if (name === 'connect') {
      const [, family = 'unknown'] = /sa_family=(\w+)/.exec(args) ?? [];
      const [, address = ''] =
        /inet_(?:addr|pton)\((?:AF_INET6, )?"([^"]+)"/.exec(args) ?? [];
      const [, port = ''] = /htons\((\d+)\)/.exec(args) ?? [];
      const [, socket = 'unnamed'] = /sun_path=(@?"[^"]*")/.exec(args) ?? [];
      return void found.network.add(
        /^AF_INET/.test(family)
          ? address + ' port ' + port
          : family === 'AF_UNIX'
            ? 'socket ' + socket.replaceAll('"', '')
            : family
      );
    }
    // Shows traffic that needs no connect, such as UDP.
    if (name === 'socket') {
      const [, family, type] = /^(\w+), (\w+)/.exec(args) ?? [];
      if (!type) return problem('unknown socket');
      return void found.network.add('opened ' + family + ' ' + type);
    }
    const failed = result.startsWith('-1');
    if (name.startsWith('getdents')) {
      const [, dir] = /^\d+<((?:[^>\\]|\\.)*)>/.exec(args) ?? [];
      if (!dir) return problem('unnamed folder');
      return add('list', unescape(dir));
    }
    if (name === 'fchdir') {
      if (failed) return;
      const [, dir] = /^\d+<((?:[^>\\]|\\.)*)>/.exec(args) ?? [];
      moved(pid, dir && unescape(dir));
      return dir ? undefined : problem('unnamed folder');
    }
    const [, shown] = /^AT_FDCWD<((?:[^>\\]|\\.)*)>/.exec(args) ?? [];
    if (shown) cwds.set(pid, unescape(shown));
    if (name === 'getcwd') {
      const [, current] = /^"(\/(?:[^"\\]|\\.)*)"/.exec(args) ?? [];
      if (!failed && current) cwds.set(pid, unescape(current));
    }
    // No name: the call is about the open file, which its open recorded.
    const [, open] = /^\d+<((?:[^>\\]|\\.)*)>, NULL\b/.exec(args) ?? [];
    if (open)
      return touches.test(name) ? add('touched', unescape(open)) : undefined;
    let match = target.exec(args);
    if (match && name.startsWith('symlink')) {
      // The first text is what the link will say, not a file that is used.
      if (!result.startsWith('-1')) found.links.add(unescape(match[2]));
      match = target.exec(args.slice(match.index + match[0].length));
    }
    if (!match) return problem('no path in ' + name);
    const [, named, raw] = match;
    const base = named ? unescape(named) : cwd(pid);
    let file = unescape(raw);
    // An empty name means the open file itself, which its open already recorded.
    if (!file) return;
    if (!file.startsWith('/')) {
      if (!base) return problem('relative path in ' + name);
      file = path.join(base, file);
    }
    if (name === 'chdir' && !failed) moved(pid, folder(path.normalize(file)));
    file = place(path.normalize(file).replace(/(.)\/$/, '$1'));
    if (name.startsWith('exec')) {
      if (!failed)
        found.programs.add(inside(file) ? path.relative(root, file) : file);
      else if (absent.test(result)) add('missing', file);
      if (!failed) add('read', file);
      return;
    }
    if (failed && (changes.test(name) || touches.test(name)))
      return add(absent.test(result) ? 'missing' : 'stat', file);
    if (touches.test(name)) return add('touched', file);
    if (changes.test(name)) {
      // A link keeps the first file and uses its contents under a new name.
      if (/^link/.test(name)) add('read', file);
      else {
        if (/^(?:rename|truncate)/.test(name)) add('read', file);
        add('wrote', file);
      }
      if (/^(?:rename|link)/.test(name)) {
        const rest = args.slice(match.index + match[0].length);
        const second = target.exec(rest);
        const next = second && unescape(second[2]);
        if (!next) return problem('no second path in ' + name);
        const from = second[1] ? unescape(second[1]) : cwd(pid);
        if (!next.startsWith('/') && !from)
          return problem('relative path in ' + name);
        add(
          'wrote',
          place(
            path.normalize(path.join(next.startsWith('/') ? '/' : from, next))
          )
        );
      }
      return;
    }
    if (failed) return add(absent.test(result) ? 'missing' : 'stat', file);
    if (!name.startsWith('open')) return add('stat', file);
    const [, opened] = /^\d+<((?:[^>\\]|\\.)*)>/.exec(result) ?? [];
    const real = opened ? unescape(opened) : folder(file);
    if (/O_(?:WRONLY|RDWR|CREAT|TRUNC)/.test(args)) {
      // Opening for reading and writing may use the earlier contents.
      if (/O_RDWR/.test(args)) add('read', real);
      // The same holds for adding to a file. Only a new or emptied file is
      // independent of what was there.
      const fresh = /O_(?:TRUNC|EXCL|TMPFILE)/.test(args);
      return add(fresh ? 'wrote' : 'touched', real);
    }
    // The name used can differ from the file found, through a link.
    if (real !== file) add('stat', file);
    add(/O_DIRECTORY/.test(args) ? 'list' : 'read', real);
  }

  function line(text) {
    lines += 1;
    const [, pid, rest] = /^(\d+) +(.*)$/.exec(text) ?? [];
    if (!pid) return problem('unknown line');
    if (/^(?:\+\+\+|---)/.test(rest)) {
      if (rest.startsWith('+++')) {
        pending.delete(pid);
        moving.delete(pid);
        cwds.delete(pid);
      }
      return;
    }
    let full = rest;
    const start = / <unfinished \.\.\.>$/.exec(rest);
    if (start) {
      if (/^f?chdir\(/.test(rest)) moving.add(pid);
      pending.set(pid, { text: rest.slice(0, start.index), moves });
      return;
    }
    let stale = false;
    const resumed = /^<\.\.\. \w+ resumed>/.exec(rest);
    if (resumed) {
      if (!pending.has(pid)) return problem('lost start');
      const before = pending.get(pid);
      full = before.text + rest.slice(resumed[0].length);
      // Another process moved during this call, so its folder may be old.
      stale = before.moves !== moves;
      pending.delete(pid);
      moving.delete(pid);
    }
    const [, name, args, result] =
      /^(\w+)\((.*)\) += (-?\d.*|\?.*)$/.exec(full) ?? [];
    if (!name) return problem('unknown call');
    // The process ended inside the call, so nothing was returned to it.
    if (result.startsWith('?')) return;
    call(pid, name, args, result);
    if (stale) cwds.delete(pid);
  }

  const finish = () => ({
    lines,
    blocked,
    unfinished: pending.size,
    problems: Object.fromEntries(problems),
    ...Object.fromEntries(
      Object.entries(found).map(([kind, set]) => [kind, [...set].sort()])
    ),
  });
  return { line, finish };
}

async function main([output, root]) {
  if (!output || !path.isAbsolute(root ?? ''))
    throw new Error('Usage: test-reads.js <output> <root>');
  // strace stops this pipe only after the task, so a signal must not end it.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.on(signal, () => {});
  const { line, finish } = reader({ root: fs.realpathSync(root) });
  for await (const text of createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  }))
    line(text);
  fs.writeFileSync(output, JSON.stringify(finish()), { flag: 'wx' });
}

module.exports = { reader };
if (require.main === module)
  main(process.argv.slice(2)).catch((error) => {
    console.error('Reads were not recorded: ' + error.message);
    process.exitCode = 1;
  });
