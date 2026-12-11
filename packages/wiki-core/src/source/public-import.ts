import type { WikiImport, WikiPublicImportManifest } from './schemas';

export const ROOT_LUMEN_SPACE_ID = 'ce9f2bcb-4be2-4624-b263-1f4c8c6ea8a1';

export function isManagedPublicWikiSlug(slug: string) {
  return slug === 'public-docs' || slug === 'lumen';
}

function publicWikiText(value: string) {
  return value.replace(/\r\n?/gu, '\n').normalize('NFC');
}

/** Normalize the fields that are written to Wiki storage, before hashing them. */
export function normalizePublicWikiImportPage(
  page: WikiImport['pages'][number]
) {
  return {
    ...page,
    body: publicWikiText(page.body),
    title: publicWikiText(page.title).trim(),
  };
}

async function sha256(value: unknown) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(value))
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

export function publicWikiImportPageDigest(page: WikiImport['pages'][number]) {
  const { body, icon, path, position, title } =
    normalizePublicWikiImportPage(page);
  return sha256({
    body,
    icon: icon ?? null,
    path,
    position: position ?? null,
    title,
  });
}

export function publicWikiImportManifestDigest(
  manifest: WikiPublicImportManifest
) {
  return sha256({
    approval_sha256: manifest.approval_sha256,
    mode: manifest.mode,
    pages: manifest.pages.map(({ path, sha256 }) => ({ path, sha256 })),
    publishable: manifest.publishable,
    source_commit: manifest.source_commit,
    space_id: manifest.space_id,
    workspace_id: manifest.workspace_id,
  });
}

export async function buildPublicWikiImportManifest(
  target: Omit<WikiPublicImportManifest, 'pages' | 'mode' | 'publishable'>,
  pages: readonly WikiImport['pages'][number][]
): Promise<WikiPublicImportManifest> {
  return {
    ...target,
    mode: 'public',
    publishable: true,
    pages: await Promise.all(
      [...pages]
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
        .map(async (page) => ({
          path: page.path,
          sha256: await publicWikiImportPageDigest(page),
        }))
    ),
  };
}
