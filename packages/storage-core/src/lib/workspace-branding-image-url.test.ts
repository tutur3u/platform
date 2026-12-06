import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isSafeWorkspaceLogoPath,
  isUsableNextImageSrc,
  resolveWorkspaceBrandingUrlsForNext,
  resolveWorkspaceImageSrcForNext,
  validateWorkspaceBrandingStoragePath,
  type WorkspaceBrandingStorageClient,
} from './workspace-branding-image-url';

const WS_A = '11111111-1111-4111-8111-111111111111';
const WS_B = '22222222-2222-4222-8222-222222222222';
const OWN_LOGO = `${WS_A}/logos/logo-1700000000.png`;

function createMockClient() {
  const createSignedUrl = vi.fn().mockResolvedValue({
    data: { signedUrl: 'https://storage.example.test/signed-own-logo.png' },
    error: null,
  });
  const from = vi.fn(() => ({ createSignedUrl }));
  return {
    client: { storage: { from } } as WorkspaceBrandingStorageClient,
    createSignedUrl,
    from,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('workspace branding image url scoping (DESK-H-WS-BRANDING-SIGNER-XWS)', () => {
  it('passes https:// URLs and single-slash app paths through without signing', async () => {
    const storage = createMockClient();

    await expect(
      resolveWorkspaceImageSrcForNext(
        storage.client,
        'https://assets.example.test/brand/logo.png',
        WS_A
      )
    ).resolves.toBe('https://assets.example.test/brand/logo.png');

    await expect(
      resolveWorkspaceImageSrcForNext(
        storage.client,
        '/media/logos/light.png',
        WS_A
      )
    ).resolves.toBe('/media/logos/light.png');

    expect(storage.from).not.toHaveBeenCalled();
    expect(storage.createSignedUrl).not.toHaveBeenCalled();
  });

  it('rejects protocol-relative // URLs and non-https schemes without signing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = createMockClient();

    for (const bad of [
      '//attacker.example.test/logo.png',
      `//${WS_A}/logos/logo-1700000000.png`,
      'http://insecure.example.test/logo.png',
      'javascript:alert(1)',
    ]) {
      expect(isUsableNextImageSrc(bad)).toBe(false);
      await expect(
        resolveWorkspaceImageSrcForNext(storage.client, bad, WS_A)
      ).resolves.toBeNull();
    }

    expect(storage.from).not.toHaveBeenCalled();
    expect(storage.createSignedUrl).not.toHaveBeenCalled();
    for (const call of warn.mock.calls) {
      const serialized = JSON.stringify(call);
      expect(serialized).toContain(WS_A);
      expect(serialized).not.toContain('attacker.example.test');
      expect(serialized).not.toContain('insecure.example.test');
    }
  });

  it('signs only own-workspace logos/ paths', async () => {
    const storage = createMockClient();

    expect(isSafeWorkspaceLogoPath(OWN_LOGO, WS_A)).toBe(true);
    expect(validateWorkspaceBrandingStoragePath(OWN_LOGO, WS_A)).toEqual({
      ok: true,
      path: OWN_LOGO,
      relativePath: 'logos/logo-1700000000.png',
    });

    await expect(
      resolveWorkspaceImageSrcForNext(storage.client, OWN_LOGO, WS_A)
    ).resolves.toBe('https://storage.example.test/signed-own-logo.png');

    expect(storage.from).toHaveBeenCalledExactlyOnceWith('workspaces');
    expect(storage.createSignedUrl).toHaveBeenCalledExactlyOnceWith(
      OWN_LOGO,
      60 * 15
    );
  });

  it('returns null and never signs when wsId is missing or unsafe', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = createMockClient();

    for (const badWsId of [undefined, null, '', '   ', '../other', 'a/b']) {
      await expect(
        resolveWorkspaceImageSrcForNext(storage.client, OWN_LOGO, badWsId)
      ).resolves.toBeNull();
    }

    expect(storage.from).not.toHaveBeenCalled();
    expect(storage.createSignedUrl).not.toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('logo-1700000000');
  });

  it('refuses cross-workspace paths and kills prefix-check removal', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = createMockClient();
    const victimLogo = `${WS_B}/logos/logo-1700000000.png`;
    const victimSecret = `${WS_B}/documents/private.pdf`;

    expect(validateWorkspaceBrandingStoragePath(victimLogo, WS_A)).toEqual({
      ok: false,
      reason: 'foreign_workspace',
    });
    expect(validateWorkspaceBrandingStoragePath(victimSecret, WS_A)).toEqual({
      ok: false,
      reason: 'foreign_workspace',
    });

    await expect(
      resolveWorkspaceImageSrcForNext(storage.client, victimLogo, WS_A)
    ).resolves.toBeNull();
    await expect(
      resolveWorkspaceImageSrcForNext(storage.client, victimSecret, WS_A)
    ).resolves.toBeNull();

    expect(storage.from).not.toHaveBeenCalled();
    expect(storage.createSignedUrl).not.toHaveBeenCalled();
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain(WS_A);
    expect(logged).not.toContain(WS_B);
    expect(logged).not.toContain('private.pdf');
  });

  it('refuses traversal, backslash, percent-encoded, double-slash, leading-slash, and control-char paths', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = createMockClient();

    const attacks = [
      `${WS_A}/../${WS_B}/logos/logo-1700000000.png`,
      `${WS_A}/logos/../logos/logo-1700000000.png`,
      `${WS_A}/logos\\logo-1700000000.png`,
      `${WS_A}/logos/%2e%2e/secret.pdf`,
      `${WS_A}/%6cogos/logo-1700000000.png`,
      `${WS_A}//logos/logo-1700000000.png`,
      `${WS_A}/logos//logo-1700000000.png`,
      `/${WS_A}/../${WS_B}/logos/logo-1700000000.png`,
      `${WS_A}/logos/logo-1700000000.png\u0000`,
      `${WS_A}/logos/logo-1700000000.png\n`,
    ];

    expect(
      validateWorkspaceBrandingStoragePath(
        `/${WS_A}/logos/logo-1700000000.png`,
        WS_A
      )
    ).toEqual({
      ok: false,
      reason: 'unsafe_path_syntax',
    });

    for (const attack of attacks) {
      expect(validateWorkspaceBrandingStoragePath(attack, WS_A)).toEqual({
        ok: false,
        reason: 'unsafe_path_syntax',
      });
      await expect(
        resolveWorkspaceImageSrcForNext(storage.client, attack, WS_A)
      ).resolves.toBeNull();
    }

    expect(storage.from).not.toHaveBeenCalled();
    expect(storage.createSignedUrl).not.toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret.pdf');
  });

  it('refuses excluded Drive paths (.tuturuuu, chat, recordings) and arbitrary non-logo paths', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = createMockClient();

    const excluded = [
      `${WS_A}/.tuturuuu/mira-backups/snapshot.enc`,
      `${WS_A}/.tuturuuu/mobile-deployment-vault/app.ipa`,
      `${WS_A}/chat/00000000-0000-4000-8000-000000000001/file.png`,
      `${WS_A}/recordings/meeting.mp4`,
    ];

    for (const path of excluded) {
      expect(validateWorkspaceBrandingStoragePath(path, WS_A)).toEqual({
        ok: false,
        reason: 'excluded_path',
      });
      await expect(
        resolveWorkspaceImageSrcForNext(storage.client, path, WS_A)
      ).resolves.toBeNull();
    }

    const nonLogo = [
      `${WS_A}/logo.png`,
      `${WS_A}/documents/secret.pdf`,
      `${WS_A}/logos/evil.html`,
      `${WS_A}/logos/logo-123/extra.png`,
    ];
    for (const path of nonLogo) {
      expect(validateWorkspaceBrandingStoragePath(path, WS_A)).toEqual({
        ok: false,
        reason: 'unsafe_logo_path',
      });
      await expect(
        resolveWorkspaceImageSrcForNext(storage.client, path, WS_A)
      ).resolves.toBeNull();
    }

    expect(storage.from).not.toHaveBeenCalled();
    expect(storage.createSignedUrl).not.toHaveBeenCalled();
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain('mira-backups');
    expect(logged).not.toContain('secret.pdf');
  });

  it('logs only wsId when createSignedUrl fails and resolves branding pairs with row id', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const storage = createMockClient();
    storage.createSignedUrl.mockResolvedValueOnce({
      data: null,
      error: { message: `object not found: ${OWN_LOGO}` },
    });

    const result = await resolveWorkspaceBrandingUrlsForNext(storage.client, {
      id: WS_A,
      logo_url: OWN_LOGO,
      avatar_url: 'https://assets.example.test/avatars/workspaces/ws/a.webp',
    });

    expect(result).toEqual({
      logo_url: null,
      avatar_url: 'https://assets.example.test/avatars/workspaces/ws/a.webp',
    });
    expect(errSpy).toHaveBeenCalledWith(
      '[workspace-branding-image-url] createSignedUrl failed',
      { wsId: WS_A }
    );
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain('logo-1700000000');
  });
});
