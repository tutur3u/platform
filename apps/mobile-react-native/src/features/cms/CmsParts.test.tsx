import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { Text, ThemeProvider } from '../../ui';
import {
  CmsCollectionProgressBar,
  CmsCollectionProgressList,
  computeCmsProgressPercent,
} from './CmsCollectionProgressBar';
import {
  CmsRefreshableScrollView,
  CmsRefreshHeaderAction,
} from './CmsRefreshControl';
import {
  CmsAttentionRichRow,
  CmsCollectionRichRow,
  CmsEntryRichRow,
  formatCmsScheduledTime,
} from './CmsRichRows';
import type {
  CmsAttentionItem,
  CmsCollectionProgress,
  CmsCollectionRecord,
  CmsEntryRecord,
} from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);

const PROGRESS_ITEMS: readonly CmsCollectionProgress[] = [
  {
    id: 'articles',
    slug: 'articles',
    title: 'Articles',
    totalEntries: 24,
    publishedEntries: 18,
    enabled: true,
  },
  {
    id: 'legacy',
    slug: 'legacy',
    title: 'Legacy pages',
    totalEntries: 6,
    publishedEntries: 0,
    enabled: false,
  },
];

const COLLECTION: CmsCollectionRecord = {
  id: 'articles',
  title: 'Articles',
  slug: 'articles',
  collectionType: 'article',
  description: 'Long-form stories for the website.',
  enabled: true,
  entryCount: 12,
  syncPending: true,
};

const SCHEDULED_ENTRY: CmsEntryRecord = {
  id: 'offsite',
  collectionId: 'events',
  collectionTitle: 'Events',
  title: 'Team offsite recap',
  slug: 'team-offsite-recap',
  summary: 'Highlights from the autumn retreat.',
  status: 'scheduled',
  scheduledFor: '2026-10-28T02:00:00Z',
};

const DRAFT_ENTRY: CmsEntryRecord = {
  id: 'autumn',
  collectionId: 'articles',
  collectionTitle: 'Articles',
  title: 'Autumn menu launch',
  slug: 'autumn-menu-launch',
  status: 'draft',
  syncPending: true,
};

const ATTENTION_ITEM: CmsAttentionItem = {
  entryId: 'offsite',
  collectionTitle: 'Events',
  title: 'Team offsite recap',
  detail: 'Publishes automatically',
  status: 'scheduled',
  scheduledFor: '2026-10-28T02:00:00Z',
};

describe('CMS refresh, progress bar, and rich row parts', () => {
  it('defaults canRefresh to false, locks duplicate refresh taps, ignores stale scope errors, and hides refresh on no-permission', async () => {
    const en = getMessages('en');
    let resolveHeader!: () => void;
    const onHeaderRefresh = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveHeader = resolve;
        })
    );

    // Omitting canRefresh defaults to false.
    const defaultHeader = await wrap(
      <CmsRefreshHeaderAction scopeKey="u1:ws1" onRefresh={onHeaderRefresh} />
    );
    expect(defaultHeader.queryByTestId('cms-refresh')).toBeNull();
    await defaultHeader.unmount();

    const header = await wrap(
      <CmsRefreshHeaderAction
        scopeKey="u1:ws1"
        canRefresh
        onRefresh={onHeaderRefresh}
      />
    );

    await fireEvent.press(header.getByTestId('cms-refresh'));
    await fireEvent.press(header.getByTestId('cms-refresh'));
    expect(onHeaderRefresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveHeader();
      await Promise.resolve();
    });

    // Rejecting a refresh from an earlier scopeKey must NOT call onRefreshError in the new scope.
    let rejectStaleHeader!: (err: Error) => void;
    const onStaleRefresh = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectStaleHeader = reject;
        })
    );
    const onRefreshError = jest.fn();

    await header.rerender(
      <ThemeProvider reducedMotion>
        <CmsRefreshHeaderAction
          scopeKey="u1:ws1"
          canRefresh
          onRefresh={onStaleRefresh}
          onRefreshError={onRefreshError}
        />
      </ThemeProvider>
    );
    await fireEvent.press(header.getByTestId('cms-refresh'));

    await header.rerender(
      <ThemeProvider reducedMotion>
        <CmsRefreshHeaderAction
          scopeKey="u2:ws2"
          canRefresh
          onRefresh={onStaleRefresh}
          onRefreshError={onRefreshError}
        />
      </ThemeProvider>
    );

    await act(async () => {
      rejectStaleHeader(new Error('stale ws1 failure'));
      await Promise.resolve();
    });
    expect(onRefreshError).not.toHaveBeenCalled();

    await header.rerender(
      <ThemeProvider reducedMotion>
        <CmsRefreshHeaderAction
          scopeKey="u2:ws2"
          status="no-permission"
          canRefresh
          onRefresh={onHeaderRefresh}
        />
      </ThemeProvider>
    );
    expect(header.queryByTestId('cms-refresh')).toBeNull();

    let rejectPull!: (err: Error) => void;
    const onPullRefresh = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPull = reject;
        })
    );

    // Omitting canRefresh on CmsRefreshableScrollView omits refreshControl.
    const defaultScroll = await wrap(
      <CmsRefreshableScrollView scopeKey="u1:ws1" onRefresh={onPullRefresh}>
        <Text>CMS content</Text>
      </CmsRefreshableScrollView>
    );
    expect(
      defaultScroll.getByTestId('cms-refreshable-scroll').props.refreshControl
    ).toBeUndefined();
    await defaultScroll.unmount();

    const scroll = await wrap(
      <CmsRefreshableScrollView
        scopeKey="u1:ws1"
        canRefresh
        onRefresh={onPullRefresh}
      >
        <Text>CMS content</Text>
      </CmsRefreshableScrollView>
    );

    const scrollView = scroll.getByTestId('cms-refreshable-scroll');
    await act(async () => {
      scrollView.props.refreshControl.props.onRefresh();
      await Promise.resolve();
    });
    expect(onPullRefresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectPull(new Error('Server timeout'));
      await Promise.resolve();
    });

    expect(scroll.getByTestId('cms-refresh-error')).toBeTruthy();
    expect(scroll.getByText(en.cmsRefreshFailed)).toBeTruthy();

    // Switching scopeKey clears stale refresh error.
    await scroll.rerender(
      <ThemeProvider reducedMotion>
        <CmsRefreshableScrollView
          scopeKey="u2:ws2"
          canRefresh
          onRefresh={onPullRefresh}
        >
          <Text>CMS content</Text>
        </CmsRefreshableScrollView>
      </ThemeProvider>
    );
    expect(scroll.queryByTestId('cms-refresh-error')).toBeNull();

    // no-permission hides children completely.
    await scroll.rerender(
      <ThemeProvider reducedMotion>
        <CmsRefreshableScrollView
          scopeKey="u2:ws2"
          status="no-permission"
          canRefresh
          onRefresh={onPullRefresh}
        >
          <Text>CMS content</Text>
        </CmsRefreshableScrollView>
      </ThemeProvider>
    );
    expect(scroll.getByTestId('cms-refresh-no-permission')).toBeTruthy();
    expect(scroll.queryByText('CMS content')).toBeNull();
  });

  it('computes progress meter percentages and renders all progress list states', async () => {
    const en = getMessages('en');
    expect(computeCmsProgressPercent(18, 24)).toBe(75);
    expect(computeCmsProgressPercent(0, 0)).toBe(0);
    expect(computeCmsProgressPercent(30, 10)).toBe(100);

    const single = await wrap(
      <CmsCollectionProgressBar collection={PROGRESS_ITEMS[0]!} />
    );
    const meter = single.getByTestId('cms-progress-meter-articles');
    expect(meter.props.accessibilityRole).toBe('progressbar');
    expect(meter.props.accessibilityValue).toEqual({
      min: 0,
      max: 100,
      now: 75,
    });

    const onRetry = jest.fn();
    const list = await wrap(
      <CmsCollectionProgressList
        scopeKey="u1:ws1"
        status="ready"
        collections={PROGRESS_ITEMS}
      />
    );
    expect(list.getByTestId('cms-progress-bar-articles')).toBeTruthy();
    expect(list.getByTestId('cms-progress-bar-legacy')).toBeTruthy();

    await list.rerender(
      <ThemeProvider reducedMotion>
        <CmsCollectionProgressList
          scopeKey="u1:ws1"
          status="loading"
          collections={[]}
        />
      </ThemeProvider>
    );
    expect(list.getByLabelText(en.commonLoading)).toBeTruthy();

    await list.rerender(
      <ThemeProvider reducedMotion>
        <CmsCollectionProgressList
          scopeKey="u1:ws1"
          status="error"
          collections={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(list.getByText(en.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await list.rerender(
      <ThemeProvider reducedMotion>
        <CmsCollectionProgressList
          scopeKey="u1:ws1"
          status="no-permission"
          collections={PROGRESS_ITEMS}
        />
      </ThemeProvider>
    );
    expect(list.getByTestId('cms-progress-no-permission')).toBeTruthy();
    expect(list.queryByTestId('cms-progress-bar-articles')).toBeNull();
  });

  it('renders collection, entry, and attention rich rows with valid spacing and defaults canManage to false', async () => {
    const en = getMessages('en');
    const onPressCollection = jest.fn();
    const onPressEntry = jest.fn();
    const onPressAttention = jest.fn();

    expect(formatCmsScheduledTime('2026-10-28T02:00:00Z', 'en')).not.toBeNull();
    expect(formatCmsScheduledTime('not-a-timestamp', 'en')).toBeNull();

    // Omitting canManage makes all three rich rows non-interactive.
    const defaultRows = await wrap(
      <>
        <CmsCollectionRichRow
          collection={COLLECTION}
          onPress={onPressCollection}
        />
        <CmsEntryRichRow entry={SCHEDULED_ENTRY} onPress={onPressEntry} />
        <CmsAttentionRichRow
          item={ATTENTION_ITEM}
          queueKind="scheduled"
          onPress={onPressAttention}
        />
      </>
    );
    expect(
      defaultRows.getByTestId('cms-collection-rich-articles').props.onPress
    ).toBeUndefined();
    expect(
      defaultRows.getByTestId('cms-entry-rich-offsite').props.onPress
    ).toBeUndefined();
    expect(
      defaultRows.getByTestId('cms-attention-rich-offsite').props.onPress
    ).toBeUndefined();
    await defaultRows.unmount();

    const screen = await wrap(
      <>
        <CmsCollectionRichRow
          collection={COLLECTION}
          canManage
          onPress={onPressCollection}
        />
        <CmsEntryRichRow
          entry={SCHEDULED_ENTRY}
          canManage
          onPress={onPressEntry}
        />
        <CmsEntryRichRow
          entry={DRAFT_ENTRY}
          canManage={false}
          onPress={onPressEntry}
        />
        <CmsAttentionRichRow
          item={ATTENTION_ITEM}
          queueKind="scheduled"
          canManage
          onPress={onPressAttention}
        />
      </>
    );

    // Collection shows description, slug, type, entry count, and queued badge.
    expect(screen.getByText('Long-form stories for the website.')).toBeTruthy();
    const slugMeta = screen.getByTestId(
      'cms-collection-rich-articles-meta-slug'
    );
    expect(slugMeta).toBeTruthy();
    expect(slugMeta.parent?.props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ gap: 8 })])
    );
    expect(
      screen.getByTestId('cms-collection-rich-articles-meta-type')
    ).toBeTruthy();
    expect(
      screen.getByTestId('cms-collection-rich-articles-meta-count')
    ).toBeTruthy();

    // Scheduled entry shows collection and scheduled time icon metadata instead of slug.
    expect(
      screen.getByTestId('cms-entry-rich-offsite-meta-collection')
    ).toBeTruthy();
    expect(
      screen.getByTestId('cms-entry-rich-offsite-meta-scheduled')
    ).toBeTruthy();
    expect(screen.queryByTestId('cms-entry-rich-offsite-meta-slug')).toBeNull();

    // Draft entry falls back to slug metadata and ignores press when canManage=false.
    expect(screen.getByTestId('cms-entry-rich-autumn-meta-slug')).toBeTruthy();
    expect(screen.getAllByText(en.offlineEditQueued).length).toBeGreaterThan(0);

    // Attention row shows collection and scheduled time metadata.
    expect(
      screen.getByTestId('cms-attention-rich-offsite-meta-collection')
    ).toBeTruthy();
    expect(
      screen.getByTestId('cms-attention-rich-offsite-meta-scheduled')
    ).toBeTruthy();

    await fireEvent.press(screen.getByTestId('cms-collection-rich-articles'));
    expect(onPressCollection).toHaveBeenCalledWith(COLLECTION);

    await fireEvent.press(screen.getByTestId('cms-entry-rich-offsite'));
    expect(onPressEntry).toHaveBeenCalledTimes(1);
    expect(onPressEntry).toHaveBeenCalledWith(SCHEDULED_ENTRY);

    await fireEvent.press(screen.getByTestId('cms-attention-rich-offsite'));
    expect(onPressAttention).toHaveBeenCalledWith(ATTENTION_ITEM);
  });
});
