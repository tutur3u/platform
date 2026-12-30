import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { CmsListScreen } from './CmsListScreen';
import type {
  CmsCollectionRecord,
  CmsEntryRecord,
  CmsPipelineSummary,
} from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

const COLLECTIONS: readonly CmsCollectionRecord[] = [
  {
    id: 'col-1',
    title: 'Guides',
    slug: 'guides',
    collectionType: 'articles',
    enabled: true,
    entryCount: 2,
    syncPending: true,
  },
  {
    id: 'col-2',
    title: 'Changelog',
    slug: 'changelog',
    collectionType: 'releases',
    enabled: false,
    entryCount: 1,
  },
];

const ENTRIES: readonly CmsEntryRecord[] = [
  {
    id: 'ent-1',
    collectionId: 'col-1',
    collectionTitle: 'Guides',
    title: 'Getting Started',
    slug: 'getting-started',
    status: 'published',
  },
  {
    id: 'ent-2',
    collectionId: 'col-1',
    collectionTitle: 'Guides',
    title: 'Draft Roadmap',
    slug: 'draft-roadmap',
    status: 'draft',
    syncPending: true,
  },
  {
    id: 'ent-3',
    collectionId: 'col-2',
    collectionTitle: 'Changelog',
    title: 'Release 1.0',
    slug: 'release-1-0',
    status: 'archived',
  },
];

const SUMMARY: CmsPipelineSummary = {
  publishedCount: 1,
  totalEntriesCount: 3,
  draftsCount: 1,
  scheduledCount: 0,
  archivedCount: 1,
  collectionsCount: 2,
  draftsMissingMedia: [
    {
      entryId: 'ent-2',
      collectionTitle: 'Guides',
      title: 'Draft Roadmap',
      detail: 'Missing cover image',
      status: 'draft',
    },
  ],
  scheduledSoon: [],
  archivedBacklog: [],
  collections: [
    {
      id: 'col-1',
      slug: 'guides',
      title: 'Guides',
      totalEntries: 2,
      publishedEntries: 1,
      enabled: true,
    },
  ],
};

describe('CmsListScreen', () => {
  it('filters by status with live counts, filters by collection, renders draft/sync badges safely, and resets on scopeKey change', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <CmsListScreen
        scopeKey="u1:ws1"
        status="ready"
        summary={SUMMARY}
        collections={COLLECTIONS}
        entries={ENTRIES}
      />
    );

    // Draft and pending sync badges must render without crashing on invalid hues
    expect(screen.getAllByText(en.offlineEditQueued).length).toBeGreaterThan(0);
    expect(screen.getByText(en.cmsCollectionDisabled)).toBeTruthy();

    // Status tabs display live counts matching searched entries
    expect(screen.getByText(`${en.commonAll} (3)`)).toBeTruthy();
    expect(screen.getByText(`${en.cmsStatusDraft} (1)`)).toBeTruthy();
    expect(screen.getByText(`${en.cmsStatusPublished} (1)`)).toBeTruthy();
    expect(screen.getByText(`${en.cmsStatusArchived} (1)`)).toBeTruthy();

    // Collection filter narrows entries and updates status counts
    await fireEvent.press(screen.getByTestId('cms-collection-filter'));
    await fireEvent.press(screen.getByRole('radio', { name: 'Changelog' }));
    expect(screen.queryByTestId('cms-entry-ent-1')).toBeNull();
    expect(screen.getByTestId('cms-entry-ent-3')).toBeTruthy();
    expect(screen.getByText(`${en.commonAll} (1)`)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('cms-status-tabs-draft'));
    expect(screen.queryByTestId('cms-entry-ent-3')).toBeNull();

    await fireEvent.changeText(screen.getByTestId('cms-search'), 'Roadmap');

    await screen.rerender(
      <ThemeProvider>
        <CmsListScreen
          scopeKey="u2:ws2"
          status="ready"
          summary={null}
          collections={COLLECTIONS}
          entries={ENTRIES}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('cms-search').props.value).toBe('');
    expect(screen.getByTestId('cms-entry-ent-1')).toBeTruthy();
  });

  it('renders overview tab with valid typography, fact counters, actions, queues, and empty fallback when summary is null', async () => {
    const en = getMessages('en');
    const onCreateCollection = jest.fn();
    const onCreateEntry = jest.fn();
    const onEditEntry = jest.fn();

    const screen = await renderWithTheme(
      <CmsListScreen
        scopeKey="u1:ws1"
        status="ready"
        summary={SUMMARY}
        collections={COLLECTIONS}
        entries={ENTRIES}
        onCreateCollection={onCreateCollection}
        onCreateEntry={onCreateEntry}
        onEditEntry={onEditEntry}
      />
    );

    await fireEvent.press(screen.getByTestId('cms-section-tabs-overview'));

    const headline = screen.getByTestId('cms-overview-headline');
    const flatStyle = StyleSheet.flatten(headline.props.style);
    expect(flatStyle.fontSize).toBeGreaterThan(0);

    const facts = screen.getByTestId('cms-overview-facts');
    expect(within(facts).getByText('2')).toBeTruthy();
    expect(within(facts).getByText('3')).toBeTruthy();
    expect(within(facts).getByText('1')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('cms-overview-new-entry'));
    expect(onCreateEntry).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('cms-overview-new-collection'));
    expect(onCreateCollection).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('cms-queue-attention-item-ent-2'));
    expect(onEditEntry).toHaveBeenCalledWith(ENTRIES[1]);
    expect(screen.getByTestId('cms-progress-col-1')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <CmsListScreen
          scopeKey="u1:ws1"
          status="ready"
          summary={null}
          collections={COLLECTIONS}
          entries={ENTRIES}
          onCreateCollection={onCreateCollection}
          onCreateEntry={onCreateEntry}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('cms-overview-empty')).toBeTruthy();
    expect(screen.getByText(en.cmsNoAccess)).toBeTruthy();
  });

  it('hides header create actions and cached content on no-permission', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <CmsListScreen
        scopeKey="u1:ws1"
        status="no-permission"
        offline
        cmsEnabled
        canManage
        summary={SUMMARY}
        collections={COLLECTIONS}
        entries={ENTRIES}
        onCreateCollection={jest.fn()}
        onCreateEntry={jest.fn()}
      />
    );

    expect(screen.getByText(en.cmsTitleApp)).toBeTruthy();
    expect(screen.getByText(en.cmsNoAccess)).toBeTruthy();
    expect(screen.queryByTestId('cms-new-collection')).toBeNull();
    expect(screen.queryByTestId('cms-new-entry')).toBeNull();
    expect(screen.queryByTestId('cms-entry-ent-1')).toBeNull();
  });

  it('renders cmsEnabled=false state and hides create actions when canManage is false', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <CmsListScreen
        scopeKey="u1:ws1"
        status="ready"
        cmsEnabled={false}
        summary={null}
        collections={[]}
        entries={[]}
        onOpenApps={jest.fn()}
      />
    );
    expect(screen.getByText(en.cmsNotEnabledTitle)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <CmsListScreen
          scopeKey="u1:ws1"
          status="error"
          offline
          locale="vi"
          canManage={false}
          summary={null}
          collections={COLLECTIONS}
          entries={ENTRIES}
          onCreateCollection={jest.fn()}
          onCreateEntry={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(screen.getByTestId('cms-entry-ent-1')).toBeTruthy();
    expect(screen.queryByTestId('cms-new-collection')).toBeNull();
    expect(screen.queryByTestId('cms-new-entry')).toBeNull();
  });
});
