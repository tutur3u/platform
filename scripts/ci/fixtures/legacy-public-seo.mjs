import assert from 'node:assert/strict';

export function assertLegacyPublicDocument(response, canonical) {
  const { status, headers, body } = response;
  assert.equal(status, 200);
  assert.match(headers['content-type'] ?? '', /\btext\/html\b/iu);
  assert.doesNotMatch(headers['x-robots-tag'] ?? '', /\bnoindex\b/iu);
  const html = body.toString();
  const canonicalLinks =
    html.match(/<link\b[^>]*\brel="canonical"[^>]*>/giu) ?? [];
  assert.deepEqual(
    canonicalLinks.map((link) => link.match(/\bhref="([^"]+)"/iu)?.[1]),
    [canonical]
  );
  for (const meta of html.match(/<meta\b[^>]*\bname="robots"[^>]*>/giu) ?? []) {
    assert.doesNotMatch(meta, /\bnoindex\b/iu);
  }
}
