import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import {
  buildPublicWikiImportManifest,
  publicWikiImportManifestDigest,
  ROOT_LUMEN_SPACE_ID,
  type WikiImport,
} from '@tuturuuu/wiki-core/source';
import { describe, expect, it } from 'vitest';
import { authorizePublicWikiImport } from './public-import';

const target = {
  id: '36adbbd0-0000-4000-8000-000000000000',
  slug: 'public-docs',
  ws_id: ROOT_WORKSPACE_ID,
};
const guide = {
  path: 'guide',
  title: 'Guide',
  body: 'Cafe\u0301\r\n',
  create_parents: false,
};

async function fixture(space = target) {
  const manifest = await buildPublicWikiImportManifest(
    {
      approval_sha256: 'a'.repeat(64),
      source_commit: 'b'.repeat(40),
      space_id: space.id,
      workspace_id: space.ws_id,
    },
    [guide]
  );
  return {
    input: {
      dry_run: false,
      pages: [guide],
      public_manifest: manifest,
    } satisfies WikiImport,
    approvals: { [space.slug]: await publicWikiImportManifestDigest(manifest) },
  };
}

const refused = {
  status: 409,
  message: 'Public Wiki import approval is required',
};

describe('server-resolved public Wiki applies', () => {
  it('accepts the sealed page with LF/NFC storage and preserves replay safety', async () => {
    const { approvals, input } = await fixture();
    const first = await authorizePublicWikiImport(target, input, approvals);
    expect(first.pages).toEqual([{ ...guide, body: 'Café\n' }]);
    expect(first.protection).toEqual({ overwrite: false, unarchive: false });
    await expect(
      authorizePublicWikiImport(target, input, approvals)
    ).resolves.toEqual(first);
  });

  it('refuses a tampered page, extra page, implicit parent, override or missing proof', async () => {
    const { approvals, input } = await fixture();
    for (const payload of [
      { ...input, pages: [{ ...guide, body: 'different' }] },
      { ...input, pages: [guide, { ...guide, path: 'extra' }] },
      { ...input, pages: [{ ...guide, create_parents: true }] },
      { ...input, pages: [guide, guide] },
      { ...input, public_manifest: undefined },
      { ...input, protection: { overwrite: true, unarchive: false } },
    ])
      await expect(
        authorizePublicWikiImport(target, payload, approvals)
      ).rejects.toMatchObject(refused);
  });

  it('uses a single committed digest and refuses a stale or unconfigured manifest', async () => {
    const { approvals, input } = await fixture();
    await expect(
      authorizePublicWikiImport(target, input)
    ).rejects.toMatchObject(refused);
    await expect(
      authorizePublicWikiImport(target, input, {})
    ).rejects.toMatchObject(refused);
    await expect(
      authorizePublicWikiImport(target, input, {
        ...approvals,
        'public-docs': 'c'.repeat(64),
      })
    ).rejects.toMatchObject(refused);
  });

  it('pins Lumen and refuses the same slug recreated under another UUID', async () => {
    const lumen = { ...target, id: ROOT_LUMEN_SPACE_ID, slug: 'lumen' };
    const { approvals, input } = await fixture(lumen);
    await expect(
      authorizePublicWikiImport(lumen, input, approvals)
    ).resolves.toBeDefined();

    const recreated = { ...lumen, id: target.id };
    const recreatedFixture = await fixture(recreated);
    await expect(
      authorizePublicWikiImport(
        recreated,
        recreatedFixture.input,
        recreatedFixture.approvals
      )
    ).rejects.toMatchObject(refused);
  });

  it('retains dry run and leaves other workspace or slug applies outside this policy', async () => {
    const { input } = await fixture();
    const draft = { ...input, dry_run: true, public_manifest: undefined };
    await expect(authorizePublicWikiImport(target, draft, {})).resolves.toBe(
      draft
    );
    for (const other of [
      { ...target, ws_id: '10000000-0000-4000-8000-000000000000' },
      { ...target, slug: 'other-docs' },
    ])
      await expect(authorizePublicWikiImport(other, input, {})).resolves.toBe(
        input
      );
  });
});
