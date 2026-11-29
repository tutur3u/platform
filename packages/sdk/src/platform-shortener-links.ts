import {
  createInternalApiClient,
  encodePathSegment,
  type InternalApiClientOptions,
} from '@tuturuuu/internal-api/client';
import {
  SHORTENER_LINKS_PATH,
  shortLinkPage,
  shortLinkPlan,
  shortLinkRecord,
  shortLinkStats,
} from '@tuturuuu/internal-api/shortener-links';
import { z } from 'zod';

function linkPath(slug: string) {
  return `${SHORTENER_LINKS_PATH}/${encodePathSegment(slug)}`;
}

const created = z.object({ created: z.boolean(), link: shortLinkRecord });
const deleted = z.object({ deleted: z.literal(true), slug: z.string() });

export class ShortenerLinksClient {
  private readonly api;

  constructor(options: InternalApiClientOptions) {
    this.api = createInternalApiClient(options);
  }

  async list(search?: string) {
    const links: z.infer<typeof shortLinkRecord>[] = [];
    let cursor: string | null = null;
    do {
      const page = shortLinkPage.parse(
        await this.api.json<unknown>(SHORTENER_LINKS_PATH, {
          query: { search, after: cursor ?? undefined },
          redirect: 'error',
        })
      );
      links.push(...page.links);
      if (cursor !== null && page.nextCursor && page.nextCursor <= cursor)
        throw new Error('Invalid Shortener list pagination.');
      cursor = page.nextCursor;
    } while (cursor);
    return links;
  }

  async get(slug: string) {
    return shortLinkRecord.parse(
      await this.api.json<unknown>(linkPath(slug), {
        redirect: 'error',
      })
    );
  }

  async stats(slug: string) {
    return shortLinkStats.parse(
      await this.api.json<unknown>(linkPath(slug), {
        query: { view: 'stats' },
        redirect: 'error',
      })
    );
  }

  async write(
    action: 'create' | 'update' | 'delete',
    slug: string,
    payload: Record<string, unknown> & { dryRun?: boolean }
  ) {
    const method = {
      create: 'POST',
      update: 'PATCH',
      delete: 'DELETE',
    } as const;
    const result = await this.api.json<unknown>(
      action === 'create' ? SHORTENER_LINKS_PATH : linkPath(slug),
      {
        method: method[action],
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          action === 'create' ? { ...payload, slug } : payload
        ),
        redirect: 'error',
      }
    );
    return (
      payload.dryRun
        ? shortLinkPlan
        : {
            create: created,
            update: shortLinkRecord,
            delete: deleted,
          }[action]
    ).parse(result);
  }
}
