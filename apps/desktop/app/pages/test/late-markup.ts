import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * The markup of a page with the parts that come late, such as Markdown. The
 * first drawing asks for them and the second shows them.
 *
 * Draw only with `renderToStaticMarkup`: a streaming renderer leaves its mark
 * on the React contexts, which the mounted pages of other tests share.
 */
export async function lateMarkup(page: ReactNode): Promise<string> {
  renderToStaticMarkup(page);
  await new Promise((done) => setTimeout(done));
  return renderToStaticMarkup(page);
}
