import {
  getHiddenWorkspaces,
  getVisibleWorkspaces,
  getWorkspaceDisplayLabel,
  getWorkspacePickerLabel,
  humanizeWorkspaceLabel,
  mergeLoadedWorkspaceRecents,
  normalizeWorkspaceTier,
  orderPickerWorkspaces,
  parseWorkspace,
  pushWorkspaceRecent,
  resolveCurrentWorkspaceAfterVisibilityChange,
  resolveStartupWorkspace,
  resolveWorkspaceAvatarSource,
  resolveWorkspaceAvatarUrl,
  ROOT_WORKSPACE_ID,
  shouldShowWorkspacePickerSearch,
  splitWorkspaceSections,
  WORKSPACE_PICKER_FILTER_THRESHOLD,
  WORKSPACE_RECENTS_LIMIT,
  workspaceInitials,
  workspaceRecentsStorageKey,
  type Workspace,
} from '../index';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws-1',
    name: 'Acme',
    avatarUrl: null,
    personal: false,
    deleted: false,
    tier: 'FREE',
    createdAt: null,
    ...overrides,
  };
}

describe('workspace startup resolution and visibility transitions', () => {
  const wsPersonal = makeWorkspace({
    id: 'ws-personal',
    name: 'Personal',
    personal: true,
  });
  const wsSaved = makeWorkspace({ id: 'ws-saved', name: 'Saved' });
  const wsPreferred = makeWorkspace({ id: 'ws-pref', name: 'Preferred' });
  const wsServerDef = makeWorkspace({ id: 'ws-sdef', name: 'Server Default' });
  const wsLocalDef = makeWorkspace({ id: 'ws-ldef', name: 'Local Default' });
  const wsDeleted = makeWorkspace({
    id: 'ws-del',
    name: 'Deleted',
    deleted: true,
  });
  const all = [
    wsDeleted,
    wsPersonal,
    wsSaved,
    wsPreferred,
    wsServerDef,
    wsLocalDef,
  ];

  test('follows exact startup precedence: explicit > saved > preferred > default > personal > sole visible', () => {
    // Explicit selection wins even if hidden.
    expect(
      resolveStartupWorkspace({
        workspaces: all,
        hiddenWorkspaceIds: ['ws-saved'],
        explicitSelectionId: 'ws-saved',
        savedSelectedId: 'ws-pref',
        serverDefaultId: 'ws-sdef',
      }).currentWorkspace?.id
    ).toBe('ws-saved');

    // Saved beats preferred and server default when visible.
    const rSaved = resolveStartupWorkspace({
      workspaces: all,
      savedSelectedId: 'ws-saved',
      preferredWorkspaceId: 'ws-pref',
      serverDefaultId: 'ws-sdef',
    });
    expect(rSaved.currentWorkspace?.id).toBe('ws-saved');
    expect(rSaved.defaultWorkspace?.id).toBe('ws-sdef');

    // Preferred beats server default when saved is absent or hidden.
    expect(
      resolveStartupWorkspace({
        workspaces: all,
        hiddenWorkspaceIds: ['ws-saved'],
        savedSelectedId: 'ws-saved',
        preferredWorkspaceId: 'ws-pref',
        serverDefaultId: 'ws-sdef',
      }).currentWorkspace?.id
    ).toBe('ws-pref');

    // Server default beats personal; local default used when server default absent.
    expect(
      resolveStartupWorkspace({
        workspaces: all,
        localDefaultId: 'ws-ldef',
      }).currentWorkspace?.id
    ).toBe('ws-ldef');

    // Personal chosen when no defaults match visible.
    expect(
      resolveStartupWorkspace({
        workspaces: all,
        hiddenWorkspaceIds: ['ws-sdef'],
        serverDefaultId: 'ws-sdef',
      }).currentWorkspace?.id
    ).toBe('ws-personal');

    // Sole visible team workspace auto-selected when no personal exists.
    expect(
      resolveStartupWorkspace({
        workspaces: [wsDeleted, wsSaved],
      }).currentWorkspace?.id
    ).toBe('ws-saved');

    // Multiple visible team workspaces with no default/personal yields null.
    expect(
      resolveStartupWorkspace({
        workspaces: [wsSaved, wsPreferred],
      }).currentWorkspace
    ).toBeNull();
  });

  test('holds current workspace null until visibility resolves for authenticated actor without explicit selection', () => {
    expect(
      resolveStartupWorkspace({
        workspaces: [wsPersonal],
        hasAuthenticatedActor: true,
        visibilityResolved: false,
      }).currentWorkspace
    ).toBeNull();

    // Explicit selection bypasses the visibility wait gate.
    expect(
      resolveStartupWorkspace({
        workspaces: [wsPersonal],
        hasAuthenticatedActor: true,
        visibilityResolved: false,
        explicitSelectionId: 'ws-personal',
      }).currentWorkspace?.id
    ).toBe('ws-personal');
  });

  test('switches away from hidden current workspace using preferred > default > personal > lowest id', () => {
    const wsB = makeWorkspace({ id: 'ws-b', name: 'B' });
    const wsA = makeWorkspace({ id: 'ws-a', name: 'A' });
    const wsC = makeWorkspace({ id: 'ws-c', name: 'C' });

    expect(
      resolveCurrentWorkspaceAfterVisibilityChange({
        workspaces: [wsB, wsA, wsC],
        nextHiddenIds: ['ws-c'],
        currentWorkspace: wsC,
        defaultWorkspace: null,
        isLoaded: true,
        wasVisibilityResolved: true,
      })?.id
    ).toBe('ws-a');

    // All workspaces hidden -> returns null.
    expect(
      resolveCurrentWorkspaceAfterVisibilityChange({
        workspaces: [wsA],
        nextHiddenIds: ['ws-a'],
        currentWorkspace: wsA,
        defaultWorkspace: wsA,
        isLoaded: true,
        wasVisibilityResolved: true,
      })
    ).toBeNull();

    expect(
      getVisibleWorkspaces(all, ['ws-saved']).map((w) => w.id)
    ).not.toContain('ws-saved');
    expect(
      getHiddenWorkspaces(all, ['ws-saved', 'ws-del']).map((w) => w.id)
    ).toEqual(['ws-saved']);
  });
});

describe('workspace recents and picker ordering', () => {
  test('deduplicates, caps recents at 12, merges in-memory switches ahead of stored, and checks search threshold', () => {
    let recents: string[] = [];
    for (let i = 1; i <= 15; i += 1) {
      recents = pushWorkspaceRecent(recents, `ws-${i}`);
    }
    expect(recents).toHaveLength(WORKSPACE_RECENTS_LIMIT);
    expect(recents[0]).toBe('ws-15');
    expect(recents[11]).toBe('ws-4');

    recents = pushWorkspaceRecent(recents, 'ws-10');
    expect(recents[0]).toBe('ws-10');
    expect(recents.filter((id) => id === 'ws-10')).toHaveLength(1);
    expect(recents).toHaveLength(WORKSPACE_RECENTS_LIMIT);

    expect(
      mergeLoadedWorkspaceRecents(['ws-a', 'ws-b', 'ws-c'], ['ws-x', 'ws-b'])
    ).toEqual(['ws-x', 'ws-b', 'ws-a', 'ws-c']);

    expect(workspaceRecentsStorageKey('user-1')).toBe(
      'workspace-recent-ids-v1:user-1'
    );
    expect(
      shouldShowWorkspacePickerSearch(WORKSPACE_PICKER_FILTER_THRESHOLD)
    ).toBe(false);
    expect(
      shouldShowWorkspacePickerSearch(WORKSPACE_PICKER_FILTER_THRESHOLD + 1)
    ).toBe(true);
    expect(shouldShowWorkspacePickerSearch(2, true)).toBe(true);
  });

  test('orders picker with selected first, then recents, then original order', () => {
    const workspaces = [
      makeWorkspace({ id: 'w1' }),
      makeWorkspace({ id: 'w2' }),
      makeWorkspace({ id: 'w3' }),
      makeWorkspace({ id: 'w4' }),
      makeWorkspace({ id: 'w5' }),
    ];
    const ordered = orderPickerWorkspaces(workspaces, {
      selectedId: 'w4',
      recentIds: ['w5', 'w2', 'w4'],
    });
    expect(ordered.map((w) => w.id)).toEqual(['w4', 'w5', 'w2', 'w1', 'w3']);
  });
});

describe('workspace names, sections, initials, and avatar URL validation', () => {
  test('computes display vs picker labels, Vietnamese initials, and sections', () => {
    const root = makeWorkspace({ id: ROOT_WORKSPACE_ID, name: null });
    const personalNamed = makeWorkspace({
      id: 'ws-p',
      name: 'Không gian cá nhân',
      personal: true,
    });
    const unnamed = makeWorkspace({ id: 'ws-abc', name: '   ' });
    const teamB = makeWorkspace({ id: 'ws-b', name: 'Đồng đội' });
    const teamA = makeWorkspace({ id: 'ws-a', name: 'Dự án' });

    expect(getWorkspaceDisplayLabel(null)).toEqual({
      kind: 'key',
      key: 'workspacePickerTitle',
    });
    expect(getWorkspaceDisplayLabel(personalNamed)).toEqual({
      kind: 'key',
      key: 'workspacePersonalBadge',
    });
    expect(getWorkspacePickerLabel(personalNamed)).toEqual({
      kind: 'text',
      text: 'Không gian cá nhân',
    });
    expect(getWorkspaceDisplayLabel(root)).toEqual({
      kind: 'key',
      key: 'workspaceSystemBadge',
    });
    expect(getWorkspaceDisplayLabel(unnamed)).toEqual({
      kind: 'text',
      text: 'ws-abc',
    });

    expect(humanizeWorkspaceLabel('ALL   CAPS')).toBe('ALL CAPS');
    expect(humanizeWorkspaceLabel('mixed Case')).toBe('mixed Case');
    expect(workspaceInitials('  Đồng   đội Việt  ')).toBe('ĐĐ');
    expect(workspaceInitials('E\u0302\u0301ch xanh')).toBe('ẾX');
    expect(workspaceInitials('   ')).toBe('W');

    const sections = splitWorkspaceSections([
      teamB,
      root,
      personalNamed,
      teamA,
    ]);
    expect(sections.system.map((w) => w.id)).toEqual([ROOT_WORKSPACE_ID]);
    expect(sections.personal.map((w) => w.id)).toEqual(['ws-p']);
    expect(sections.team.map((w) => w.id)).toEqual(['ws-a', 'ws-b']);
  });

  test('validates avatar URLs strictly as absolute http/https with host and uses system logo for root workspace', () => {
    expect(resolveWorkspaceAvatarUrl('  https://cdn.example.com/a.png ')).toBe(
      'https://cdn.example.com/a.png'
    );
    expect(resolveWorkspaceAvatarUrl('http://img.example.com/a.jpg')).toBe(
      'http://img.example.com/a.jpg'
    );
    expect(resolveWorkspaceAvatarUrl('/avatars/local.png')).toBeNull();
    expect(resolveWorkspaceAvatarUrl('javascript:alert(1)')).toBeNull();
    expect(resolveWorkspaceAvatarUrl('data:image/png;base64,AAAA')).toBeNull();
    expect(resolveWorkspaceAvatarUrl('file:///etc/passwd')).toBeNull();
    expect(resolveWorkspaceAvatarUrl('   ')).toBeNull();
    expect(resolveWorkspaceAvatarUrl(null)).toBeNull();

    const rootWithAvatar = makeWorkspace({
      id: ROOT_WORKSPACE_ID,
      avatarUrl: 'https://cdn.example.com/ignored.png',
    });
    expect(resolveWorkspaceAvatarSource(rootWithAvatar, 'System')).toEqual({
      kind: 'systemLogo',
    });

    const teamWithAvatar = makeWorkspace({
      id: 'ws-1',
      avatarUrl: 'https://cdn.example.com/logo.png',
    });
    expect(resolveWorkspaceAvatarSource(teamWithAvatar, 'Acme')).toEqual({
      kind: 'network',
      url: 'https://cdn.example.com/logo.png',
    });

    const teamBadAvatar = makeWorkspace({
      id: 'ws-2',
      avatarUrl: 'avatars/relative.png',
    });
    expect(resolveWorkspaceAvatarSource(teamBadAvatar, 'Ánh Dương')).toEqual({
      kind: 'initials',
      initials: 'ÁD',
    });

    expect(normalizeWorkspaceTier(' pro ')).toBe('PRO');
    expect(normalizeWorkspaceTier('unknown')).toBe('FREE');

    const parsed = parseWorkspace({
      id: 'ws-9',
      name: 'Alpha',
      avatar_url: 'relative/path.png',
      tier: 'enterprise',
      personal: false,
      deleted: false,
      created_at: '2026-06-01 12:00:00.123456+00',
    });
    expect(parsed.avatarUrl).toBeNull();
    expect(parsed.tier).toBe('ENTERPRISE');
    expect(parsed.createdAt?.toISOString()).toBe('2026-06-01T12:00:00.123Z');
    expect(() =>
      parseWorkspace({
        id: 'ws-bad-date',
        created_at: 'not-a-timestamp',
      })
    ).toThrow();
  });
});
