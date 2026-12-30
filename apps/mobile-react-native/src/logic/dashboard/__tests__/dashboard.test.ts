import {
  DASHBOARD_QUICK_ACTIONS,
  HOME_RECENT_CHATS_LIMIT,
  normalizeDashboardPrompt,
  parseAudienceMode,
  resolveAudienceMode,
  resolveDashboardLayout,
  resolveQuickActionGridColumns,
} from '../cards';
import {
  resolveDashboardGreeting,
  resolveGreetingFirstName,
} from '../greeting';
import type { DashboardRecentChat } from '../types';

describe('dashboard/greeting', () => {
  test('selects morning (<12), afternoon (12..17), and evening (18..23) keys in given timezone', () => {
    // 2026-12-25T04:59:00Z = 11:59 in Asia/Ho_Chi_Minh -> morning
    expect(
      resolveDashboardGreeting({
        actorId: 'u1',
        profile: {
          id: 'u1',
          displayName: 'Minh Anh',
          fullName: 'Nguyễn Minh Anh',
        },
        metadataFullName: 'Other User',
        now: new Date('2026-12-25T04:59:00.000Z'),
        timeZone: 'Asia/Ho_Chi_Minh',
      })
    ).toEqual({
      period: 'morning',
      key: 'homeGreetingMorningNamed',
      name: 'Minh',
    });

    // 2026-12-25T05:00:00Z = 12:00 in Asia/Ho_Chi_Minh -> afternoon
    expect(
      resolveDashboardGreeting({
        actorId: 'u1',
        profile: { id: 'u1', displayName: '   ', fullName: 'Đức Huy' },
        now: new Date('2026-12-25T05:00:00.000Z'),
        timeZone: 'Asia/Ho_Chi_Minh',
      })
    ).toEqual({
      period: 'afternoon',
      key: 'homeGreetingAfternoonNamed',
      name: 'Đức',
    });

    // 2026-12-25T11:00:00Z = 18:00 in Asia/Ho_Chi_Minh -> evening (unnamed)
    expect(
      resolveDashboardGreeting({
        actorId: 'u1',
        profile: null,
        now: new Date('2026-12-25T11:00:00.000Z'),
        timeZone: 'Asia/Ho_Chi_Minh',
      })
    ).toEqual({
      period: 'evening',
      key: 'homeGreetingEvening',
      name: null,
    });

    // Negative timezone: 2026-12-25T15:00:00Z = 05:00 in Pacific/Honolulu -> morning
    expect(
      resolveDashboardGreeting({
        actorId: null,
        profile: null,
        now: new Date('2026-12-25T15:00:00.000Z'),
        timeZone: 'Pacific/Honolulu',
      }).key
    ).toBe('homeGreetingMorning');
  });

  test('ignores profile belonging to a different actorId and falls back to auth metadata', () => {
    expect(
      resolveGreetingFirstName({
        actorId: 'u-current',
        profile: {
          id: 'u-other',
          displayName: 'Stale Name',
          fullName: 'Stale Full',
        },
        metadataDisplayName: '   ',
        metadataFullName: '  Trần Bảo  ',
      })
    ).toBe('Trần');

    expect(
      resolveGreetingFirstName({
        actorId: null,
        profile: { id: 'u-1', displayName: 'Ignored', fullName: null },
        metadataDisplayName: null,
        metadataFullName: null,
      })
    ).toBeNull();
  });
});

describe('dashboard/cards', () => {
  const sampleChats: readonly DashboardRecentChat[] = Array.from(
    { length: 7 },
    (_, i) => ({
      id: `chat-${i + 1}`,
      title: i === 0 ? '   ' : `Chat ${i + 1}`,
      createdAt: `2026-12-25T0${i}:00:00.000Z`,
      updatedAt: null,
    })
  );

  test('orders cards accurately and dual-gates classesToday on education mode AND granted access', () => {
    // Education + granted + MFA suggestion
    const full = resolveDashboardLayout({
      workspaceId: 'ws-1',
      workspaceStatus: 'loaded',
      audienceMode: 'education',
      classesTodayAccess: 'granted',
      classesTodayCount: 3,
      showMfaSuggestion: true,
      recentChats: sampleChats,
      recentChatsFailed: false,
    });
    expect(full.screenMode).toBe('ready');
    expect(full.visibleCards).toEqual([
      'mfaSuggestion',
      'greeting',
      'miraPrompt',
      'quickActions',
      'classesToday',
      'recentChats',
    ]);
    expect(full.showClassesTodayCard).toBe(true);
    expect(full.counts).toEqual({
      visibleCardCount: 6,
      quickActionCount: 4,
      totalRecentChats: 7,
      displayedRecentChatCount: HOME_RECENT_CHATS_LIMIT,
      classesTodayCount: 3,
    });
    // First chat had blank title -> fallback key
    expect(full.recentChats[0]).toEqual({
      id: 'chat-1',
      title: null,
      titleFallbackKey: 'assistantUntitledChat',
      timestamp: '2026-12-25T00:00:00.000Z',
    });

    // General mode + granted -> classesToday hidden
    const general = resolveDashboardLayout({
      workspaceId: 'ws-1',
      workspaceStatus: 'loaded',
      audienceMode: 'general',
      classesTodayAccess: 'granted',
      classesTodayCount: 3,
      recentChats: [],
      recentChatsFailed: false,
    });
    expect(general.visibleCards).toEqual([
      'greeting',
      'miraPrompt',
      'quickActions',
      'recentChats',
    ]);
    expect(general.counts.classesTodayCount).toBe(0);
    expect(general.recentChatsState).toBe('empty');

    // Education + unknown/denied -> classesToday hidden
    const unconfirmed = resolveDashboardLayout({
      workspaceId: 'ws-1',
      workspaceStatus: 'loaded',
      audienceMode: 'education',
      classesTodayAccess: 'unknown',
      recentChats: null,
      recentChatsFailed: false,
    });
    expect(unconfirmed.showClassesTodayCard).toBe(false);
    expect(unconfirmed.recentChatsState).toBe('loading');
  });

  test('preserves loaded recent chats when refresh fails and distinguishes workspace states', () => {
    const refreshFailed = resolveDashboardLayout({
      workspaceId: 'ws-1',
      workspaceStatus: 'loaded',
      audienceMode: 'general',
      classesTodayAccess: 'denied',
      recentChats: sampleChats.slice(0, 2),
      recentChatsFailed: true,
    });
    expect(refreshFailed.recentChatsState).toBe('ready');
    expect(refreshFailed.recentChats).toHaveLength(2);

    const initialFailed = resolveDashboardLayout({
      workspaceId: 'ws-1',
      workspaceStatus: 'loaded',
      audienceMode: 'general',
      classesTodayAccess: 'denied',
      recentChats: null,
      recentChatsFailed: true,
    });
    expect(initialFailed.recentChatsState).toBe('error');

    expect(
      resolveDashboardLayout({
        workspaceId: null,
        workspaceStatus: 'loading',
        audienceMode: 'general',
        classesTodayAccess: 'unknown',
        recentChats: null,
        recentChatsFailed: false,
      }).screenMode
    ).toBe('loading');

    expect(
      resolveDashboardLayout({
        workspaceId: null,
        workspaceStatus: 'error',
        audienceMode: 'general',
        classesTodayAccess: 'unknown',
        recentChats: null,
        recentChatsFailed: false,
      }).screenMode
    ).toBe('workspaceError');

    expect(
      resolveDashboardLayout({
        workspaceId: null,
        workspaceStatus: 'loaded',
        audienceMode: 'general',
        classesTodayAccess: 'unknown',
        recentChats: null,
        recentChatsFailed: false,
      }).screenMode
    ).toBe('workspaceEmpty');
  });

  test('resolves audience precedence, quick action specs, grid columns, and prompt trim', () => {
    expect(
      resolveAudienceMode({
        override: 'general',
        workspaceDefault: 'education',
        account: 'education',
      })
    ).toEqual({ mode: 'general', source: 'override' });
    expect(resolveAudienceMode({})).toEqual({
      mode: 'general',
      source: 'fallback',
    });
    expect(parseAudienceMode(' Education ')).toBe('education');
    expect(parseAudienceMode('unknown')).toBeNull();

    expect(DASHBOARD_QUICK_ACTIONS.map((a) => a.id)).toEqual([
      'calendar',
      'tasks',
      'focus',
      'finance',
    ]);
    expect(resolveQuickActionGridColumns(271)).toBe(1);
    expect(resolveQuickActionGridColumns(272)).toBe(2);
    expect(resolveQuickActionGridColumns(599)).toBe(2);
    expect(resolveQuickActionGridColumns(600)).toBe(4);
    expect(normalizeDashboardPrompt('   ')).toBeNull();
    expect(normalizeDashboardPrompt('  Lên kế hoạch hôm nay  ')).toBe(
      'Lên kế hoạch hôm nay'
    );
  });
});
