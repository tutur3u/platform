const APPLE_ORIGIN = 'https://api.appstoreconnect.apple.com';

/** Reads every page of an App Store Connect collection. */
export async function readAll(apple, path) {
  const data = [];
  const included = [];
  while (path) {
    const page = await apple(path);
    data.push(...(page.data ?? []));
    included.push(...(page.included ?? []));
    if (!page.links?.next) break;
    const next = new URL(page.links.next);
    if (next.origin !== APPLE_ORIGIN)
      throw new Error('Unexpected App Store Connect pagination origin');
    path = next.pathname + next.search;
  }
  return { data, included };
}
