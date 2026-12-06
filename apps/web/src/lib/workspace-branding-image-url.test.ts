import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  TUTURUUU_LOCAL_LOGO_URL,
  TUTURUUU_REMOTE_LOGO_URL,
} from '@tuturuuu/ui/custom/tuturuuu-logo-urls';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resolveWorkspaceBrandingUrlsForNext,
  resolveWorkspaceImageSrcForNext,
} from './workspace-branding-image-url';

const WS_A = '11111111-1111-4111-8111-111111111111';
const WS_B = '22222222-2222-4222-8222-222222222222';

function createSupabaseStorageMock() {
  const createSignedUrl = vi.fn();
  const from = vi.fn(() => ({ createSignedUrl }));

  return {
    client: {
      storage: { from },
    } as unknown as TypedSupabaseClient,
    createSignedUrl,
    from,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolveWorkspaceImageSrcForNext (apps/web)', () => {
  it('maps the canonical hosted Tuturuuu logo to the apps/web local asset', async () => {
    const storage = createSupabaseStorageMock();

    await expect(
      resolveWorkspaceImageSrcForNext(
        storage.client,
        ` ${TUTURUUU_REMOTE_LOGO_URL} `,
        WS_A
      )
    ).resolves.toBe(TUTURUUU_LOCAL_LOGO_URL);

    expect(storage.from).not.toHaveBeenCalled();
  });

  it('keeps other https image URLs usable by next/image unchanged', async () => {
    const storage = createSupabaseStorageMock();
    const imageUrl = 'https://assets.example.com/workspace/logo.png';

    await expect(
      resolveWorkspaceImageSrcForNext(storage.client, imageUrl, WS_A)
    ).resolves.toBe(imageUrl);

    expect(storage.from).not.toHaveBeenCalled();
  });

  it('signs own-workspace logos/ storage object paths', async () => {
    const storage = createSupabaseStorageMock();
    const ownPath = `${WS_A}/logos/logo-1700000000.png`;
    storage.createSignedUrl.mockResolvedValue({
      data: { signedUrl: 'https://storage.example.com/signed-logo.png' },
      error: null,
    });

    await expect(
      resolveWorkspaceImageSrcForNext(storage.client, ownPath, WS_A)
    ).resolves.toBe('https://storage.example.com/signed-logo.png');

    expect(storage.from).toHaveBeenCalledWith('workspaces');
    expect(storage.createSignedUrl).toHaveBeenCalledWith(ownPath, 60 * 15);
  });

  it('refuses cross-workspace, reserved, traversal, and protocol-relative paths', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = createSupabaseStorageMock();

    const result = await resolveWorkspaceBrandingUrlsForNext(storage.client, {
      id: WS_A,
      logo_url: `${WS_B}/logos/logo-1700000000.png`,
      avatar_url: `${WS_A}/.tuturuuu/mira-backups/snapshot.enc`,
    });
    expect(result).toEqual({ logo_url: null, avatar_url: null });

    await expect(
      resolveWorkspaceImageSrcForNext(
        storage.client,
        `${WS_A}/../${WS_B}/logos/logo-1700000000.png`,
        WS_A
      )
    ).resolves.toBeNull();
    await expect(
      resolveWorkspaceImageSrcForNext(
        storage.client,
        '//evil.example.com/logo.png',
        WS_A
      )
    ).resolves.toBeNull();

    expect(storage.from).not.toHaveBeenCalled();
    expect(storage.createSignedUrl).not.toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('mira-backups');
    expect(JSON.stringify(warn.mock.calls)).not.toContain(WS_B);
  });
});
