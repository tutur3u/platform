import assert from 'node:assert/strict';
import { read } from '../lumen-packs/upload.mjs';

// Keep ten minutes of the 60-minute job for recording and uploading receipts.
export function cutoff(until, started) {
  assert.match(started ?? '', /^[1-9]\d{9}$/u);
  return Math.min(Date.parse(until), Number(started) * 1000 + 50 * 60000);
}

// Reserve time for a readback after a lost PUT response. Never infer ownership
// from the readback. Only the ETag on a successful write establishes ownership.
export function deadline(end, now = Date.now, send = fetch) {
  const remaining = () => end - now();
  function active(reserve = 0) {
    assert.ok(remaining() > reserve, 'Publication window closed');
  }
  async function request(url, options = {}) {
    const put = options.method === 'PUT';
    const reserve = put ? 120000 : 0;
    active(reserve);
    const limit = /\.(zip|dmg|gz|part[0-9]+)$/u.test(url) ? 120000 : 15000;
    const timer = AbortSignal.timeout(Math.min(limit, remaining() - reserve));
    const signal = options.signal
      ? AbortSignal.any([timer, options.signal])
      : timer;
    const response = await send(url, { ...options, signal });
    // Deliver the PUT headers to the receipt writer even at the deadline.
    if (!put) active();
    return response;
  }
  function guard(call, mode) {
    return async (method, key, ...args) => {
      assert.ok(['GET', 'PUT'].includes(method));
      if (method === 'GET') {
        active();
        const result = await call(method, key, ...args);
        active();
        return result;
      }
      // Leave room for the remaining reads, conditional writes and public checks.
      active(
        mode === 'rollback'
          ? 300000
          : key.startsWith('fixed/')
            ? 1200000
            : key === 'native/releases.json'
              ? 900000
              : 420000
      );
      try {
        const result = await call(method, key, ...args);
        if (result.status === 200 && result.headers.get('etag')) return result;
      } catch {
        // A broken connection tells us nothing about whether storage committed.
      }
      const live = await read(call, key);
      active();
      const status = live
        ? live.bytes.equals(args[1])
          ? 'matching'
          : 'different'
        : 'absent';
      console.error('Unconfirmed PUT. Readback:', key, status);
      throw new Error('Write ownership unknown');
    };
  }
  return { active, request, guard };
}
