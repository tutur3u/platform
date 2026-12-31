// Loaded into every Node process of a unit test run through NODE_OPTIONS.
// Unit tests bring their own stand-ins, so a connection that would leave this
// computer is refused and noted. The shard runner turns red on any note, as
// many callers swallow a failed request and their tests would stay green.
// Not covered: Bun's own test runner, programs other than Node, and children
// started with an environment of their own. Turbo stores a task that passed
// despite a note, so where its cache is kept, a second run can be green.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { setImmediate } = require('node:timers');
const { threadId } = require('node:worker_threads');

const folder = path.resolve(__dirname, '../../.turbo/outside-connections');
const local =
  /^(?:(?:.+\.)?localhost|(?:::ffff:)?127(?:\.\d{1,3}){3}|::1|0\.0\.0\.0|::)$/iu;
const { connect } = net.Socket.prototype;

// Cloudflare's tools report usage, and Miniflare fetches the request metadata
// it imitates. Neither belongs in a test; child processes inherit both values.
process.env.DO_NOT_TRACK ??= '1';
process.env.CLOUDFLARE_CF_FETCH_ENABLED ??= 'false';

// The forms of net.connect: an options object, a port with an optional host,
// or the path of a local socket. Node wraps them in an array for its own calls.
function outside(args) {
  const [target, host] = args;
  const options =
    typeof target === 'object' && target !== null
      ? target
      : { port: target, host };
  return !options.path &&
    typeof options.host === 'string' &&
    options.host &&
    !local.test(options.host)
    ? options
    : null;
}

net.Socket.prototype.connect = function (...args) {
  const list = Array.isArray(args[0]) ? args[0] : args;
  const options = outside(list);
  if (!options) return Reflect.apply(connect, this, args);
  const { host } = options;
  const test = globalThis.__vitest_worker__?.filepath ?? process.argv[1];
  fs.mkdirSync(folder, { recursive: true });
  fs.appendFileSync(
    path.join(folder, `${process.pid}-${threadId}.jsonl`),
    `${JSON.stringify({ host, test })}\n`
  );
  const error = Object.assign(
    new Error(`Unit tests may not connect to ${host}`),
    { code: 'ERR_OUTSIDE_CONNECTION' }
  );
  // Fails like a name that cannot be found. TLS still uses the socket after
  // this call returns, so it must not be destroyed here. An address would skip
  // the lookup, so the host is always replaced by a name.
  const refused = {
    ...options,
    host: 'refused.invalid',
    lookup: (_host, _options, callback) => setImmediate(callback, error),
  };
  const callback = list.findLast((value) => typeof value === 'function');
  return Reflect.apply(connect, this, [refused, callback]);
};
