// @vitest-environment node
import { readFileSync } from 'node:fs';
import { APP_SEO_POLICY } from '@tuturuuu/utils/seo';
import { format } from 'oxfmt';
import { describe, expect, it } from 'vitest';

describe('Rewise Worker indexing policy', () => {
  it('passes the complete registered policy to the robots response wrapper', async () => {
    const config = readFileSync(
      new URL('../start-bridge.config.ts', import.meta.url),
      'utf8'
    );
    expect(config).toMatch(/\bseo:\s*appRobots\b/u);
    const worker = readFileSync(
      new URL('../cloudflare/worker.ts', import.meta.url),
      'utf8'
    );
    expect(worker).toMatch(
      /appConfig\.wrapResponse\(response,\s*\{[^}]*\bseoPolicy,?\s*\}\)/u
    );
    // The generator emits JSON and the formatter can rewrite the literal.
    const declaration = worker.match(/const seoPolicy = [\s\S]*?;/u)?.[0];
    const normalize = async (source: string) => {
      const result = await format('policy.ts', source);
      expect(result.errors).toEqual([]);
      return result.code;
    };
    expect(await normalize(declaration ?? '')).toBe(
      await normalize(
        `const seoPolicy = ${JSON.stringify(APP_SEO_POLICY.rewise)};`
      )
    );
  });
});
