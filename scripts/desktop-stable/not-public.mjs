// Shared by signing and the read-only repeat. These requests use no token.
import assert from 'node:assert/strict';
import { LISTS, PUBLIC, SUCCESSOR } from './contract.mjs';

const FILES = ['Tuturuuu-macos-arm64.zip', 'Tuturuuu-macos-arm64.dmg'];

/** Nobody can load the private version from the website or hear of it there. */
export async function assertNotPublic(ask) {
  for (const file of FILES) {
    const { status } = await ask(
      `${PUBLIC.releases}${SUCCESSOR.version}/${file}`
    );
    assert.equal(status, 404, 'The website has the private version');
  }
  for (const list of Object.values(LISTS)) {
    const { status, text } = await ask(`${PUBLIC.releases}${list}`);
    assert.ok([200, 404].includes(status), 'The website gave no answer');
    assert.ok(
      status === 404 || !text.includes(SUCCESSOR.version),
      'The website names the private version'
    );
  }
}

export async function ask(url) {
  const response = await fetch(url, {
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
  const isList = url.endsWith('.json');
  if (!isList) await response.body?.cancel();
  return { status: response.status, text: isList ? await response.text() : '' };
}
