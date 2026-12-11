import { stringifyWikiMarkdownFile } from '@tuturuuu/wiki-core/source';
import { wikiPageDetail } from '@/lib/wiki/activity';
import { wikiJson } from '@/lib/wiki/http';
import { wikiPageRoute } from '@/lib/wiki/page-http';

export const GET = wikiPageRoute('canRead', async (context) => {
  const { page, space, redirectedFrom, query } = context;
  if (query.get('format') === 'md') {
    return new Response(
      stringifyWikiMarkdownFile({
        path: page.path,
        title: page.title,
        body: page.body_md,
        position: page.position,
        icon: page.icon,
      }),
      {
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      }
    );
  }
  return wikiJson(await wikiPageDetail(context, space, page, redirectedFrom));
});
