import 'server-only';

import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import {
  isManagedPublicWikiSlug,
  normalizePublicWikiImportPage,
  publicWikiImportManifestDigest,
  publicWikiImportPageDigest,
  ROOT_LUMEN_SPACE_ID,
  type WikiImport,
} from '@tuturuuu/wiki-core/source';
import type { WikiSpaceRow } from './db';
import { WikiHttpError } from './http';
import approvals from './public-import-approvals.json';

type ImportTarget = Pick<WikiSpaceRow, 'id' | 'slug' | 'ws_id'>;
type Approvals = Readonly<Record<string, string>>;

function refused(): never {
  throw new WikiHttpError(409, 'Public Wiki import approval is required');
}

/** Apply an approved revision only against the resolved space. */
export async function authorizePublicWikiImport(
  space: ImportTarget,
  input: WikiImport,
  committed: Approvals = approvals
): Promise<WikiImport> {
  if (
    input.dry_run !== false ||
    space.ws_id !== ROOT_WORKSPACE_ID ||
    !isManagedPublicWikiSlug(space.slug)
  )
    return input;

  const proof = input.public_manifest;
  const approved = Object.hasOwn(committed, space.slug)
    ? committed[space.slug]
    : undefined;
  if (
    !proof ||
    !approved ||
    !/^[a-f0-9]{64}$/u.test(approved) ||
    proof.workspace_id !== space.ws_id ||
    proof.space_id !== space.id ||
    (space.slug === 'lumen' && space.id !== ROOT_LUMEN_SPACE_ID) ||
    input.protection?.overwrite ||
    input.protection?.unarchive ||
    (await publicWikiImportManifestDigest(proof)) !== approved
  )
    refused();

  const digests = new Map(
    proof.pages.map(({ path, sha256 }) => [path, sha256])
  );
  const paths = new Set<string>();
  const pages = [];
  for (const page of input.pages) {
    if (
      page.create_parents ||
      paths.has(page.path) ||
      digests.get(page.path) !== (await publicWikiImportPageDigest(page))
    )
      refused();
    paths.add(page.path);
    pages.push(normalizePublicWikiImportPage(page));
  }

  return {
    ...input,
    pages,
    protection: { overwrite: false, unarchive: false },
  };
}
