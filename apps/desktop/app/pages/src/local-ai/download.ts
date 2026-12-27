import { createHash, randomUUID } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';
import { LumenError } from '../errors';
import type { JobContext } from './jobs';

export interface Artifact {
  url: string;
  bytes: number;
  digest: string;
  algorithm?: 'sha256' | 'sha512';
}

/** Bun ends a silent connection by itself after a few minutes. The job counts that time and says why it ended. */
export const PATIENT = { timeout: false } as const;

async function fetchArtifact(url: URL, hosts: ReadonlySet<string>, signal: AbortSignal) {
  for (let hop = 0; hop <= 5; hop += 1) {
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !hosts.has(url.hostname)) {
      throw new LumenError('download_source', 502);
    }
    const response = await fetch(url, { redirect: 'manual', signal, ...PATIENT });
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) break;
    url = new URL(location, url);
  }
  throw new LumenError('download_source', 502);
}

export async function downloadVerified(artifact: Artifact, target: string, hosts: ReadonlySet<string>, job: JobContext) {
  const scratch = `${target}.${randomUUID()}.part`;
  const signal = job.signal;
  let file: Awaited<ReturnType<typeof open>> | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  // Told before the first byte, so a source that never answers is noticed as soon as one that stops.
  job.report({ completed: 0, total: artifact.bytes });
  try {
    const response = await fetchArtifact(new URL(artifact.url), hosts, signal);
    const length = response.headers.get('content-length');
    if (!response.ok || !response.body) throw new LumenError('download_failed', 502);
    reader = response.body.getReader();
    if (length !== null && Number(length) !== artifact.bytes) throw new LumenError('download_integrity', 502);
    file = await open(scratch, 'wx', 0o600);
    const hash = createHash(artifact.algorithm ?? 'sha256');
    let completed = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      signal.throwIfAborted();
      if (completed + value.length > artifact.bytes) throw new LumenError('download_integrity', 502);
      hash.update(value);
      let written = 0;
      while (written < value.length) {
        const result = await file.write(value, written, value.length - written);
        if (!result.bytesWritten) throw new LumenError('download_failed', 502);
        written += result.bytesWritten;
      }
      completed += value.length;
      job.report({ completed, total: artifact.bytes });
    }
    if (completed !== artifact.bytes || hash.digest('hex') !== artifact.digest) {
      throw new LumenError('download_integrity', 502);
    }
    await file.sync();
    await file.close();
    file = undefined;
    signal.throwIfAborted();
    await rename(scratch, target);
  } finally {
    await reader?.cancel().catch(() => {});
    await file?.close().catch(() => {});
    await rm(scratch, { force: true }).catch(() => {});
  }
}

export async function verifyArtifact(path: string, { bytes, digest, algorithm = 'sha256' }: Pick<Artifact, 'bytes' | 'digest' | 'algorithm'>) {
  const file = Bun.file(path);
  if (!(await file.exists()) || file.size !== bytes) return false;
  const hash = createHash(algorithm);
  for await (const chunk of file.stream()) hash.update(chunk);
  return hash.digest('hex') === digest;
}
