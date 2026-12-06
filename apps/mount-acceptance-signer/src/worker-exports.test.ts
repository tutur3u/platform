import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Every named export of the Worker module is a runtime class: the entry
// point or the ledger object. A new export is a new callable surface.
const source = readFileSync(new URL('./worker.ts', import.meta.url), 'utf8');

describe('signer Worker exports', () => {
  it('exports only the entry and the ledger', () => {
    const named = [
      ...source.matchAll(/^export (?:class|const|function|let) (\w+)/gmu),
    ].map((match) => match[1]);
    const reexports = [
      ...source.matchAll(/^export \{([^}]+)\} from/gmu),
    ].flatMap((match) =>
      (match[1] ?? '').split(',').map((name) => name.trim())
    );
    expect([...named, ...reexports].sort()).toEqual([
      'SignerEntry',
      'SignerLedger',
    ]);
  });

  it('gives the entry only the designed method', () => {
    const start = source.indexOf('export class SignerEntry');
    const body = source.slice(start, source.indexOf('\n}\n', start));
    expect(
      [...body.matchAll(/^ {2}(?:async )?(\w+)\(/gmu)].map((m) => m[1])
    ).toEqual(['fetch']);
  });

  it('answers 404 on the default handler', () => {
    expect(source).toMatch(
      /export default \{\s*async fetch\(\): Promise<Response> \{\s*return new Response\(null, \{ status: 404 \}\);/u
    );
  });
});
