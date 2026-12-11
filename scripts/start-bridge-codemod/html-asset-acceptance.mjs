import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { METADATA_RESOURCE_SELECTOR } from '../../packages/start-bridge/src/core/metadata-assets.ts';
import { apexMetadataAssetTypes } from '../../packages/utils/src/common/apex-metadata-assets.ts';

// Parse with the same HTML standard implementation as workerd, and also inspect
// inline hydration/RSC <script> payloads (cssHrefs, jsPreloads, Flight :HL
// preload hints, and data-rsc-css-href) that React/Start feed to preinit and
// preloadModule on the client.
const parserWorker = `
export default {
  async fetch(request) {
    const resources = [];
    const add = (element, attribute) => {
      const value = element.getAttribute(attribute);
      if (value) resources.push(value);
    };
    const extractScriptAssets = (text) => {
      // Start can assign reused hydration arrays to its serialization table.
      for (const match of text.matchAll(/(?:cssHrefs|jsPreloads)\\s*:\\s*(?:\\$R\\[\\d+\\]\\s*=\\s*)?\\[([^\\]]*)\\]/gu)) {
        for (const item of match[1].matchAll(/["']([^"'\\\\]+)["']/gu)) {
          if (item[1]) resources.push(item[1]);
        }
      }
      for (const match of text.matchAll(/:HL\\[\\\\?"([^"\\\\]+)\\\\?"/gu)) {
        if (match[1]) resources.push(match[1]);
      }
      for (const match of text.matchAll(/data-rsc-css-href\\\\?"\\s*:\\s*\\\\?"([^"\\\\]+)\\\\?"/gu)) {
        if (match[1]) resources.push(match[1]);
      }
    };
    let scriptText = '';
    await new HTMLRewriter()
      .on('link[href]', {
        element(element) {
          const rel = element.getAttribute('rel')?.toLowerCase() ?? '';
          if (/(?:^|\\s)(?:stylesheet|modulepreload|preload|prefetch|manifest|icon|mask-icon|apple-touch-icon(?:-precomposed)?)(?:\\s|$)/u.test(rel))
            add(element, 'href');
        },
      })
      .on('script:not([src])', {
        element() {
          scriptText = '';
        },
        text(chunk) {
          scriptText += chunk.text;
          if (chunk.lastInTextNode) {
            extractScriptAssets(scriptText);
            scriptText = '';
          }
        },
      })
      .on('[src]', { element: (element) => add(element, 'src') })
      .on('image[href], use[href]', { element: (element) => add(element, 'href') })
      .on(${JSON.stringify(METADATA_RESOURCE_SELECTOR)}, { element: (element) => add(element, 'content') })
      .on('video[poster]', { element: (element) => add(element, 'poster') })
      .on('object[data]', { element: (element) => add(element, 'data') })
      .transform(new Response(request.body))
      .text();
    return Response.json(resources);
  },
};
`;

export async function assertRenderedAssets(
  t,
  require,
  call,
  pages,
  fetchSharedAsset = fetch
) {
  const wranglerRequire = createRequire(require.resolve('wrangler'));
  const { Miniflare, convertV4MiniflareOptions } = wranglerRequire('miniflare');
  const parser = new Miniflare(
    convertV4MiniflareOptions({
      name: 'html-asset-fixture',
      modules: [
        { type: 'ESModule', path: 'entry.mjs', contents: parserWorker },
      ],
    })
  );
  t.after(() => parser.dispose());
  const checkedSharedAssets = new Set();

  for (const { host, path, base = '', status = 200 } of pages) {
    const page = await call(path, host);
    const document = new URL(path, `https://${host}`);
    assert.equal(page.status, status, document.href);
    assert.match(
      page.headers['content-type'] ?? '',
      /^text\/html\b/u,
      document.href
    );
    const parsed = await parser.dispatchFetch('https://html-fixture.invalid/', {
      method: 'POST',
      body: page.body,
    });
    assert.equal(
      parsed.status,
      200,
      'workerd could not parse the HTML fixture'
    );
    const resources = new Set();
    const escaped = new Set();
    for (const reference of await parsed.json()) {
      if (reference.startsWith('#')) continue;
      const url = URL.parse(reference, document);
      assert.ok(url, `Invalid resource URL in ${document.href}`);
      url.hash = '';
      const sharedContentTypes = apexMetadataAssetTypes.get(url.href);
      if (sharedContentTypes) {
        if (!checkedSharedAssets.has(url.href)) {
          const result = await fetchSharedAsset(url, {
            redirect: 'error',
            signal: AbortSignal.timeout(15_000),
          });
          await result.body?.cancel();
          assert.equal(result.status, 200, url.href);
          const contentType = result.headers
            .get('content-type')
            ?.split(';', 1)[0];
          assert.ok(
            contentType && sharedContentTypes.includes(contentType),
            `${url.href} returned ${contentType ?? 'no content type'}, expected ${sharedContentTypes.join(' or ')}`
          );
          checkedSharedAssets.add(url.href);
        }
        continue;
      }
      if (url.origin !== document.origin) continue;
      if (base && !url.pathname.startsWith(`${base}/`)) {
        escaped.add(reference);
        continue;
      }
      resources.add(`${url.pathname}${url.search}`);
    }
    assert.equal(
      escaped.size,
      0,
      `${document.href} emitted ${[...escaped].join(', ')} outside ${base}`
    );
    assert.ok(
      resources.size > 0,
      `${document.href} emitted no same-origin assets`
    );

    for (const resource of resources) {
      const result = await call(resource, host);
      assert.equal(result.status, 200, `${document.href} emitted ${resource}`);
      assert.doesNotMatch(
        result.headers['content-type'] ?? '',
        /^text\/html\b/u,
        `${resource} must serve an asset`
      );
    }
  }
}
