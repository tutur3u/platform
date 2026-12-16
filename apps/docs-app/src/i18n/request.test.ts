import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', () => ({
  getRequestConfig: (load: unknown) => load,
}));

const {
  COMMON_SHARDS,
  SHELL_NAMESPACES,
  default: requestConfig,
} = await import('./request');

const fragments = join(__dirname, 'shell-messages');
const load = requestConfig as unknown as (params: {
  locale?: string;
  requestLocale: Promise<string | undefined>;
}) => Promise<{ locale: string; messages: Record<string, unknown> }>;

function flatKeys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) =>
    flatKeys(child, prefix ? `${prefix}.${key}` : key)
  );
}

describe('docs-app request messages', () => {
  it('loads exactly the shell fragments on disk', () => {
    for (const locale of ['en', 'vi']) {
      const onDisk = readdirSync(fragments)
        .filter((file) => file.startsWith(`${locale}.`))
        .sort();
      const loaded = [
        ...SHELL_NAMESPACES.map((namespace) => `${locale}.${namespace}.json`),
        ...COMMON_SHARDS.map((shard) => `${locale}.common-${shard}.json`),
      ].sort();
      expect(loaded).toEqual(onDisk);
    }
  });

  it('keeps English and Vietnamese fragments key-for-key', () => {
    for (const file of readdirSync(fragments).filter((name) =>
      name.startsWith('en.')
    )) {
      const read = (name: string) =>
        flatKeys(JSON.parse(readFileSync(join(fragments, name), 'utf8')))
          .sort()
          .join('\n');
      expect(read(`vi.${file.slice(3)}`), file).toBe(read(file));
    }
  });

  it('merges every shell namespace into the request messages', async () => {
    for (const locale of ['en', 'vi']) {
      const { messages } = await load({
        locale,
        requestLocale: Promise.resolve(locale),
      });
      expect(messages['docs-app']).toBeDefined();
      for (const namespace of SHELL_NAMESPACES)
        expect(messages[namespace], namespace).toEqual(
          JSON.parse(
            readFileSync(join(fragments, `${locale}.${namespace}.json`), 'utf8')
          )
        );
      const common = COMMON_SHARDS.map((shard) =>
        JSON.parse(
          readFileSync(
            join(fragments, `${locale}.common-${shard}.json`),
            'utf8'
          )
        )
      );
      expect(messages.common).toEqual(Object.assign({}, ...common));
    }
  });
});
