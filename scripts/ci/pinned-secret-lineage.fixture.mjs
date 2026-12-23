// Made-up version histories for the tests of pinned-secret-lineage.mjs.
export const id = (n) =>
  `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
export const secretText = (name) => ({ name, type: 'secret_text' });
export const SECRET = { 'workers/triggered_by': 'secret' };
export const UPLOAD = {
  'workers/triggered_by': 'version_upload',
  'workers/message': 'app build',
};
const COPIED = { ...UPLOAD, 'workers/triggered_by': 'create_version_api' };

export function version(number, versionId, annotations, bindings, extra = {}) {
  const { etag = 'e1', assets = { not_found_handling: 'none' } } = extra;
  return {
    id: versionId,
    number,
    metadata: {},
    annotations,
    resources: {
      bindings: structuredClone(bindings),
      script: { etag, handlers: ['fetch'], last_deployed_from: `m${number}` },
      script_runtime: { compatibility_date: '2026-01-01', assets },
    },
  };
}

/**
 * The history a record describes, newest first: two secret writes on the copy,
 * two versions that never led to the serving one, then the original. Where the
 * original is no upload itself, it is a secret write on the known one. Copy and
 * original carry the code marks the record names, or the same one.
 */
export function history(lineage) {
  const { versionId, copyId, originalId, uploadId, codeMarks } = lineage;
  const made = { etag: codeMarks?.copy };
  const source = { etag: codeMarks?.original };
  const site = { name: 'SITE', type: 'plain_text', text: 'x' };
  const first = [{ name: 'ASSETS', type: 'assets' }, site];
  const next = secretText('APP_COORDINATION_TOKEN_NEXT_SECRET');
  const carried = originalId === uploadId ? first : [...first, next];
  const signer = secretText('APP_COORDINATION_TOKEN_SIGNER');
  const browser = secretText('TURNSTILE_SECRET_KEY');
  // The versions API lists bindings in its own order and states the default.
  const assets = {
    not_found_handling: 'none',
    html_handling: 'auto-trailing-slash',
  };
  return [
    version(16, versionId, SECRET, [...carried, signer, browser], {
      ...made,
      assets,
    }),
    version(15, id(15), SECRET, [...carried, signer], { ...made, assets }),
    version(14, copyId, COPIED, [...carried].reverse(), { ...made, assets }),
    version(13, id(13), COPIED, [], { etag: 'e9' }),
    version(12, id(12), SECRET, [secretText('OTHER_SECRET')], { etag: 'e9' }),
    ...(originalId === uploadId
      ? []
      : [version(11, originalId, SECRET, carried, source)]),
    version(10, uploadId, UPLOAD, first, source),
  ];
}

/** The version with that id, to edit in place. */
export const find = (versions, versionId) =>
  versions.find((entry) => entry.id === versionId);
