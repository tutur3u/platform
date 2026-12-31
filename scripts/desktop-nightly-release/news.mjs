import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { approvalPath, assertNews } from './contract.mjs';

export function approvedBuilds(request) {
  const path = join(import.meta.dirname, '../..', approvalPath(request));
  const { news, source_sha: source } = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(source, request.source);
  const directory = join(import.meta.dirname, 'history');
  const earlier = readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .reverse()
    .map((name) => {
      const record = JSON.parse(readFileSync(join(directory, name), 'utf8'));
      assert.equal(name, record.number + '.json');
      assert.ok(record.number < news.number && record.at < news.at);
      return record;
    });
  assertNews(news, request.build, earlier);
  return [news, ...earlier];
}

export const newsLiteral = (builds) =>
  'JSON.parse(' + JSON.stringify(JSON.stringify(builds)) + ')';
