import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const limit = 1024 * 1024;

export async function publicationReceipt({
  url,
  env,
  fetcher,
  runRead = (operation) => operation(fetcher),
  app,
  deadline,
  observeRead = (_url, operation) => operation(),
}) {
  const timeout = AbortSignal.timeout(15_000);
  const signal = deadline ? AbortSignal.any([deadline, timeout]) : timeout;
  const location = await observeRead(
    url,
    () =>
      runRead(async (request) => {
        const first = await request(url, {
          method: 'GET',
          headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}` },
          redirect: 'manual',
          signal,
        });
        assert.equal(first.status, 302, 'Receipt download did not redirect');
        return new URL(first.headers.get('location'));
      }),
    'HTTP 302 redirect to receipt storage'
  );
  assert.ok(
    location.protocol === 'https:' &&
      !location.username &&
      !location.password &&
      /\.(?:blob\.core\.windows\.net|githubusercontent\.com)$/.test(
        location.hostname
      ),
    'Unexpected receipt storage host'
  );
  const chunks = await observeRead(
    location.href,
    () =>
      runRead(async (request) => {
        const response = await request(location.href, {
          method: 'GET',
          headers: {},
          redirect: 'error',
          signal,
        });
        assert.equal(response.status, 200, 'Receipt download failed');
        const chunks = [];
        let size = 0;
        for await (const chunk of response.body) {
          size += chunk.length;
          assert.ok(size <= limit, 'Receipt archive exceeds limit');
          chunks.push(chunk);
        }
        return chunks;
      }),
    'HTTP 200 with a receipt archive within the byte limit'
  );
  return observeRead(
    location.href,
    () => {
      try {
        const decoded = execFileSync(
          'python3',
          [
            '-I',
            '-c',
            `
import io,json,sys,zipfile
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
 names=z.namelist()
 assert names == [${JSON.stringify(`${app}-production-publication.json`)}]
 info=z.getinfo(names[0])
 assert info.file_size <= ${limit}
 print(z.read(names[0]).decode('utf-8'))
`,
          ],
          {
            input: Buffer.concat(chunks),
            stdio: ['pipe', 'pipe', 'pipe'],
            timeout: 5000,
            maxBuffer: limit,
            env: { PATH: env.PATH ?? process.env.PATH },
          }
        );
        return JSON.parse(decoded);
      } catch {
        // Archive metadata and subprocess tracebacks are untrusted.
        const error = new Error('Publication receipt archive decode failed');
        error.code = 'ERR_WAVE1_RECEIPT_DECODE';
        throw error;
      }
    },
    'valid publication receipt archive'
  );
}
