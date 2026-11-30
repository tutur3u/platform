/// <reference types="vite/client" />

import type {} from '@vitejs/plugin-rsc/types';
import type { renderPostEmailHtml } from './render-post-email-html';

export async function renderPostEmail(
  props: Parameters<typeof renderPostEmailHtml>[0]
): Promise<string> {
  // Vinext route handlers run in RSC, where React DOM's HTML renderer throws.
  // The RSC plugin defines this flag in both development and production.
  const renderer =
    import.meta.env?.__vite_rsc_build__ !== undefined
      ? await import.meta.viteRsc.import<
          typeof import('./render-post-email-html')
        >('./render-post-email-html', { environment: 'ssr' })
      : await import('./render-post-email-html');

  return renderer.renderPostEmailHtml(props);
}
