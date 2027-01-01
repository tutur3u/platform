// Reads GitHub for the timer. An answer that is missing, cut off or oddly
// shaped stops; it never counts as "nothing there".
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPOSITORY, Stop, stopUnless } from './facts.mjs';

const TIMEOUT_MS = 20_000;
const PAGE = 100;
/** GitHub returns no more than this many results of a filtered list. */
const LIST_LIMIT = 1000;

export function githubClient({ token, fetch = globalThis.fetch }) {
  const send = async (method, path, body) => {
    let response;
    try {
      response = await fetch(
        `https://api.github.com/repos/${REPOSITORY}/${path}`,
        {
          method,
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'User-Agent': 'rn-internal-timer',
            'X-GitHub-Api-Version': '2022-11-28',
          },
          redirect: 'error',
          signal: AbortSignal.timeout(TIMEOUT_MS),
          ...(body && { body: JSON.stringify(body) }),
        }
      );
      return {
        status: response.status,
        body: response.status === 200 ? await response.json() : null,
      };
    } catch {
      throw new Stop(`GitHub gave no readable answer for ${path}.`);
    }
  };

  const get = async (path) => {
    const { status, body } = await send('GET', path);
    stopUnless(status === 200, `GitHub answered ${status} for ${path}.`);
    return body;
  };

  /** One page after the other, so a reader can end early. */
  async function* each(path, key) {
    const join = path.includes('?') ? '&' : '?';
    let seen = 0;
    for (let page = 1; ; page++) {
      const body = await get(`${path}${join}per_page=${PAGE}&page=${page}`);
      const items = body?.[key];
      stopUnless(
        Array.isArray(items) && Number.isSafeInteger(body.total_count),
        `GitHub sent an unreadable list for ${path}.`
      );
      yield* items;
      seen += items.length;
      if (seen >= body.total_count) return;
      stopUnless(
        items.length === PAGE && seen < LIST_LIMIT,
        `GitHub sent an incomplete list for ${path}.`
      );
    }
  }

  return {
    get,
    each,
    async all(path, key) {
      const items = [];
      for await (const item of each(path, key)) items.push(item);
      return items;
    },
    /** Asks once. True when GitHub accepted the start. */
    async dispatch(file, inputs) {
      const { status } = await send(
        'POST',
        `actions/workflows/${fileName(file)}/dispatches`,
        { ref: 'main', inputs }
      );
      return status === 200 || status === 204;
    },
    /** The only file of an artifact, as JSON. */
    readArtifact(runId, name) {
      const folder = mkdtempSync(join(tmpdir(), 'rn-timer-'));
      try {
        execFileSync(
          'gh',
          [
            'run',
            'download',
            String(runId),
            '-R',
            REPOSITORY,
            '-n',
            name,
            '-D',
            folder,
          ],
          {
            env: { PATH: process.env.PATH, HOME: folder, GH_TOKEN: token },
            stdio: 'ignore',
            timeout: 60_000,
          }
        );
        const files = readdirSync(folder).filter((file) =>
          file.endsWith('.json')
        );
        if (files.length !== 1) throw new Error('Unexpected files');
        return JSON.parse(readFileSync(join(folder, files[0]), 'utf8'));
      } catch {
        throw new Stop(`The record ${name} of run ${runId} cannot be read.`);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
  };
}

export const fileName = (path) => path.slice(path.lastIndexOf('/') + 1);
