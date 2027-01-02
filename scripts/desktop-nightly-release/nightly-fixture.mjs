import { IDENTIFIER, WORKFLOW, sha256, titleOf } from './contract.mjs';

export const source = 'a'.repeat(40);
export const tree = 'b'.repeat(40);
export const build = '27010701';
export const env = {
  NIGHTLY_BUILD: build,
  NIGHTLY_SOURCE_SHA: source,
  GITHUB_RUN_ID: '15',
  GITHUB_SHA: 'c'.repeat(40),
};
export const request = { source, build };
export const at = '2027-01-07T01:00:00Z';
/** What people were told with a build, and what its approval says about it. */
export const told = (number, day) => ({
  version: '1.1.' + number,
  number: Number(number),
  at: day + 'T01:00:00Z',
  changes: [
    {
      id: 'search-' + number,
      about: 'tuturuuu',
      kind: 'better',
      text: { en: 'Search ' + number, vi: 'Tìm kiếm ' + number },
    },
  ],
});
export const newsOf = (record) => ({
  version: record.version,
  at: record.at,
  ids: record.changes.map(({ id }) => id),
  sha256: sha256(JSON.stringify(record)),
});
export const news = newsOf(told(build, '2027-01-07'));
export const approval = {
  schema: 1,
  kind: 'nightly-sign',
  app: IDENTIFIER,
  architecture: 'arm64',
  source_sha: source,
  source_tree: tree,
  build,
  sign: true,
  publish: false,
  news,
  valid_from: at,
  until: '2027-01-08T01:00:00Z',
  reviews: [{ reviewer: 'reader', result: 'yes', source_sha: source }],
};
export const own = {
  id: 15,
  run_number: 5,
  run_attempt: 1,
  head_sha: env.GITHUB_SHA,
  head_branch: 'main',
  path: '.github/workflows/' + WORKFLOW,
  event: 'workflow_dispatch',
  repository: { full_name: 'tutur3u/platform' },
  actor: { login: 'vhpx' },
  triggering_actor: { login: 'vhpx' },
  created_at: '2027-01-07T01:30:00Z',
  display_title: titleOf(request),
};
